/**
 * 【FEAT-26】自由文字批注章编辑器弹窗
 *
 * 支持多行中文文本、变量（{YYYY} {MM} {DD} {fileName}）、常用办公短语一键填充、
 * 字体/字号/加粗/斜体/对齐/边框/可选底色，实时 2x 高清 Canvas 预览；
 * 支持：
 * 1) 直接放置到当前页（同时写入印章库为文字章，便于双击二次编辑）；
 * 2) 仅保存到印章库（归类为「文字」分类）；
 * 3) 编辑模式（画布上双击已有文字章原地更新内容与样式）。
 */
import { useMemo, useState } from 'react'
import { Type, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { generateId } from '../utils/file'
import { drawRichTextStampToPng, dynamicStampName } from '../utils/dynamicStampDraw'
import { DEFAULT_DYNAMIC_TEXT_SPEC, type DynamicTextSpec } from '../../../core/dynamicStamp'
import { toast } from './Toast'
import type { StampConfig } from '@shared/index'

const QUICK_PHRASES = [
  '与原件核对无误\n{YYYY}-{MM}-{DD}',
  '已审核同意\n经办人：',
  '仅用于本次业务办理\n他用无效',
  '附件原件已核验\n{YYYY}年{MM}月{DD}日',
]

interface TextStampModalProps {
  onClose: () => void
  /** 若传入则进入「双击原地编辑」模式 */
  editingConfig?: StampConfig | null
  /** 直接放置到当前页回调 */
  onPlace?: (payload: { base64: string; width: number; height: number; spec: DynamicTextSpec }) => void
}

export function TextStampModal({ onClose, editingConfig, onPlace }: TextStampModalProps) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const updateStampConfig = useStampStore((s) => s.updateStampConfig)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const currentPage = useStampStore((s) => s.currentPage)

  const initialSpec: DynamicTextSpec =
    editingConfig?.dynamicSpec?.kind === 'text'
      ? { ...DEFAULT_DYNAMIC_TEXT_SPEC, ...editingConfig.dynamicSpec }
      : { ...DEFAULT_DYNAMIC_TEXT_SPEC }

  const [spec, setSpec] = useState<DynamicTextSpec>(initialSpec)

  const patch = (p: Partial<DynamicTextSpec>) => setSpec((prev) => ({ ...prev, ...p }))

  const preview = useMemo(() => {
    try {
      return drawRichTextStampToPng(spec, { fileName: pdfFile?.fileName })
    } catch {
      return null
    }
  }, [spec, pdfFile?.fileName])

  const handleSaveEdit = () => {
    if (!editingConfig || !preview) return
    updateStampConfig(editingConfig.id, {
      name: dynamicStampName(spec),
      imageBase64: preview.base64,
      defaultWidth: preview.width,
      defaultHeight: preview.height,
      dynamicSpec: spec,
      renderedAt: Date.now(),
    })

    // 同步调整画布上已放置的该文字批注章宽高比，避免编辑行数/字数后拉伸变形
    const aspect = preview.height / Math.max(1, preview.width)
    const state = useStampStore.getState()
    const adjustRecord = (
      ps: Record<number, import('@shared/index').PageStamp[]>,
      pageAspect: number
    ) => {
      let changed = false
      const next: Record<number, import('@shared/index').PageStamp[]> = {}
      for (const [k, list] of Object.entries(ps)) {
        next[Number(k)] = list.map((s) => {
          if (s.stampConfigId !== editingConfig.id) return s
          changed = true
          const newHeight = Math.max(0.01, Math.min(1, s.position.width * pageAspect * aspect))
          const newY = Math.min(Math.max(0, 1 - newHeight), s.position.y)
          return {
            ...s,
            position: {
              ...s.position,
              height: newHeight,
              y: newY,
            },
          }
        })
      }
      return changed ? next : ps
    }

    const curPageAspect =
      state.currentPageSizePt.widthPt / Math.max(1, state.currentPageSizePt.heightPt)
    const nextPageStamps = adjustRecord(state.pageStamps, curPageAspect)
    const nextTabs = state.tabs.map((t) => {
      const tabPageAspect =
        t.currentPageSizePt.widthPt / Math.max(1, t.currentPageSizePt.heightPt)
      return {
        ...t,
        pageStamps: adjustRecord(t.pageStamps, tabPageAspect),
      }
    })
    useStampStore.setState({ pageStamps: nextPageStamps, tabs: nextTabs })

    toast.success('文字批注章已更新')
    onClose()
  }

  const handleSaveToLibrary = () => {
    if (!preview) return
    const config: StampConfig = {
      id: generateId(),
      name: dynamicStampName(spec),
      imageBase64: preview.base64,
      mimeType: 'image/png',
      defaultWidth: preview.width,
      defaultHeight: preview.height,
      category: '文字',
      createdAt: Date.now(),
      dynamicSpec: spec,
      renderedAt: Date.now(),
    }
    addStampConfig(config)
    toast.success('文字批注章已存入印章库')
  }

  const handlePlace = () => {
    if (!preview) return
    if (!pdfFile) {
      toast.warning('请先打开 PDF 文件后再放置')
      return
    }
    if (onPlace) {
      onPlace({ base64: preview.base64, width: preview.width, height: preview.height, spec })
    }
    toast.success(`文字批注已放置到第 ${currentPage + 1} 页（双击可重新编辑）`)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white dark:bg-card dark:text-foreground rounded-lg shadow-xl w-[660px] max-w-[95vw] max-h-[90vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-gray-200 dark:border-border">
          <span className="font-medium flex items-center gap-1.5">
            <Type size={16} className="text-blue-600" />
            {editingConfig ? '编辑文字批注章' : '自由文字批注章'}
          </span>
          <button
            onClick={onClose}
            className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 左侧：输入与样式 */}
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-gray-500 dark:text-muted-foreground">
                  批注文字（支持换行及 {'{YYYY} {MM} {DD} {fileName}'}）
                </span>
              </div>
              <textarea
                rows={4}
                value={spec.text}
                onChange={(e) => patch({ text: e.target.value })}
                placeholder="输入批注内容..."
                className="w-full border rounded px-2.5 py-1.5 text-sm dark:bg-secondary dark:border-border"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {QUICK_PHRASES.map((phrase) => (
                  <button
                    key={phrase}
                    type="button"
                    onClick={() => patch({ text: phrase })}
                    className="px-2 py-0.5 text-[11px] rounded bg-gray-100 dark:bg-secondary hover:bg-blue-50 dark:hover:bg-blue-950/40 text-gray-600 dark:text-muted-foreground"
                  >
                    {phrase.split('\n')[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-gray-500">字体</span>
                <select
                  value={spec.fontFamily}
                  onChange={(e) => patch({ fontFamily: e.target.value as DynamicTextSpec['fontFamily'] })}
                  className="w-full border rounded px-2 py-1 text-xs mt-1 dark:bg-secondary dark:border-border"
                >
                  <option value="sans">黑体 / 微软雅黑</option>
                  <option value="serif">宋体</option>
                  <option value="kai">楷体</option>
                  <option value="mono">等宽字体</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-gray-500">边框样式</span>
                <select
                  value={spec.borderStyle}
                  onChange={(e) => patch({ borderStyle: e.target.value as DynamicTextSpec['borderStyle'] })}
                  className="w-full border rounded px-2 py-1 text-xs mt-1 dark:bg-secondary dark:border-border"
                >
                  <option value="none">无边框</option>
                  <option value="rect">矩形细框</option>
                  <option value="rounded">圆角边框</option>
                  <option value="double">双线印章框</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="text-xs text-gray-500">字号 {spec.fontSize}px</span>
                <input
                  type="range"
                  min={16}
                  max={72}
                  value={spec.fontSize}
                  onChange={(e) => patch({ fontSize: Number(e.target.value) })}
                  className="w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-gray-500">颜色</span>
                <input
                  type="color"
                  value={spec.color}
                  onChange={(e) => patch({ color: e.target.value })}
                  className="w-full h-7 border rounded mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs text-gray-500">对齐</span>
                <select
                  value={spec.align || 'center'}
                  onChange={(e) => patch({ align: e.target.value as DynamicTextSpec['align'] })}
                  className="w-full border rounded px-1.5 py-1 text-xs mt-1 dark:bg-secondary dark:border-border"
                >
                  <option value="left">左对齐</option>
                  <option value="center">居中</option>
                  <option value="right">右对齐</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-gray-600 dark:text-muted-foreground">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={!!spec.bold}
                  onChange={(e) => patch({ bold: e.target.checked })}
                />
                加粗
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={!!spec.italic}
                  onChange={(e) => patch({ italic: e.target.checked })}
                />
                斜体
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={!!spec.backgroundColor && spec.backgroundColor !== 'transparent'}
                  onChange={(e) =>
                    patch({ backgroundColor: e.target.checked ? '#fffbeb' : 'transparent' })
                  }
                />
                浅黄便签底色
              </label>
            </div>
          </div>

          {/* 右侧：透明棋盘格实时预览 */}
          <div className="flex flex-col">
            <span className="text-xs text-gray-500 mb-1">实时预览（2× 高清透明 PNG）</span>
            <div
              className="flex-1 min-h-[200px] rounded-lg border border-gray-200 dark:border-border flex items-center justify-center p-4 overflow-hidden"
              style={{
                background:
                  'repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px',
              }}
            >
              {preview && (
                <img
                  src={`data:image/png;base64,${preview.base64}`}
                  alt="文字批注预览"
                  className="max-w-full max-h-56 object-contain"
                />
              )}
            </div>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-gray-200 dark:border-border flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 dark:border-border dark:hover:bg-secondary"
          >
            取消
          </button>
          {editingConfig ? (
            <button
              onClick={handleSaveEdit}
              className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
            >
              保存修改
            </button>
          ) : (
            <>
              <button
                onClick={handleSaveToLibrary}
                className="px-3 py-1.5 text-sm border border-blue-200 text-blue-600 rounded hover:bg-blue-50 dark:border-blue-800 dark:hover:bg-blue-950/30"
              >
                仅存入印章库
              </button>
              <button
                onClick={handlePlace}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
              >
                放置到当前页
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
