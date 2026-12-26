/**
 * 文字水印设置面板（FEAT-13）
 * 中文兼容：文字先由 Canvas 渲染为透明 PNG（renderWatermarkTile），
 * 导出时由主进程按间距网格平铺嵌入 PDF。
 */
import { useEffect, useState } from 'react'
import { Droplets, X, Image as ImageIcon, Type, Upload } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { useI18n } from '../hooks/useI18n'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { arrayBufferToBase64, detectImageMimeType, ensurePdfCompatibleImage } from '../utils/file'
import { toast } from './Toast'
import type { WatermarkConfig } from '@shared/index'

export function WatermarkPanel() {
  const { t } = useI18n()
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

  const mode = watermark.mode === 'image' ? 'image' : 'text'
  const layout = watermark.layout === 'center' ? 'center' : 'tile'

  /** 配置变化时重新渲染单块水印 PNG 预览 */
  useEffect(() => {
    if (mode === 'text' && watermark.text) {
      setTilePreview(renderWatermarkTile(watermark))
    } else if (mode === 'image' && watermark.imageBase64) {
      setTilePreview(watermark.imageBase64)
    } else {
      setTilePreview('')
    }
  }, [mode, watermark.text, watermark.fontSize, watermark.color, watermark.angle, watermark.imageBase64])

  /** 局部更新配置：改动后清除旧 tile，导出前会重新生成 */
  const patch = (updates: Partial<WatermarkConfig>) => {
    setWatermark({ ...watermark, ...updates, tileImageBase64: undefined })
  }

  /** 【FEAT-52】选择图片/Logo 作为水印 */
  const handleSelectImage = async () => {
    const filePath = await window.electronAPI.selectStamp()
    if (!filePath) return
    try {
      const buffer = await window.electronAPI.readFile(filePath)
      const rawBase64 = arrayBufferToBase64(buffer)
      const mime = detectImageMimeType(rawBase64)
      const normalized = await ensurePdfCompatibleImage(rawBase64, mime)
      patch({ mode: 'image', imageBase64: normalized.base64, enabled: true })
      toast.success('已加载水印图片')
    } catch (err) {
      toast.error('加载水印图片失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Droplets size={15} /> {t('watermark.title')}
        </div>
        <label className="flex items-center gap-1 text-xs text-gray-600 cursor-pointer">
          <input
            type="checkbox"
            checked={watermark.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {t('watermark.enable')}
        </label>
      </div>

      {/* 【FEAT-52】类型与布局模式切换 */}
      <div className="grid grid-cols-2 gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => patch({ mode: 'text' })}
          className={`py-1.5 rounded border flex items-center justify-center gap-1 ${
            mode === 'text'
              ? 'bg-blue-500 text-white border-blue-500'
              : 'border-gray-200 dark:border-border text-gray-600 hover:bg-gray-50'
          }`}
        >
          <Type size={12} /> {t('watermark.modeText')}
        </button>
        <button
          type="button"
          onClick={() => patch({ mode: 'image' })}
          className={`py-1.5 rounded border flex items-center justify-center gap-1 ${
            mode === 'image'
              ? 'bg-blue-500 text-white border-blue-500'
              : 'border-gray-200 dark:border-border text-gray-600 hover:bg-gray-50'
          }`}
        >
          <ImageIcon size={12} /> {t('watermark.modeImage')}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => patch({ layout: 'tile' })}
          className={`py-1 rounded border ${
            layout === 'tile'
              ? 'bg-blue-50 text-blue-600 border-blue-300 font-medium'
              : 'border-gray-200 dark:border-border text-gray-500 hover:bg-gray-50'
          }`}
        >
          {t('watermark.layoutTile')}
        </button>
        <button
          type="button"
          onClick={() => patch({ layout: 'center' })}
          className={`py-1 rounded border ${
            layout === 'center'
              ? 'bg-blue-50 text-blue-600 border-blue-300 font-medium'
              : 'border-gray-200 dark:border-border text-gray-500 hover:bg-gray-50'
          }`}
        >
          {t('watermark.layoutCenter')}
        </button>
      </div>

      {mode === 'text' ? (
        <>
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
        </>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void handleSelectImage()}
              className="flex-1 py-1.5 text-xs border border-dashed border-blue-300 text-blue-600 rounded hover:bg-blue-50 flex items-center justify-center gap-1"
            >
              <Upload size={12} /> {watermark.imageBase64 ? '更换水印图片' : '选择水印图片 (PNG/JPG)'}
            </button>
            {watermark.imageBase64 && (
              <button
                type="button"
                onClick={() => patch({ imageBase64: undefined })}
                className="px-2 py-1 text-xs border border-red-200 text-red-500 rounded hover:bg-red-50"
                title="清除图片"
              >
                清除
              </button>
            )}
          </div>
          <label className="block text-xs text-gray-600">
            <div className="flex justify-between">
              <span>图片宽度占比</span>
              <span>{Math.round((watermark.imageScale ?? (layout === 'center' ? 0.36 : 0.18)) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.08}
              max={layout === 'center' ? 0.85 : 0.5}
              step={0.02}
              value={watermark.imageScale ?? (layout === 'center' ? 0.36 : 0.18)}
              onChange={(e) => patch({ imageScale: Number(e.target.value) })}
              className="w-full"
            />
          </label>
        </div>
      )}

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

      {/* 平铺间距（仅平铺模式显示） */}
      {layout === 'tile' && (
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
      )}

      {/* 单块预览 */}
      <div className="border rounded bg-gray-50 p-2 flex flex-col items-center">
        <span className="text-xs text-gray-400 self-start mb-1">
          {layout === 'center' ? '居中水印预览' : '单块预览（实际按间距平铺全页）'}
        </span>
        <div
          className="min-h-[60px] flex items-center justify-center checkerboard"
          style={{ width: '100%' }}
        >
          {tilePreview ? (
            <img
              src={`data:image/png;base64,${tilePreview}`}
              alt="水印块预览"
              className="max-w-full"
              style={{
                maxHeight: 80,
                opacity: Math.min(1, watermark.opacity * 2.2),
                transform: mode === 'image' ? `rotate(${watermark.angle}deg)` : undefined,
              }}
            />
          ) : (
            <span className="text-xs text-gray-300">
              {mode === 'image' ? '选择图片后显示预览' : '输入文字后显示预览'}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
