/**
 * 印章覆盖层组件
 * 使用 react-rnd 实现印章的拖拽和缩放
 */

import type { MouseEvent as ReactMouseEvent } from 'react'
import { Rnd } from 'react-rnd'
import { useStampStore } from '../stores/useStampStore'
import { toImageDataUrl } from '../utils/file'
import { clamp } from '../utils/coordinate'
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

  return (
    <Rnd
      position={{ x, y }}
      size={{ width, height }}
      minWidth={30}
      minHeight={30}
      bounds="parent"
      dragHandleClassName="stamp-drag-handle"
      onClick={(e: ReactMouseEvent) => e.stopPropagation()}
      onDragStop={(_e, d) => {
        commitPosition({
          x: d.x / canvasWidth,
          y: d.y / canvasHeight,
        })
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
            ↻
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
            ×
          </button>
        </div>

        {/* 选中边框 */}
        <div className="absolute inset-0 border-2 border-blue-400/50 rounded pointer-events-none group-hover:border-blue-500" />
      </div>
    </Rnd>
  )
}
