/**
 * 【FEAT-06】内置电子印章生成器弹窗
 * 纯 Canvas 2D 生成圆/椭圆/方章透明 PNG，实时预览，一键保存到印章库。
 * 绘制逻辑见 utils/stampDraw.ts。
 */

import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import {
  generateStampDataUrl,
  DEFAULT_STAMP_DRAW_OPTIONS,
  type StampDrawOptions,
  type StampShape,
} from '../utils/stampDraw'
import { generateId } from '../utils/file'
import { toast } from './Toast'

interface StampGeneratorModalProps {
  onClose: () => void
}

/** 各形状建议物理尺寸（mm） */
const SUGGESTED_MM: Record<StampShape, { width: number; height: number }> = {
  circle: { width: 40, height: 40 },
  ellipse: { width: 40, height: 30 },
  square: { width: 20, height: 20 },
}

export function StampGeneratorModal({ onClose }: StampGeneratorModalProps) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const [options, setOptions] = useState<StampDrawOptions>({ ...DEFAULT_STAMP_DRAW_OPTIONS })
  const [previewUrl, setPreviewUrl] = useState(() => {
    try {
      return generateStampDataUrl(DEFAULT_STAMP_DRAW_OPTIONS)
    } catch {
      return ''
    }
  })

  const patch = (p: Partial<StampDrawOptions>) => {
    const next = { ...options, ...p }
    setOptions(next)
    try {
      setPreviewUrl(generateStampDataUrl(next))
    } catch {
      // 画布尚未就绪时忽略
    }
  }

  const handleSave = () => {
    if (!previewUrl) return
    const base64 = previewUrl.split(',')[1] || ''
    const suggested = SUGGESTED_MM[options.shape]
    const baseName =
      options.shape === 'square'
        ? options.title.trim() || '法人章'
        : options.subtitle.trim() || options.title.trim() || '电子章'
    const name = `${baseName}_${options.shape === 'square' ? '方章' : options.shape === 'ellipse' ? '椭圆章' : '圆章'}`
    addStampConfig({
      id: generateId(),
      name,
      imageBase64: base64,
      mimeType: 'image/png',
      defaultWidth: 600,
      defaultHeight: 600,
      category: '公章',
      defaultWidthMm: suggested.width,
      createdAt: Date.now(),
    })
    toast.success(`已生成并保存印章：${name}`)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-white dark:bg-card rounded-xl shadow-2xl w-[820px] max-w-[95vw] max-h-[92vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h2 className="text-base font-semibold">电子印章生成器</h2>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100"><X size={18} /></button>
        </div>

        <div className="p-5 grid grid-cols-2 gap-5">
          {/* 实时预览 */}
          <div>
            <div className="text-xs text-gray-500 mb-1">实时预览（透明 PNG）</div>
            <div className="h-72 rounded-lg border border-gray-200 flex items-center justify-center overflow-hidden" style={{ background: 'repeating-conic-gradient(#d1d5db 0% 25%, #ffffff 0% 50%) 50% / 16px 16px' }}>
              {previewUrl && <img src={previewUrl} alt="印章预览" className="max-w-full max-h-full object-contain" />}
            </div>
          </div>

          {/* 参数面板 */}
          <div className="space-y-3 text-xs text-gray-600">
            <label className="block">印章形状
              <select value={options.shape} onChange={(e) => patch({ shape: e.target.value as StampShape })} className="block w-full mt-1 border border-gray-200 rounded px-2 py-1">
                <option value="circle">圆形公章</option>
                <option value="ellipse">椭圆章</option>
                <option value="square">方形法人章</option>
              </select>
            </label>
            <label className="block">{options.shape === 'square' ? '姓名' : '公司全称（弧形）'}
              <input value={options.title} onChange={(e) => patch({ title: e.target.value })} className="block w-full mt-1 border border-gray-200 rounded px-2 py-1" />
            </label>
            {options.shape !== 'square' && (
              <label className="block">副标题
                <input value={options.subtitle} onChange={(e) => patch({ subtitle: e.target.value })} className="block w-full mt-1 border border-gray-200 rounded px-2 py-1" />
              </label>
            )}
            {options.shape !== 'square' && (
              <label className="block">防伪编码 / 税号
                <input value={options.code} onChange={(e) => patch({ code: e.target.value })} className="block w-full mt-1 border border-gray-200 rounded px-2 py-1" />
              </label>
            )}
            <label className="block">印章颜色
              <input type="color" value={options.color} onChange={(e) => patch({ color: e.target.value })} className="block w-full mt-1 h-8 border border-gray-200 rounded" />
            </label>
            <div className="flex flex-wrap gap-4">
              {options.shape !== 'square' && (
                <label className="flex items-center gap-1"><input type="checkbox" checked={options.star} onChange={(e) => patch({ star: e.target.checked })} /> 中心五角星</label>
              )}
              <label className="flex items-center gap-1"><input type="checkbox" checked={options.doubleRing} onChange={(e) => patch({ doubleRing: e.target.checked })} /> 双环边框</label>
            </div>
            <label className="block">做旧质感 {options.distress.toFixed(2)}
              <input type="range" min={0} max={0.8} step={0.05} value={options.distress} onChange={(e) => patch({ distress: Number(e.target.value) })} className="block w-full mt-2" />
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-200">
          <button onClick={onClose} className="px-4 py-1.5 text-sm rounded border border-gray-300 hover:bg-gray-50">取消</button>
          <button onClick={handleSave} disabled={!previewUrl} className="px-4 py-1.5 text-sm rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-40 flex items-center gap-1">
            <Check size={15} /> 保存到印章库
          </button>
        </div>
      </div>
    </div>
  )
}
