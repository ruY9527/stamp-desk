/**
 * 印章覆盖层组件
 * 使用 react-rnd 实现印章的拖拽和缩放
 *
 * 【FEAT-04】新增：
 * - 点击选中（蓝色高亮边框），空白由 PdfPreview 取消选中
 * - 顶部旋转手柄：鼠标拖动实时 atan2 计算角度，按住 Shift 以 15° 吸附
 * - 拖拽对齐参考线：中心/边缘距画布中线或其他印章 < 6px 自动吸附并画蓝色虚线
 * - 选中时浮动工具条（透明度/旋转输入）在 PropertyBar 单独组件呈现
 */

import { useEffect, useMemo, useState, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { Rnd } from 'react-rnd'
import { RotateCw, X, Lock } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { toImageDataUrl } from '../utils/file'
import { renderDynamicStamp } from '../utils/dynamicStampDraw'
import { clamp } from '../utils/coordinate'
import { resolveSnap, type SnapLine } from '../utils/alignment'
import { isStampPinProtected } from '../../../core/stampPin'
import { toast } from './Toast'
import type { StampConfig, PageStamp } from '@shared/index'

interface StampOverlayProps {
  /** 印章记录（含唯一 id，BUG-11） */
  stamp: PageStamp
  /** 印章配置 */
  stampConfig: StampConfig
  /** canvas CSS 宽度(px) */
  canvasWidth: number
  /** canvas CSS 高度(px) */
  canvasHeight: number
  /** 页码 */
  pageIndex: number
  /** 对齐吸附参考线回调（由 PdfPreview 在画布层绘制） */
  onSnapLinesChange?: (lines: SnapLine[]) => void
  /** 【FEAT-26】双击自由文字章时的二次编辑回调 */
  onEditTextStamp?: (stampConfig: StampConfig) => void
}

export function StampOverlay({
  stamp,
  stampConfig,
  canvasWidth,
  canvasHeight,
  pageIndex,
  onSnapLinesChange,
  onEditTextStamp,
}: StampOverlayProps) {
  const updateStampPosition = useStampStore((s) => s.updateStampPosition)
  const removePageStamp = useStampStore((s) => s.removePageStamp)
  const selectPlacedStamp = useStampStore((s) => s.selectPlacedStamp)
  const toggleSelectPlacedStamp = useStampStore((s) => s.toggleSelectPlacedStamp)
  const selectedPlacedStampIds = useStampStore((s) => s.selectedPlacedStampIds)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const unlockedStampIds = useStampStore((s) => s.unlockedStampIds)
  const totalPages = useStampStore((s) => s.pdfFile?.pageCount || 1)

  const livePageNumberImg = useMemo(() => {
    if (stampConfig.dynamicSpec?.kind !== 'pageNumber') return null
    return renderDynamicStamp(stampConfig.dynamicSpec, 0, new Date(), {
      pageIndex,
      pageCount: totalPages,
    })
  }, [stampConfig.dynamicSpec, pageIndex, totalPages])
  const pageNumberSkippedHere = Boolean(livePageNumberImg && !livePageNumberImg.base64)
  const displaySrc = livePageNumberImg
    ? livePageNumberImg.base64
      ? `data:image/png;base64,${livePageNumberImg.base64}`
      : ''
    : toImageDataUrl(stampConfig.imageBase64, stampConfig.mimeType)

  const selected = selectedPlacedStampIds.includes(stamp.id)
  const isLocked = !!stamp.position.locked
  const isMultiply = stamp.position.blendMode === 'multiply'

  // 拖动旋转手柄时的临时角度，仅在 mouseup 时写入一次历史栈
  const [previewRotation, setPreviewRotation] = useState<number | null>(null)
  const latestDegRef = useRef<number>(stamp.position.rotation)
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const rotateCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      rotateCleanupRef.current?.()
      rotateCleanupRef.current = null
    }
  }, [])

  // 归一化坐标 → canvas CSS 像素坐标
  const x = stamp.position.x * canvasWidth
  const y = stamp.position.y * canvasHeight
  const width = stamp.position.width * canvasWidth
  const height = stamp.position.height * canvasHeight
  const displayRotation = previewRotation ?? stamp.position.rotation

  /** 保存位置：所有坐标做 0~1 clamp，防止拖出页面后导出越界（BUG-11） */
  const commitPosition = (patch: Partial<PageStamp['position']>) => {
    const nextWidth = clamp(patch.width ?? stamp.position.width, 0.01, 1)
    const nextHeight = clamp(patch.height ?? stamp.position.height, 0.01, 1)
    const position = {
      ...stamp.position,
      ...patch,
      width: nextWidth,
      height: nextHeight,
      x: clamp(patch.x ?? stamp.position.x, 0, Math.max(0, 1 - nextWidth)),
      y: clamp(patch.y ?? stamp.position.y, 0, Math.max(0, 1 - nextHeight)),
    }
    // 用印章唯一 id 定位，删除/插入中间印章不会串位（BUG-11）
    updateStampPosition(pageIndex, stamp.id, position)
  }

  /**
   * 【FEAT-04】旋转手柄拖动：使用 window 级 mousemove/mouseup，
   * 鼠标移出手柄也不会中断；按住 Shift 吸附到 15° 网格，松手时仅记一条 Undo。
   */
  const handleRotateStart = (e: ReactMouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const container = (e.currentTarget as HTMLElement).closest('.stamp-drop-zone')
    if (!container) return
    const rect = container.getBoundingClientRect()
    const cx = rect.left + x + width / 2
    const cy = rect.top + y + height / 2
    latestDegRef.current = stamp.position.rotation
    setPreviewRotation(stamp.position.rotation)

    const onMouseMove = (ev: MouseEvent) => {
      const angle = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90
      let deg = ((angle % 360) + 360) % 360
      if (ev.shiftKey) deg = (Math.round(deg / 15) * 15) % 360
      latestDegRef.current = Math.round(deg)
      setPreviewRotation(latestDegRef.current)
    }

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      if (rotateCleanupRef.current === cleanup) {
        rotateCleanupRef.current = null
      }
    }

    const onMouseUp = () => {
      cleanup()
      setPreviewRotation(null)
      if (latestDegRef.current !== stamp.position.rotation) {
        commitPosition({ rotation: latestDegRef.current })
      }
    }

    rotateCleanupRef.current?.()
    rotateCleanupRef.current = cleanup
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
  }

  return (
    <Rnd
      position={{ x, y }}
      size={{ width, height }}
      style={{
        // 将正片叠底提升到 <Rnd> 外层，避免 react-draggable 的 transform 层叠上下文隔离 mix-blend-mode
        mixBlendMode: isMultiply ? 'multiply' : 'normal',
      }}
      minWidth={30}
      minHeight={30}
      bounds="parent"
      disableDragging={isLocked}
      enableResizing={!isLocked}
      dragHandleClassName="stamp-drag-handle"
      onMouseDown={(e: MouseEvent) => {
        if (e.shiftKey) {
          toggleSelectPlacedStamp(stamp.id)
        } else if (!selected || selectedPlacedStampIds.length <= 1) {
          selectPlacedStamp(stamp.id)
        }
      }}
      onClick={(e: ReactMouseEvent) => e.stopPropagation()}
      onDragStart={(_e, d) => {
        dragStartRef.current = { x: d.x, y: d.y }
      }}
      onDrag={(_e, d) => {
        // 【FEAT-04】拖拽中实时计算吸附参考线
        const others = (pageStamps[pageIndex] || []).filter((s) => s.id !== stamp.id)
        const result = resolveSnap(
          { x: d.x, y: d.y, width, height },
          others.map((s) => ({
            x: s.position.x * canvasWidth,
            y: s.position.y * canvasHeight,
            width: s.position.width * canvasWidth,
            height: s.position.height * canvasHeight,
          })),
          canvasWidth,
          canvasHeight
        )
        onSnapLinesChange?.(result.lines)
      }}
      onDragStop={(_e, d) => {
        onSnapLinesChange?.([])
        const start = dragStartRef.current
        dragStartRef.current = null
        // 仅当真实发生拖拽位移时才吸附并提交，避免单击选中污染 Undo 栈或引发误跳动
        if (!start || (Math.abs(d.x - start.x) < 0.5 && Math.abs(d.y - start.y) < 0.5)) {
          return
        }
        // 【FEAT-04】松手时应用吸附后的坐标
        const others = (pageStamps[pageIndex] || []).filter((s) => s.id !== stamp.id)
        const result = resolveSnap(
          { x: d.x, y: d.y, width, height },
          others.map((s) => ({
            x: s.position.x * canvasWidth,
            y: s.position.y * canvasHeight,
            width: s.position.width * canvasWidth,
            height: s.position.height * canvasHeight,
          })),
          canvasWidth,
          canvasHeight
        )
        commitPosition({ x: result.x / canvasWidth, y: result.y / canvasHeight })
      }}
      onResizeStop={(_e, _direction, ref, _delta, position) => {
        commitPosition({
          x: position.x / canvasWidth,
          y: position.y / canvasHeight,
          width: parseFloat(ref.style.width) / canvasWidth,
          height: parseFloat(ref.style.height) / canvasHeight,
        })
      }}
      lockAspectRatio
    >
      <div
        className="w-full h-full relative group"
        title={isLocked ? `${stampConfig.name}（已锁定）` : stampConfig.name}
        onClick={(e: ReactMouseEvent) => e.stopPropagation()}
        onDoubleClick={(e: ReactMouseEvent) => {
          e.stopPropagation()
          if (isLocked) {
            toast.warning('该印章已锁定，请先在属性栏解锁后再编辑')
            return
          }
          if (isStampPinProtected(stampConfig) && !unlockedStampIds.includes(stampConfig.id)) {
            toast.warning('该印章受 PIN 保护，请先在右侧印章库解锁后再编辑')
            return
          }
          if (stampConfig.dynamicSpec?.kind === 'text' && onEditTextStamp) {
            onEditTextStamp(stampConfig)
          }
        }}
      >
        {/* 印章图片（拖拽区域）：使用真实 MIME 类型，object-fill 确保与导出尺寸一致（BUG-03/07） */}
        <div className={`stamp-drag-handle w-full h-full ${isLocked ? 'cursor-default' : 'cursor-move'}`}>
          {pageNumberSkippedHere ? (
            <div className="w-full h-full flex items-center justify-center border border-dashed border-indigo-400 bg-indigo-50/60 dark:bg-indigo-950/40 rounded text-[10px] text-indigo-600 dark:text-indigo-300 select-none pointer-events-none">
              首页跳过页码
            </div>
          ) : (
            <img
              src={displaySrc}
              alt={stampConfig.name}
              className="w-full h-full object-fill pointer-events-none"
              style={{
                transform: `rotate(${displayRotation}deg)`,
                // BUG-11：使用印章自身透明度，默认 1
                opacity: stamp.position.opacity ?? 1,
              }}
              draggable={false}
            />
          )}
        </div>

        {/* 【FEAT-25】锁定标识角标 */}
        {isLocked && (
          <div
            className="absolute top-0.5 left-0.5 w-5 h-5 bg-amber-500/90 text-white rounded flex items-center justify-center shadow pointer-events-none"
            title="已锁定"
          >
            <Lock size={11} />
          </div>
        )}

        {/* 【FEAT-69】页码规则角标（非 exact 时显示） */}
        {stamp.pageRule && stamp.pageRule.type !== 'exact' && (
          <div
            className="absolute bottom-0.5 left-0.5 px-1 py-0.5 bg-indigo-600/90 text-white text-[9px] leading-none rounded shadow pointer-events-none select-none"
            title="模板页码规则"
          >
            {stamp.pageRule.type === 'all'
              ? '全篇'
              : stamp.pageRule.type === 'last'
                ? '末页'
                : stamp.pageRule.type === 'odd'
                  ? '奇页'
                  : stamp.pageRule.type === 'even'
                    ? '偶页'
                    : stamp.pageRule.type === 'lastOffset'
                      ? `倒数${stamp.pageRule.offset + 1}页`
                      : `${stamp.pageRule.start}-${stamp.pageRule.end}页`}
          </div>
        )}

        {/* 【FEAT-04】自由旋转手柄：位于印章正上方（锁定时隐藏） */}
        {selected && !isLocked && (
          <div
            className="absolute left-1/2 -top-5 -translate-x-1/2 w-4 h-4 bg-purple-500 border-2 border-white rounded-full cursor-grab active:cursor-grabbing shadow z-20"
            title="拖动旋转（按住 Shift 吸附 15°）"
            onMouseDown={handleRotateStart}
          />
        )}

        {/* 操作按钮 - 放在印章内部右上角，锁定时隐藏 */}
        {!isLocked && (
          <div className="absolute top-0 right-0 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                commitPosition({ rotation: (stamp.position.rotation + 15) % 360 })
              }}
              className="w-6 h-6 bg-blue-500 text-white rounded text-xs flex items-center justify-center hover:bg-blue-600 shadow cursor-pointer"
              title="旋转15°"
            >
              <RotateCw size={14} />
            </button>
            <button
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                removePageStamp(pageIndex, stamp.id)
              }}
              className="w-6 h-6 bg-red-500 text-white rounded text-xs flex items-center justify-center hover:bg-red-600 shadow cursor-pointer"
              title="删除印章"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* 选中边框 */}
        <div
          className={`absolute inset-0 border-2 rounded pointer-events-none ${
            selected
              ? isLocked
                ? 'border-amber-500 shadow-[0_0_0_2px_rgba(245,158,11,0.25)]'
                : 'border-blue-500 shadow-[0_0_0_2px_rgba(59,130,246,0.25)]'
              : 'border-blue-400/50 group-hover:border-blue-500'
          }`}
        />
      </div>
    </Rnd>
  )
}
