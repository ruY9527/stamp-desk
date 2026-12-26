/**
 * 手写电子签名板弹窗（FEAT-13）
 * HTML5 Canvas 贝塞尔平滑曲线书写，支持鼠标/触控笔；
 * 笔触粗细/墨水颜色/清空/撤销一笔；自动裁剪空白边距导出高清透明 PNG，
 * 存入印章库并归类为「签名」。
 */
import { useRef, useState } from 'react'
import { X, Undo2, Trash2 } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { generateId } from '../utils/file'
import { findContentBounds } from '../utils/imageProcess'
import { toast } from './Toast'
import type { StampConfig } from '@shared/index'

type Point = { x: number; y: number }
type Stroke = { points: Point[]; width: number; color: string }

export function SignaturePadModal({ onClose }: { onClose: () => void }) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef<Stroke[]>([])
  const currentRef = useRef<Stroke | null>(null)
  const drawingRef = useRef(false)

  const [width, setWidth] = useState(4)
  const [color, setColor] = useState('#000000')
  const [hasInk, setHasInk] = useState(false)

  /** 重绘全部笔画（贝塞尔平滑：中点作为控制点） */
  const redraw = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (const stroke of strokesRef.current) {
      drawStroke(ctx, stroke)
    }
  }

  const drawStroke = (ctx: CanvasRenderingContext2D, stroke: Stroke) => {
    const pts = stroke.points
    if (pts.length === 0) return
    if (pts.length === 1) {
      ctx.fillStyle = stroke.color
      ctx.beginPath()
      ctx.arc(pts[0].x, pts[0].y, Math.max(1, stroke.width / 2), 0, Math.PI * 2)
      ctx.fill()
      return
    }
    ctx.strokeStyle = stroke.color
    ctx.lineWidth = stroke.width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2
      const my = (pts[i].y + pts[i + 1].y) / 2
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y)
    ctx.stroke()
  }

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    currentRef.current = { points: [pointFromEvent(e)], width, color }
    strokesRef.current.push(currentRef.current)
    setHasInk(true)
    redraw()
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !currentRef.current) return
    currentRef.current.points.push(pointFromEvent(e))
    redraw()
  }

  const handlePointerUp = () => {
    drawingRef.current = false
    currentRef.current = null
  }

  /** 撤销最后一笔 */
  const handleUndo = () => {
    strokesRef.current.pop()
    redraw()
    setHasInk(strokesRef.current.length > 0)
  }

  /** 清空 */
  const handleClear = () => {
    strokesRef.current = []
    redraw()
    setHasInk(false)
  }

  /** 自动裁剪空白后导出透明 PNG 存入印章库 */
  const handleSave = () => {
    const canvas = canvasRef.current
    if (!canvas || !hasInk) {
      toast.warning('请先书写签名')
      return
    }
    // 缩放 2 倍矢量重绘高清图，再裁掉空白边距
    const scale = 2
    const hi = document.createElement('canvas')
    hi.width = canvas.width * scale
    hi.height = canvas.height * scale
    const hiCtx = hi.getContext('2d')!
    hiCtx.scale(scale, scale)
    for (const stroke of strokesRef.current) drawStroke(hiCtx, stroke)

    // findContentBounds 接收 ImageData：从高清画布取像素数据
    const hiImageData = hiCtx.getImageData(0, 0, hi.width, hi.height)
    const bounds = findContentBounds(hiImageData)
    if (!bounds) {
      toast.warning('签名为空')
      return
    }
    const pad = Math.round(8 * scale)
    const cropX = Math.max(0, bounds.x - pad)
    const cropY = Math.max(0, bounds.y - pad)
    const cropW = Math.min(hi.width - cropX, bounds.width + pad * 2)
    const cropH = Math.min(hi.height - cropY, bounds.height + pad * 2)
    const cropped = document.createElement('canvas')
    cropped.width = cropW
    cropped.height = cropH
    cropped.getContext('2d')!.drawImage(
      hi,
      cropX,
      cropY,
      cropW,
      cropH,
      0,
      0,
      cropW,
      cropH
    )

    const dataUrl = cropped.toDataURL('image/png')
    const config: StampConfig = {
      id: generateId(),
      name: `手写签名_${new Date().toLocaleDateString()}`,
      imageBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
      mimeType: 'image/png',
      defaultWidth: cropW,
      defaultHeight: cropH,
      category: '签名',
      createdAt: Date.now(),
    }
    addStampConfig(config)
    toast.success('手写签名已存入印章库（签名分类）')
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white dark:bg-card rounded-lg shadow-xl w-[640px] max-h-[90vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b">
          <span className="font-medium">手写电子签名</span>
          <button onClick={onClose} className="p-1 text-gray-500 hover:text-gray-800">
            <X size={18} />
          </button>
        </div>

        <div className="p-4">
          {/* 工具栏 */}
          <div className="flex items-center gap-4 mb-3">
            <label className="flex items-center gap-1 text-xs text-gray-600">
              笔触
              <select
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
                className="border rounded px-1 py-0.5"
              >
                <option value={2}>细</option>
                <option value={4}>中</option>
                <option value={8}>粗</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-xs text-gray-600">
              墨水
              {(['#000000', '#1d4ed8', '#c8102e'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  className={`w-5 h-5 rounded-full border-2 ${color === c ? 'border-blue-500' : 'border-gray-300'}`}
                  style={{ background: c }}
                  title={c}
                />
              ))}
            </label>
            <button
              onClick={handleUndo}
              disabled={!hasInk}
              className="ml-auto px-2 py-1 text-xs border rounded flex items-center gap-1 disabled:opacity-50"
            >
              <Undo2 size={12} /> 撤销一笔
            </button>
            <button
              onClick={handleClear}
              disabled={!hasInk}
              className="px-2 py-1 text-xs border rounded flex items-center gap-1 disabled:opacity-50"
            >
              <Trash2 size={12} /> 清空
            </button>
          </div>

          {/* 书写区 */}
          <canvas
            ref={canvasRef}
            width={1200}
            height={400}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="w-full border-2 border-dashed border-gray-300 rounded bg-white touch-none"
            style={{ cursor: 'crosshair' }}
          />
          <p className="text-xs text-gray-400 mt-1">在此区域用鼠标或触控笔书写，保存时自动裁剪空白并存入印章库</p>
        </div>

        <div className="px-4 py-3 border-t flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
            取消
          </button>
          <button
            onClick={handleSave}
            className="px-3 py-1.5 text-sm bg-blue-500 text-white rounded hover:bg-blue-600"
          >
            保存到印章库
          </button>
        </div>
      </div>
    </div>
  )
}
