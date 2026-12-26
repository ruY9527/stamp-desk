/**
 * 【FEAT-49】动态页码章配置弹窗
 *
 * 支持自定义页码模板（{page} / {total}）、起始页码、封面跳过（skipFirst）、
 * 对齐方式与样式预设；保存后可存入印章库，或直接一键应用到当前文档全篇底部。
 */
import { useMemo, useState } from 'react'
import { X, Hash, Check } from 'lucide-react'
import {
  DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC,
  type DynamicPageNumberSpec,
} from '../../../core/dynamicStamp'
import { formatPageNumberText, resolvePageNumberX } from '../../../core/pageNumberStamp'
import { renderDynamicStamp, dynamicStampName } from '../utils/dynamicStampDraw'
import { useStampStore } from '../stores/useStampStore'
import { generateId } from '../utils/file'
import { toast } from './Toast'

const PATTERN_PRESETS = [
  { label: '中文公文', value: '第 {page} 页 / 共 {total} 页' },
  { label: '简洁分数', value: '{page} / {total}' },
  { label: '横线居中', value: '- {page} -' },
  { label: '英文标准', value: 'Page {page} of {total}' },
]

interface PageNumberStampModalProps {
  onClose: () => void
}

export function PageNumberStampModal({ onClose }: PageNumberStampModalProps) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const placeStamp = useStampStore((s) => s.placeStamp)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)

  const [spec, setSpec] = useState<DynamicPageNumberSpec>({ ...DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC })
  const [name, setName] = useState('')

  const sampleTotal = Math.max(3, pdfFile?.pageCount || 5)
  const firstText = useMemo(
    () =>
      formatPageNumberText({
        pattern: spec.pattern,
        pageIndex: 0,
        totalPages: sampleTotal,
        startAt: spec.startAt,
        skipFirst: spec.skipFirst,
      }),
    [spec.pattern, spec.startAt, spec.skipFirst, sampleTotal]
  )
  const previewRendered = useMemo(() => {
    const previewPage = spec.skipFirst ? 1 : 0
    return renderDynamicStamp(spec, 0, new Date(), {
      pageIndex: previewPage,
      pageCount: sampleTotal,
    })
  }, [spec, sampleTotal])

  const buildStampConfig = () => {
    const rendered = renderDynamicStamp(spec, 0, new Date(), {
      pageIndex: spec.skipFirst ? 1 : 0,
      pageCount: sampleTotal,
    })
    return {
      id: generateId(),
      name: name.trim() || dynamicStampName(spec),
      imageBase64: rendered.base64,
      mimeType: 'image/png',
      defaultWidth: rendered.width || 220,
      defaultHeight: rendered.height || 64,
      category: '页码',
      dynamicSpec: spec,
      renderedAt: Date.now(),
      createdAt: Date.now(),
    }
  }

  const handleSaveOnly = () => {
    if (!spec.pattern.trim()) {
      toast.warning('请填写页码模板')
      return
    }
    const cfg = buildStampConfig()
    addStampConfig(cfg)
    toast.success(`已保存动态页码章：${cfg.name}`)
    onClose()
  }

  const handleSaveAndApplyAll = () => {
    if (!spec.pattern.trim()) {
      toast.warning('请填写页码模板')
      return
    }
    const cfg = buildStampConfig()
    addStampConfig(cfg)
    if (pdfFile) {
      const pageW = currentPageSizePt?.widthPt || 595
      const pageH = currentPageSizePt?.heightPt || 842
      const boxW = Math.min(0.45, Math.max(0.14, cfg.defaultWidth / (pageW * 2.4)))
      const aspect = cfg.defaultHeight / Math.max(1, cfg.defaultWidth)
      const boxH = Math.min(0.15, Math.max(0.028, (boxW * pageW * aspect) / pageH))
      const x = resolvePageNumberX(spec.align, boxW, 0.05)
      const y = Math.max(0.02, 1 - 0.035 - boxH)
      const pageCount = Math.max(1, pdfFile.pageCount)
      for (let p = 0; p < pageCount; p++) {
        if (spec.skipFirst && p === 0) continue
        placeStamp(p, {
          id: generateId(),
          stampConfigId: cfg.id,
          position: {
            x,
            y,
            width: boxW,
            height: boxH,
            rotation: 0,
            pageIndex: p,
            opacity: 1,
          },
          pageRule: { type: 'all' },
        })
      }
      toast.success(`已添加动态页码章并应用到全篇（共 ${pageCount} 页）`)
    } else {
      toast.success(`已保存动态页码章：${cfg.name}`)
    }
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="w-[460px] max-w-[95vw] bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-border">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Hash size={16} className="text-indigo-500" /> 动态页码章
          </div>
          <button
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-foreground"
          >
            <X size={17} />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          {/* 快捷预设 */}
          <div>
            <span className="text-gray-500 dark:text-muted-foreground">格式预设</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {PATTERN_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setSpec((prev) => ({ ...prev, pattern: p.value }))}
                  className={`px-2 py-1 rounded border text-xs ${
                    spec.pattern === p.value
                      ? 'bg-indigo-500 text-white border-indigo-500'
                      : 'border-gray-200 dark:border-border hover:bg-gray-50 dark:hover:bg-secondary'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 自定义模板 */}
          <label className="block">
            <span className="text-gray-500 dark:text-muted-foreground">
              页码模板（支持 {'{page}'} 当前页、{'{total}'} 总页数）
            </span>
            <input
              value={spec.pattern}
              onChange={(e) => setSpec((prev) => ({ ...prev, pattern: e.target.value }))}
              className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2.5 py-1.5 text-sm bg-white dark:bg-secondary"
              placeholder="第 {page} 页 / 共 {total} 页"
            />
          </label>

          {/* 起始页码 + 对齐 + 封面跳过 */}
          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="text-gray-500 dark:text-muted-foreground">起始页码</span>
              <input
                type="number"
                min={0}
                max={9999}
                value={spec.startAt}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0) {
                    setSpec((prev) => ({ ...prev, startAt: Math.round(v) }))
                  }
                }}
                className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2 py-1 text-sm bg-white dark:bg-secondary"
              />
            </label>
            <label className="block">
              <span className="text-gray-500 dark:text-muted-foreground">底部对齐</span>
              <select
                value={spec.align}
                onChange={(e) =>
                  setSpec((prev) => ({ ...prev, align: e.target.value as 'left' | 'center' | 'right' }))
                }
                className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2 py-1 text-sm bg-white dark:bg-secondary"
              >
                <option value="left">底左</option>
                <option value="center">底居中</option>
                <option value="right">底右</option>
              </select>
            </label>
            <label className="block">
              <span className="text-gray-500 dark:text-muted-foreground">边框</span>
              <select
                value={spec.borderStyle}
                onChange={(e) =>
                  setSpec((prev) => ({ ...prev, borderStyle: e.target.value as 'none' | 'rect' }))
                }
                className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2 py-1 text-sm bg-white dark:bg-secondary"
              >
                <option value="none">无边框</option>
                <option value="rect">矩形框</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={spec.skipFirst}
                onChange={(e) => setSpec((prev) => ({ ...prev, skipFirst: e.target.checked }))}
              />
              <span>跳过首页（封面不打页码）</span>
            </label>
          </div>

          {/* 颜色与字号 */}
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span className="text-gray-500 dark:text-muted-foreground">颜色</span>
              <input
                type="color"
                value={spec.color}
                onChange={(e) => setSpec((prev) => ({ ...prev, color: e.target.value }))}
                className="w-8 h-7 border rounded"
              />
            </label>
            <label className="flex-1">
              <div className="flex justify-between text-gray-500 dark:text-muted-foreground">
                <span>字号</span>
                <span>{spec.fontSize}px</span>
              </div>
              <input
                type="range"
                min={16}
                max={56}
                value={spec.fontSize}
                onChange={(e) => setSpec((prev) => ({ ...prev, fontSize: Number(e.target.value) }))}
                className="w-full"
              />
            </label>
          </div>

          {/* 自定义名称 */}
          <label className="block">
            <span className="text-gray-500 dark:text-muted-foreground">印章名称（可选）</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={dynamicStampName(spec)}
              className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2.5 py-1 text-sm bg-white dark:bg-secondary"
            />
          </label>

          {/* 实时预览 */}
          <div className="border border-gray-200 dark:border-border rounded-lg p-3 bg-gray-50 dark:bg-secondary/40 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-gray-500">
              <span>实时预览（模拟共 {sampleTotal} 页）</span>
              <span>
                第 1 页：{firstText ? firstText : '（跳过）'}
              </span>
            </div>
            <div className="min-h-[48px] flex items-center justify-center checkerboard rounded p-2">
              {previewRendered.base64 ? (
                <img
                  src={`data:image/png;base64,${previewRendered.base64}`}
                  alt="页码预览"
                  className="max-h-12 object-contain"
                />
              ) : (
                <span className="text-gray-400">无可显示预览</span>
              )}
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-gray-200 dark:border-border bg-gray-50 dark:bg-secondary/30 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-xs border border-gray-200 dark:border-border rounded hover:bg-white dark:hover:bg-secondary"
          >
            取消
          </button>
          <button
            onClick={handleSaveOnly}
            className="px-3 py-1.5 text-xs border border-indigo-300 text-indigo-600 dark:text-indigo-300 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
          >
            仅存入印章库
          </button>
          <button
            onClick={handleSaveAndApplyAll}
            className="px-3.5 py-1.5 text-xs bg-indigo-500 text-white rounded hover:bg-indigo-600 flex items-center gap-1"
          >
            <Check size={13} /> {pdfFile ? '保存并应用全篇' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
