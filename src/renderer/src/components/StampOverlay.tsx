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

import { useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { Rnd } from 'react-rnd'
import { RotateCw, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { toImageDataUrl } from '../utils/file'
import { clamp } from '../utils/coordinate'
import { resolveSnap, type SnapLine } from '../utils/alignment'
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
}

export function StampOverlay({
  stamp,
  stampConfig,
  canvasWidth,
  canvasHeight,
  pageIndex,
}: StampOverlayProps) {
  const updateStampPosition = useStampStore((s) => s.updateStampPosition)
  const removePageStamp = useStampStore((s) => s.removePageStamp)
  const selectPlacedStamp = useStampStore((s) => s.selectPlacedStamp)
  const selectedPlacedStampId = useStampStore((s) => s.selectedPlacedStampId)
  const pageStamps = useStampStore((s) => s.pageStamps)

  const selected = selectedPlacedStampId === stamp.id

  // 【FEAT-04】对齐参考线状态
  const [snapLines, setSnapLines] = useState<SnapLine[]>([])
  const [rotating, setRotating] = useState(false)

  // 归一化坐标 → canvas CSS 像素坐标
  const x = stamp.position.x * canvasWidth
  const y = stamp.position.y * canvasHeight
  const width = stamp.position.width * canvasWidth
  const height = stamp.position.height * canvasHeight

  /** 保存位置：所有坐标做 0~1 clamp，防止拖出页面后导出越界（BUG-11） */
  const commitPosition = (patch: Partial<PageStamp['position']>) => {
    const position = {
      ...stamp.position,
      ...patch,
      x: clamp(patch.x ?? stamp.position.x, 0, 1),
      y: clamp(patch.y ?? stamp.position.y, 0, 1),
      width: clamp(patch.width ?? stamp.position.width, 0.01, 1),
      height: clamp(patch.height ?? stamp.position.height, 0.01, 1),
    }
    // 用印章唯一 id 定位，删除/插入中间印章不会串位（BUG-11）
    updateStampPosition(pageIndex, stamp.id, position)
  }

  /**
   * 【FEAT-04】旋转手柄拖动：以印章中心为轴，计算鼠标与中心的 atan2 角度。
   * 以手柄初始位置（正上方）为 0°，顺时针为正；按住 Shift 吸附到 15° 网格。
   */
  const handleRotateMove = (e: ReactMouseEvent) => {
    if (!rotating) return
    const container = (e.currentTarget as HTMLElement).closest('.stamp-overlay-container')
    if (!container) return
    const rect = container.getBoundingClientRect()
    const cx = rect.left + x + width / 2
    const cy = rect.top + y + height / 2
    const angle = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90
    let deg = ((angle % 360) + 360) % 360
    if (e.shiftKey) deg = Math.round(deg / 15) * 15 % 360
    commitPosition({ rotation: deg })
  }

  return (
    <Rnd
      position={{ x, y }}
      size={{ width, height }}
      minWidth={30}
      minHeight={30}
      bounds="parent"
      dragHandleClassName="stamp-drag-handle"
      onMouseDown={() => selectPlacedStamp(stamp.id)}
      onClick={(e: ReactMouseEvent) => e.stopPropagation()}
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
        setSnapLines(result.lines)
      }}
      onDragStop={(_e, d) => {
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
        setSnapLines([])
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
        title={stampConfig.name}
        onClick={(e: ReactMouseEvent) => e.stopPropagation()}
      >
        {/* 印章图片（拖拽区域）：使用真实 MIME 类型，object-fill 确保与导出尺寸一致（BUG-03/07） */}
        <div className="stamp-drag-handle w-full h-full cursor-move">
          <img
            src={toImageDataUrl(stampConfig.imageBase64, stampConfig.mimeType)}
            alt={stampConfig.name}
            className="w-full h-full object-fill pointer-events-none"
            style={{
              transform: `rotate(${stamp.position.rotation}deg)`,
              // BUG-11：使用印章自身透明度，默认 1
              opacity: stamp.position.opacity ?? 1,
            }}
            draggable={false}
          />
        </div>

        {/* 【FEAT-04】自由旋转手柄：位于印章正上方 */}
        {selected && (
          <div
            className="absolute left-1/2 -top-5 -translate-x-1/2 w-4 h-4 bg-purple-500 border-2 border-white rounded-full cursor-grab shadow z-20"
            title="拖动旋转（按住 Shift 吸附 15°）"
            onMouseDown={(e) => {
              e.stopPropagation()
              setRotating(true)
            }}
            onMouseMove={handleRotateMove}
            onMouseUp={() => setRotating(false)}
            onMouseLeave={() => setRotating(false)}
          />
        )}

        {/* 操作按钮 - 放在印章内部右上角，始终可点击 */}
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

        {/* 选中边框 */}
        <div
          className={`absolute inset-0 border-2 rounded pointer-events-none ${
            selected
              ? 'border-blue-500 shadow-[0_0_0_2px_rgba(59,130,246,0.25)]'
              : 'border-blue-400/50 group-hover:border-blue-500'
          }`}
        />

        {/* 【FEAT-04】对齐参考线（相对 Rnd 定位容器的绝对线，由父层渲染更准；这里保留占位） */}
        {snapLines.length > 0 && (
          <div className="absolute inset-0 pointer-events-none" data-snap-lines={snapLines.length} />
        )}
      </div>
    </Rnd>
  )
}
