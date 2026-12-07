/**
 * 日期章生成器弹窗（FEAT-13）
 * 自定义日期/格式/边框/颜色/字号，Canvas 渲染为透明 PNG，
 * 可直接放置到当前页或存入印章库。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { generateId } from '../utils/file'
import { toast } from './Toast'
import type { StampConfig } from '@shared/index'

type DateFormat = 'YYYY年MM月DD日' | 'YYYY-MM-DD' | 'YYYY.MM.DD' | 'YYYY/MM/DD'
type BorderStyle = 'none' | 'rect' | 'ellipse'

const FORMATS: DateFormat[] = ['YYYY年MM月DD日', 'YYYY-MM-DD', 'YYYY.MM.DD', 'YYYY/MM/DD']

function formatDate(date: Date, fmt: DateFormat): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return fmt
    .replace('YYYY', String(y))
    .replace('MM', m)
    .replace('DD', d)
}

/** Canvas 绘制日期章为透明 PNG，返回 Base64 与尺寸 */
function drawDateStamp(
  text: string,
  border: BorderStyle,
  color: string,
  fontSize: number
): { base64: string; width: number; height: number } {
  const canvas = document.createElement('canvas')
  const padX = fontSize * 0.6
  const padY = fontSize * 0.5
  // 先用临时 canvas 测宽
  const tmp = document.createElement('canvas').getContext('2d')!
  tmp.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`
  const textW = Math.ceil(tmp.measureText(text).width)
  const w = Math.ceil(textW + padX * 2)
  const h = Math.ceil(fontSize + padY * 2)
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!

  if (border === 'rect') {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, fontSize * 0.06)
    ctx.strokeRect(ctx.lineWidth, ctx.lineWidth, w - ctx.lineWidth * 2, h - ctx.lineWidth * 2)
  } else if (border === 'ellipse') {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, fontSize * 0.06)
    ctx.beginPath()
    ctx.ellipse(w / 2, h / 2, w / 2 - ctx.lineWidth, h / 2 - ctx.lineWidth, 0, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText(text, w / 2, h / 2)

  const dataUrl = canvas.toDataURL('image/png')
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), width: w, height: h }
}

export function DateStampModal({
  onClose,
  onPlace,
}: {
  onClose: () => void
  onPlace: (base64: string, width: number, height: number) => void
}) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const currentPage = useStampStore((s) => s.currentPage)
  const pdfFile = useStampStore((s) => s.pdfFile)

  const [dateStr, setDateStr] = useState(() => {
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  })
  const [format, setFormat] = useState<DateFormat>(FORMATS[0])
  const [border, setBorder] = useState<BorderStyle>('rect')
  const [color, setColor] = useState('#c8102e')
  const [fontSize, setFontSize] = useState(48)

  const text = useMemo(() => {
    const [y, m, d] = dateStr.split('-').map(Number)
    if (!y || !m || !d) return ''
    return formatDate(new Date(y, m - 1, d), format)
  }, [dateStr, format])

  const result = useMemo(
    () => (text ? drawDateStamp(text, border, color, fontSize) : null),
    [text, border, color, fontSize]
  )

  const previewRef = useRef<HTMLImageElement>(null)

  /** 存入印章库：分类归为「公章」，尺寸按 px 比例记录 */
  const handleSaveToLibrary = () => {
    if (!result) return
    const config: StampConfig = {
      id: generateId(),
      name: `日期章_${text}`,
      imageBase64: result.base64,
      mimeType: 'image/png',
      defaultWidth: result.width,
      defaultHeight: result.height,
      category: '公章',
      createdAt: Date.now(),
    }
    addStampConfig(config)
    toast.success('日期章已存入印章库')
  }

  /** 直接放置到当前页 */
  const handlePlace = () => {
    if (!result) return
    if (!pdfFile) {
      toast.warning('请先打开 PDF 文件后再放置到当前页')
      return
    }
    onPlace(result.base64, result.width, result.height)
    toast.success(`日期章已放置到第 ${currentPage + 1} 页`)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white dark:bg-card rounded-lg shadow-xl w-[560px] max-h-[90vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b">
          <span className="font-medium">日期章生成器</span>
          <button onClick={onClose} className="p-1 text-gray-500 hover:text-gray-800">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 flex gap-4">
          {/* 参数 */}
          <div className="flex-1 space-y-3">
            <label className="block">
              <span className="text-xs text-gray-500">日期</span>
              <input
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="w-full border rounded px-2 py-1 text-sm mt-1"
              />
            </label>
            <label className="block">
              <span className="text-xs text-gray-500">格式</span>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as DateFormat)}
                className="w-full border rounded px-2 py-1 text-sm mt-1"
              >
                {FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-gray-500">边框</span>
              <select
                value={border}
                onChange={(e) => setBorder(e.target.value as BorderStyle)}
                className="w-full border rounded px-2 py-1 text-sm mt-1"
              >
                <option value="none">无框</option>
                <option value="rect">矩形框</option>
                <option value="ellipse">椭圆框</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-gray-500">颜色</span>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="w-full h-8 border rounded mt-1"
              />
            </label>
            <label className="block">
              <span className="text-xs text-gray-500">字号：{fontSize}px</span>
              <input
                type="range"
                min={24}
                max={96}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="w-full mt-1"
              />
            </label>
          </div>

          {/* 预览 */}
          <div className="w-64 flex flex-col items-center justify-center bg-gray-100 rounded checkerboard">
            {result && (
              <img
                ref={previewRef}
                src={`data:image/png;base64,${result.base64}`}
                alt="日期章预览"
                className="max-w-full max-h-40"
              />
            )}
            <div className="text-xs text-gray-500 mt-2">{text}</div>
          </div>
        </div>

        <div className="px-4 py-3 border-t flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
            取消
          </button>
          <button
            onClick={handleSaveToLibrary}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50"
          >
            存入印章库
          </button>
          <button
            onClick={handlePlace}
            className="px-3 py-1.5 text-sm bg-blue-500 text-white rounded hover:bg-blue-600"
          >
            放置到当前页
          </button>
        </div>
      </div>
    </div>
  )
}
