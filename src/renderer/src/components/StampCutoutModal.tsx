/**
 * 【FEAT-05】实拍印章抠图弹窗
 * 提供原图 / 透明棋盘格预览对比 + 阈值/羽化/颜色增强滑块，确认后保存为新印章。
 * 抠图算法在 utils/imageProcess.ts（纯 Canvas 2D）。
 */

import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import {
  applyCutout,
  applyInkFilterToImageData,
  DEFAULT_CUTOUT_OPTIONS,
  findContentBounds,
  type CutoutMode,
  type CutoutOptions,
} from '../utils/imageProcess'
import { INK_COLOR_PRESETS, type InkFilterOptions } from '../../../core/inkFilter'
import { generateId } from '../utils/file'
import { toast } from './Toast'

interface CutoutSource {
  base64: string
  mimeType: string
  name: string
  /** 覆盖原印章时传入 id */
  replaceId?: string
}

interface StampCutoutModalProps {
  source: CutoutSource | null
  onClose: () => void
}

/** 棋盘格背景 CSS（表示透明） */
const CHECKERBOARD =
  'repeating-conic-gradient(#d1d5db 0% 25%, #ffffff 0% 50%) 50% / 16px 16px'

export function StampCutoutModal({ source, onClose }: StampCutoutModalProps) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const setStampConfigs = useStampStore((s) => s.setStampConfigs)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const [options, setOptions] = useState<CutoutOptions>(DEFAULT_CUTOUT_OPTIONS)
  const [skipCutout, setSkipCutout] = useState(false)
  const [inkFilter, setInkFilter] = useState<InkFilterOptions>({
    targetHex: '',
    tintStrength: 0.85,
    agedAmount: 0,
    seed: 1337,
  })
  const [resultUrl, setResultUrl] = useState<string>('')
  const [resultSize, setResultSize] = useState({ width: 0, height: 0 })
  const [sourceUrl, setSourceUrl] = useState<string>('')
  const [processing, setProcessing] = useState(false)

  // 源图变化时恢复默认参数并重新处理
  useEffect(() => {
    if (!source) return
    setOptions({ ...DEFAULT_CUTOUT_OPTIONS })
    setSkipCutout(false)
    setInkFilter({ targetHex: '', tintStrength: 0.85, agedAmount: 0, seed: 1337 })
    setSourceUrl(`data:${source.mimeType};base64,${source.base64}`)
  }, [source])

  // 参数变化时实时重算（防抖由 React 批处理承担，Canvas 尺寸通常不大）
  useEffect(() => {
    if (!source || !sourceUrl) return
    let cancelled = false
    setProcessing(true)
    const run = async () => {
      try {
        const img = new Image()
        img.src = sourceUrl
        const loaded = await new Promise<boolean>((res) => {
          img.onload = () => res(true)
          img.onerror = () => res(false)
        })
        if (cancelled) return
        if (!loaded || img.naturalWidth === 0 || img.naturalHeight === 0) {
          setResultUrl('')
          setResultSize({ width: 0, height: 0 })
          toast.error('图片解码失败，请更换为有效的 PNG / JPG 图片')
          return
        }
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0)
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        if (!skipCutout) {
          applyCutout(imageData, options)
        }
        applyInkFilterToImageData(imageData, inkFilter)
        ctx.putImageData(imageData, 0, 0)

        if (options.autoTrim) {
          const bounds = findContentBounds(imageData)
          if (bounds && bounds.width > 0 && bounds.height > 0) {
            const out = document.createElement('canvas')
            out.width = bounds.width
            out.height = bounds.height
            out.getContext('2d')!.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
            if (!cancelled) {
              setResultUrl(out.toDataURL('image/png'))
              setResultSize({ width: bounds.width, height: bounds.height })
            }
            return
          }
        }
        if (!cancelled) {
          setResultUrl(canvas.toDataURL('image/png'))
          setResultSize({ width: canvas.width, height: canvas.height })
        }
      } catch (err) {
        if (!cancelled) {
          setResultUrl('')
          toast.error('抠图处理失败：' + (err instanceof Error ? err.message : '未知错误'))
        }
      } finally {
        if (!cancelled) setProcessing(false)
      }
    }
    void run()
    return () => { cancelled = true }
  }, [source, sourceUrl, options, skipCutout, inkFilter])

  if (!source) return null

  const patch = (p: Partial<CutoutOptions>) => setOptions((o) => ({ ...o, ...p }))

  /** 保存抠图结果到印章库 */
  const handleSave = () => {
    if (!resultUrl) return
    const base64 = resultUrl.split(',')[1] || ''
    const name = `${source.name.replace(/\.[^.]+$/, '')}_抠图`
    if (source.replaceId) {
      setStampConfigs(stampConfigs.map((c) =>
        c.id === source.replaceId
          ? { ...c, imageBase64: base64, mimeType: 'image/png', defaultWidth: resultSize.width, defaultHeight: resultSize.height }
          : c
      ))
      toast.success('印章已抠图更新')
    } else {
      addStampConfig({
        id: generateId(),
        name,
        imageBase64: base64,
        mimeType: 'image/png',
        defaultWidth: resultSize.width,
        defaultHeight: resultSize.height,
        category: '未分类',
        createdAt: Date.now(),
      })
      toast.success(`已保存抠图印章：${name}`)
    }
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-[860px] max-w-[95vw] max-h-[92vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h2 className="text-base font-semibold">印章抠图与印泥仿真调色</h2>
          <button onClick={onClose} className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100"><X size={18} /></button>
        </div>

        <div className="p-5 grid grid-cols-2 gap-4">
          <div>
            <div className="text-xs text-gray-500 mb-1">原图</div>
            <div className="h-64 rounded-lg border border-gray-200 flex items-center justify-center overflow-hidden bg-gray-50">
              {sourceUrl && <img src={sourceUrl} alt="原图" className="max-w-full max-h-full object-contain" />}
            </div>
          </div>
          <div>
            <div className="text-xs text-gray-500 mb-1">抠图预览（棋盘格=透明）{processing && ' · 处理中…'}</div>
            <div className="h-64 rounded-lg border border-gray-200 overflow-hidden" style={{ background: CHECKERBOARD }}>
              {resultUrl && <img src={resultUrl} alt="抠图预览" className="w-full h-full object-contain" />}
            </div>
          </div>
        </div>

        <div className="px-5 pb-4 grid grid-cols-2 gap-x-6 gap-y-3">
          <label className="text-xs text-gray-600">提取模式
            <select value={options.mode} onChange={(e) => patch({ mode: e.target.value as CutoutMode })} className="block w-full mt-1 border border-gray-200 rounded px-2 py-1">
              <option value="red">红色印章</option>
              <option value="blue">蓝色印章</option>
              <option value="white">通用去白底</option>
            </select>
          </label>
          <label className="text-xs text-gray-600">颜色阈值 {options.colorThreshold}
            <input type="range" min={0} max={120} value={options.colorThreshold} onChange={(e) => patch({ colorThreshold: Number(e.target.value) })} className="block w-full mt-2" />
          </label>
          <label className="text-xs text-gray-600">亮度阈值 {options.brightnessThreshold}
            <input type="range" min={100} max={255} value={options.brightnessThreshold} onChange={(e) => patch({ brightnessThreshold: Number(e.target.value) })} className="block w-full mt-2" />
          </label>
          <label className="text-xs text-gray-600">边缘羽化 {options.feather.toFixed(2)}
            <input type="range" min={0} max={0.6} step={0.05} value={options.feather} onChange={(e) => patch({ feather: Number(e.target.value) })} className="block w-full mt-2" />
          </label>
          <label className="text-xs text-gray-600">颜色增强 {options.saturation.toFixed(1)}
            <input type="range" min={1} max={2} step={0.1} value={options.saturation} onChange={(e) => patch({ saturation: Number(e.target.value) })} className="block w-full mt-2" />
          </label>
          <label className="flex items-center gap-2 text-xs text-gray-600 self-end">
            <input type="checkbox" checked={options.autoTrim} onChange={(e) => patch({ autoTrim: e.target.checked })} />
            自动裁剪透明边距
          </label>
          <label className="flex items-center gap-2 text-xs text-gray-600 self-end">
            <input type="checkbox" checked={skipCutout} onChange={(e) => setSkipCutout(e.target.checked)} />
            已是透明 PNG（跳过抠图，仅调色/做旧）
          </label>
        </div>

        {/* 【FEAT-68】印泥提纯与纸纹做旧 */}
        <div className="px-5 pb-4 pt-3 border-t border-gray-100">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-gray-700">印泥提纯与纸纹做旧（可选）</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setInkFilter((f) => ({ ...f, targetHex: '' }))}
                className={`px-2 py-0.5 rounded text-[11px] border ${
                  !inkFilter.targetHex
                    ? 'border-blue-500 bg-blue-50 text-blue-600'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}
              >
                保持原色
              </button>
              {INK_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setInkFilter((f) => ({ ...f, targetHex: preset.hex }))}
                  className={`px-2 py-0.5 rounded text-[11px] border flex items-center gap-1 ${
                    inkFilter.targetHex === preset.hex
                      ? 'border-blue-500 bg-blue-50 text-blue-600'
                      : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: preset.hex }} />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2">
            <label className="text-xs text-gray-600">
              提纯染色强度 {Math.round((inkFilter.tintStrength ?? 0.85) * 100)}%
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                disabled={!inkFilter.targetHex}
                value={inkFilter.tintStrength ?? 0.85}
                onChange={(e) => setInkFilter((f) => ({ ...f, tintStrength: Number(e.target.value) }))}
                className="block w-full mt-1.5 disabled:opacity-40"
              />
            </label>
            <label className="text-xs text-gray-600">
              纸纹微漏墨做旧 {Math.round((inkFilter.agedAmount ?? 0) * 100)}%
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={inkFilter.agedAmount ?? 0}
                onChange={(e) => setInkFilter((f) => ({ ...f, agedAmount: Number(e.target.value) }))}
                className="block w-full mt-1.5"
              />
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-gray-200">
          <button onClick={onClose} className="px-4 py-1.5 text-sm rounded border border-gray-300 hover:bg-gray-50">取消</button>
          <button onClick={handleSave} disabled={!resultUrl || processing} className="px-4 py-1.5 text-sm rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-40 flex items-center gap-1">
            <Check size={15} /> 保存到印章库
          </button>
        </div>
      </div>
    </div>
  )
}
