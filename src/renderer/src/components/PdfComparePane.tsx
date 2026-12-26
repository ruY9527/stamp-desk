/**
 * 【FEAT-71】双文档并排对比只读预览窗格
 *
 * 允许在多标签工作台打开两份 PDF 时，右侧并排展示另一标签的页面画面，
 * 支持同步翻页/缩放与独立翻页切换，便于核对盖章前后或新旧合同版本差异。
 */
import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { ChevronLeft, ChevronRight, Link2, Unlink2, X, Loader2 } from 'lucide-react'
import { useStampStore, type DocumentTab } from '../stores/useStampStore'

interface PdfComparePaneProps {
  compareTabId: string | null
  onSelectCompareTab: (tabId: string) => void
  onClose: () => void
}

export function PdfComparePane({
  compareTabId,
  onSelectCompareTab,
  onClose,
}: PdfComparePaneProps) {
  const tabs = useStampStore((s) => s.tabs)
  const activeTabId = useStampStore((s) => s.activeTabId)
  const mainPage = useStampStore((s) => s.currentPage)
  const mainZoom = useStampStore((s) => s.zoom)

  const otherTabs = tabs.filter((t) => t.id !== activeTabId)
  const targetTab: DocumentTab | undefined =
    otherTabs.find((t) => t.id === compareTabId) || otherTabs[0]

  const [syncNav, setSyncNav] = useState(true)
  const [localPage, setLocalPage] = useState(0)
  const [pageCount, setPageCount] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null)

  const effectivePage = Math.max(0, Math.min(pageCount - 1, syncNav ? mainPage : localPage))

  // 加载目标标签的 PDF 文档（优先复用内存 pdfBuffer，无则按 filePath 读取）
  useEffect(() => {
    let cancelled = false
    let docRef: pdfjsLib.PDFDocumentProxy | null = null

    const load = async () => {
      if (!targetTab) {
        setPdfDoc(null)
        return
      }
      setLoading(true)
      setError(null)
      try {
        let data: ArrayBuffer | null = targetTab.pdfBuffer ? targetTab.pdfBuffer.slice(0) : null
        if (!data && targetTab.filePath) {
          const res = await window.electronAPI.readPdf(targetTab.filePath)
          data = res.buffer
        }
        if (!data) {
          throw new Error('无法读取对比文档内容')
        }
        const doc = await pdfjsLib.getDocument({
          data,
          password: targetTab.pdfPassword || undefined,
        }).promise
        if (cancelled) {
          await doc.destroy()
          return
        }
        docRef = doc
        setPdfDoc(doc)
        setPageCount(doc.numPages)
        setLocalPage((p) => Math.max(0, Math.min(doc.numPages - 1, p)))
      } catch (err) {
        if (!cancelled) {
          setPdfDoc(null)
          setError(err instanceof Error ? err.message : '加载对比文档失败')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel()
        } catch {
          // ignore
        }
        renderTaskRef.current = null
      }
      if (docRef) void docRef.destroy()
    }
  }, [targetTab?.id, targetTab?.pdfBuffer, targetTab?.filePath, targetTab?.pdfPassword])

  // 渲染指定页到 Canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false
    const render = async () => {
      try {
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel()
          } catch {
            // ignore
          }
          renderTaskRef.current = null
        }
        const page = await pdfDoc.getPage(effectivePage + 1)
        if (cancelled || !canvasRef.current) return
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const scale = Math.max(0.4, Math.min(2.5, mainZoom))
        const vp = page.getViewport({ scale })
        const renderVp = page.getViewport({ scale: scale * dpr })
        const canvas = canvasRef.current
        canvas.width = Math.max(1, Math.floor(renderVp.width))
        canvas.height = Math.max(1, Math.floor(renderVp.height))
        canvas.style.width = `${Math.round(vp.width)}px`
        canvas.style.height = `${Math.round(vp.height)}px`
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        const task = page.render({ canvasContext: ctx, viewport: renderVp })
        renderTaskRef.current = task
        await task.promise
      } catch {
        // 取消渲染时忽略
      }
    }
    void render()
    return () => {
      cancelled = true
    }
  }, [pdfDoc, effectivePage, mainZoom])

  if (otherTabs.length === 0) {
    return null
  }

  return (
    <div className="flex-1 min-w-0 flex flex-col border-l border-gray-200 dark:border-border bg-gray-100/70 dark:bg-muted/20">
      {/* 对比栏头部 */}
      <div className="h-9 px-2.5 bg-white dark:bg-card border-b border-gray-200 dark:border-border flex items-center justify-between gap-2 text-xs shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 font-medium shrink-0">
            对比
          </span>
          <select
            value={targetTab?.id || ''}
            onChange={(e) => onSelectCompareTab(e.target.value)}
            className="border border-gray-200 dark:border-border dark:bg-secondary rounded px-1.5 py-0.5 text-xs max-w-[180px] truncate"
            title="选择对比标签文档"
          >
            {otherTabs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fileName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setSyncNav((v) => !v)}
            className={`px-1.5 py-0.5 rounded border text-[11px] flex items-center gap-1 ${
              syncNav
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:border-indigo-700 dark:text-indigo-300'
                : 'border-gray-200 dark:border-border text-gray-500 hover:bg-gray-50'
            }`}
            title={syncNav ? '已同步主画布翻页，点击切换独立翻页' : '独立翻页模式，点击同步主画布翻页'}
          >
            {syncNav ? <Link2 size={11} /> : <Unlink2 size={11} />}
            {syncNav ? '同步页' : '独立页'}
          </button>

          {!syncNav && (
            <div className="flex items-center gap-0.5">
              <button
                onClick={() => setLocalPage((p) => Math.max(0, p - 1))}
                disabled={effectivePage <= 0}
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary disabled:opacity-30"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="text-[11px] text-gray-500 tabular-nums">
                {effectivePage + 1}/{pageCount}
              </span>
              <button
                onClick={() => setLocalPage((p) => Math.min(pageCount - 1, p + 1))}
                disabled={effectivePage >= pageCount - 1}
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary disabled:opacity-30"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}

          {syncNav && (
            <span className="text-[11px] text-gray-400 tabular-nums">
              {effectivePage + 1}/{pageCount}
            </span>
          )}

          <button
            onClick={onClose}
            className="w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary text-gray-500"
            title="退出并排对比"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* 只读画布区 */}
      <div className="flex-1 overflow-auto flex items-start justify-center p-4">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-gray-500 mt-12">
            <Loader2 size={15} className="animate-spin" /> 正在加载对比文档…
          </div>
        ) : error ? (
          <div className="text-xs text-red-500 mt-12">{error}</div>
        ) : (
          <div className="relative shadow-lg bg-white">
            <canvas ref={canvasRef} className="block" />
          </div>
        )}
      </div>
    </div>
  )
}
