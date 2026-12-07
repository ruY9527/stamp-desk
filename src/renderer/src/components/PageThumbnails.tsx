/**
 * 缩略图侧边栏（FEAT-11）
 * - 使用 IntersectionObserver 懒加载渲染缩略图，避免百页 PDF 一次性渲染卡顿
 * - 每页显示页码与印章数量红点角标
 * - 点击跳转页面、当前页高亮边框
 * - 支持一键折叠/展开
 */
import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

/** 单个缩略图卡片：进入视口才开始渲染 PDF 页 */
function ThumbnailItem({
  pdfDoc,
  pageNumber,
  active,
  stampCount,
  onSelect,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy
  pageNumber: number
  active: boolean
  stampCount: number
  onSelect: (page: number) => void
}) {
  const holderRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)
  const renderedRef = useRef(false)

  // IntersectionObserver：元素进入视口后标记为可见，触发一次渲染
  useEffect(() => {
    const el = holderRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { root: null, rootMargin: '120px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 可见后渲染缩略图（低分辨率，scale=0.18），renderTask 取消避免竞态
  useEffect(() => {
    renderedRef.current = false
  }, [pdfDoc, pageNumber])

  useEffect(() => {
    if (!visible || renderedRef.current) return
    let cancelled = false
    let task: pdfjsLib.RenderTask | null = null
    const run = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber)
        if (cancelled) return
        const viewport = page.getViewport({ scale: 0.18 })
        const canvas = canvasRef.current
        if (!canvas) return
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        task = page.render({ canvasContext: canvas.getContext('2d')!, viewport })
        await task.promise
        if (!cancelled) renderedRef.current = true
      } catch {
        // 取消属于正常流程
      }
    }
    void run()
    return () => {
      cancelled = true
      try {
        task?.cancel()
      } catch {
        // 忽略
      }
    }
  }, [visible, pdfDoc, pageNumber])

  return (
    <div
      ref={holderRef}
      onClick={() => onSelect(pageNumber - 1)}
      className={`relative cursor-pointer border-2 rounded p-1 transition-colors ${
        active ? 'border-blue-500 bg-blue-50' : 'border-transparent hover:border-gray-300'
      }`}
      title={`第 ${pageNumber} 页`}
    >
      <div className="flex justify-center bg-white shadow-sm min-h-[40px]">
        <canvas ref={canvasRef} className="block max-w-full" />
      </div>
      <div className="text-center text-xs text-gray-500 mt-0.5">{pageNumber}</div>
      {/* 印章数量红点角标 */}
      {stampCount > 0 && (
        <span className="absolute top-0.5 right-0.5 bg-red-500 text-white text-[10px] leading-none rounded-full min-w-4 h-4 flex items-center justify-center px-1">
          {stampCount}
        </span>
      )}
    </div>
  )
}

export function PageThumbnails() {
  const pdfBuffer = useStampStore((s) => s.pdfBuffer)
  const currentPage = useStampStore((s) => s.currentPage)
  const setCurrentPage = useStampStore((s) => s.setCurrentPage)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [collapsed, setCollapsed] = useState(false)

  useEffect(() => {
    if (!pdfBuffer) return
    let cancelled = false
    setPdfDoc(null)
    const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) })
    loadingTask.promise
      .then((doc) => {
        if (!cancelled) setPdfDoc(doc)
        else void doc.destroy()
      })
      .catch((err) => console.error('缩略图加载PDF失败:', err))
    return () => {
      cancelled = true
      loadingTask.destroy()
    }
  }, [pdfBuffer])

  if (!pdfFile) return null

  if (collapsed) {
    return (
      <div className="w-8 border-r border-gray-200 dark:border-border bg-gray-50 dark:bg-card flex flex-col items-center py-2 shrink-0">
        <button
          onClick={() => setCollapsed(false)}
          className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground"
          title="展开缩略图"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    )
  }

  return (
    <div className="w-[140px] border-r border-gray-200 dark:border-border bg-gray-50 dark:bg-card flex flex-col shrink-0">
      <div className="h-8 px-2 flex items-center justify-between border-b border-gray-200 dark:border-border">
        <span className="text-xs text-gray-500 dark:text-muted-foreground">页面 ({pdfFile.pageCount})</span>
        <button
          onClick={() => setCollapsed(true)}
          className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground"
          title="折叠缩略图"
        >
          <ChevronLeft size={14} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-1 space-y-1">
        {pdfDoc &&
          Array.from({ length: pdfFile.pageCount }, (_, i) => (
            <ThumbnailItem
              key={`${pdfFile.filePath}-${i}`}
              pdfDoc={pdfDoc}
              pageNumber={i + 1}
              active={i === currentPage}
              stampCount={(pageStamps[i] || []).length}
              onSelect={setCurrentPage}
            />
          ))}
      </div>
    </div>
  )
}
