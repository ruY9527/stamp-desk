/**
 * 文字水印设置面板（FEAT-13）
 * 中文兼容：文字先由 Canvas 渲染为透明 PNG（renderWatermarkTile），
 * 导出时由主进程按间距网格平铺嵌入 PDF。
 */
import { useEffect, useState } from 'react'
import { Droplets, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import type { WatermarkConfig } from '@shared/index'

export function WatermarkPanel() {
  const watermark = useStampStore((s) => s.watermark)
  const setWatermark = useStampStore((s) => s.setWatermark)
  const [tilePreview, setTilePreview] = useState('')
  const [gapXText, setGapXText] = useState(String(watermark.gapX))
  const [gapYText, setGapYText] = useState(String(watermark.gapY))

  useEffect(() => {
    setGapXText(String(watermark.gapX))
  }, [watermark.gapX])

  useEffect(() => {
    setGapYText(String(watermark.gapY))
  }, [watermark.gapY])

  /** 配置变化时重新渲染单块水印 PNG 预览 */
  useEffect(() => {
    if (watermark.text) {
      setTilePreview(renderWatermarkTile(watermark))
    } else {
      setTilePreview('')
    }
  }, [watermark.text, watermark.fontSize, watermark.color, watermark.angle])

  /** 局部更新配置：改动后清除旧 tile，导出前会重新生成 */
  const patch = (updates: Partial<WatermarkConfig>) => {
    setWatermark({ ...watermark, ...updates, tileImageBase64: undefined })
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Droplets size={15} /> 文字水印
        </div>
        <label className="flex items-center gap-1 text-xs text-gray-600 cursor-pointer">
          <input
            type="checkbox"
            checked={watermark.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          启用
        </label>
      </div>

      <p className="text-xs text-gray-400 leading-relaxed">
        水印以斜向平铺方式应用于每一页。导出时中文经 Canvas 转成透明图片嵌入，兼容所有 PDF 阅读器。
      </p>

      {/* 水印文字 */}
      <label className="block">
        <span className="text-xs text-gray-500">水印文字</span>
        <div className="relative mt-1">
          <input
            value={watermark.text}
            onChange={(e) => patch({ text: e.target.value })}
            placeholder="例如：内部资料 禁止外传"
            className="w-full border rounded px-2 py-1.5 text-sm pr-7"
          />
          {watermark.text && (
            <button
              onClick={() => patch({ text: '' })}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </label>

      {/* 颜色 + 字号 */}
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1 text-xs text-gray-600">
          颜色
          <input
            type="color"
            value={watermark.color}
            onChange={(e) => patch({ color: e.target.value })}
            className="w-8 h-7 border rounded"
          />
        </label>
        <label className="flex-1 text-xs text-gray-600">
          <div className="flex justify-between"><span>字号</span><span>{watermark.fontSize}px</span></div>
          <input
            type="range"
            min={20}
            max={120}
            value={watermark.fontSize}
            onChange={(e) => patch({ fontSize: Number(e.target.value) })}
            className="w-full"
          />
        </label>
      </div>

      {/* 透明度 + 角度 */}
      <div className="flex items-center gap-3">
        <label className="flex-1 text-xs text-gray-600">
          <div className="flex justify-between"><span>透明度</span><span>{Math.round(watermark.opacity * 100)}%</span></div>
          <input
            type="range"
            min={0.03}
            max={0.6}
            step={0.01}
            value={watermark.opacity}
            onChange={(e) => patch({ opacity: Number(e.target.value) })}
            className="w-full"
          />
        </label>
        <label className="flex-1 text-xs text-gray-600">
          <div className="flex justify-between"><span>角度</span><span>{watermark.angle}°</span></div>
          <input
            type="range"
            min={-90}
            max={0}
            value={watermark.angle}
            onChange={(e) => patch({ angle: Number(e.target.value) })}
            className="w-full"
          />
        </label>
      </div>

      {/* 平铺间距 */}
      <div className="flex items-center gap-3">
        <label className="flex-1 text-xs text-gray-600">
          水平间距
          <input
            type="number"
            min={80}
            max={800}
            value={gapXText}
            onChange={(e) => {
              const raw = e.target.value
              setGapXText(raw)
              if (raw.trim() === '') return
              const v = Number(raw)
              if (Number.isFinite(v) && v >= 80 && v <= 800) {
                patch({ gapX: Math.round(v) })
              }
            }}
            onBlur={() => {
              const v = Number(gapXText)
              const clamped = Number.isFinite(v) && gapXText.trim() !== ''
                ? Math.min(800, Math.max(80, Math.round(v)))
                : watermark.gapX || 260
              setGapXText(String(clamped))
              if (clamped !== watermark.gapX) patch({ gapX: clamped })
            }}
            className="w-full border rounded px-2 py-1 text-sm mt-1"
          />
        </label>
        <label className="flex-1 text-xs text-gray-600">
          垂直间距
          <input
            type="number"
            min={60}
            max={800}
            value={gapYText}
            onChange={(e) => {
              const raw = e.target.value
              setGapYText(raw)
              if (raw.trim() === '') return
              const v = Number(raw)
              if (Number.isFinite(v) && v >= 60 && v <= 800) {
                patch({ gapY: Math.round(v) })
              }
            }}
            onBlur={() => {
              const v = Number(gapYText)
              const clamped = Number.isFinite(v) && gapYText.trim() !== ''
                ? Math.min(800, Math.max(60, Math.round(v)))
                : watermark.gapY || 180
              setGapYText(String(clamped))
              if (clamped !== watermark.gapY) patch({ gapY: clamped })
            }}
            className="w-full border rounded px-2 py-1 text-sm mt-1"
          />
        </label>
      </div>

      {/* 单块预览 */}
      <div className="border rounded bg-gray-50 p-2 flex flex-col items-center">
        <span className="text-xs text-gray-400 self-start mb-1">单块预览（实际按间距平铺全页）</span>
        <div
          className="min-h-[60px] flex items-center justify-center checkerboard"
          style={{ width: '100%' }}
        >
          {tilePreview ? (
            <img
              src={`data:image/png;base64,${tilePreview}`}
              alt="水印块预览"
              className="max-w-full"
              style={{ maxHeight: 80, opacity: watermark.opacity * 2.2 }}
            />
          ) : (
            <span className="text-xs text-gray-300">输入文字后显示预览</span>
          )}
        </div>
      </div>
    </div>
  )
}
