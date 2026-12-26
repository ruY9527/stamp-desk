/**
 * 缩略图侧边栏（FEAT-11 / FEAT-20）
 * - 使用 IntersectionObserver 懒加载渲染缩略图，避免百页 PDF 一次性渲染卡顿
 * - 每页显示页码与印章数量红点角标
 * - 点击跳转页面、当前页高亮边框
 * - 支持一键折叠/展开
 * - 【FEAT-20】悬停操作条：上移 / 下移 / 顺时针旋转 90° / 删除（印章自动随页迁移）
 */
import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { ChevronLeft, ChevronRight, ArrowUp, ArrowDown, RotateCw, Trash2, Scissors, CheckSquare } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { runPageOps } from '../utils/pageOps'
import { generateId } from '../utils/file'
import { buildSplitChunks } from '../../../core/pdfSplit'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import type { PdfPageOp } from '@shared/index'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

/** 单个缩略图卡片：进入视口才开始渲染 PDF 页 */
function ThumbnailItem({
  pdfDoc,
  pageNumber,
  isLast,
  active,
  stampCount,
  canDelete,
  busy,
  onSelect,
  onMove,
  onRotate,
  onDelete,
}: {
  pdfDoc: pdfjsLib.PDFDocumentProxy
  pageNumber: number
  isLast: boolean
  active: boolean
  stampCount: number
  /** 【FEAT-20】是否允许删除（仅剩 1 页时禁用） */
  canDelete: boolean
  /** 【FEAT-20】页面操作进行中，禁用操作条 */
  busy: boolean
  onSelect: (page: number) => void
  onMove: (direction: -1 | 1) => void
  onRotate: () => void
  onDelete: () => void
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
      className={`relative cursor-pointer border-2 rounded p-1 transition-colors group ${
        active
          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
          : 'border-transparent hover:border-gray-300 dark:hover:border-border'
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

      {/* 【FEAT-20】悬停操作条：上移 / 下移 / 旋转 90° / 删除 */}
      <div
        className="absolute inset-x-0.5 bottom-5 flex items-center justify-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={() => onMove(-1)}
          disabled={busy || pageNumber <= 1}
          title="上移一页"
          className="w-5 h-5 bg-white/95 dark:bg-card text-gray-600 dark:text-muted-foreground rounded shadow flex items-center justify-center disabled:opacity-30 hover:text-blue-600"
        >
          <ArrowUp size={11} />
        </button>
        <button
          onClick={() => onMove(1)}
          disabled={busy || isLast}
          title="下移一页"
          className="w-5 h-5 bg-white/95 dark:bg-card text-gray-600 dark:text-muted-foreground rounded shadow flex items-center justify-center disabled:opacity-30 hover:text-blue-600"
        >
          <ArrowDown size={11} />
        </button>
        <button
          onClick={onRotate}
          disabled={busy}
          title="顺时针旋转 90°"
          className="w-5 h-5 bg-white/95 dark:bg-card text-gray-600 dark:text-muted-foreground rounded shadow flex items-center justify-center disabled:opacity-30 hover:text-blue-600"
        >
          <RotateCw size={11} />
        </button>
        <button
          onClick={onDelete}
          disabled={busy || !canDelete}
          title={canDelete ? '删除此页' : '文档仅剩 1 页，无法删除'}
          className="w-5 h-5 bg-white/95 dark:bg-card text-red-500 rounded shadow flex items-center justify-center disabled:opacity-30 hover:bg-red-500 hover:text-white"
        >
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  )
}

export function PageThumbnails() {
  const pdfBuffer = useStampStore((s) => s.pdfBuffer)
  const currentPage = useStampStore((s) => s.currentPage)
  const setCurrentPage = useStampStore((s) => s.setCurrentPage)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const pdfModified = useStampStore((s) => s.pdfModified)
  const pdfPassword = useStampStore((s) => s.pdfPassword)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  // 【FEAT-20】页面操作进行中标记（避免连点导致并发重建）
  const [busy, setBusy] = useState(false)
  // 【FEAT-30】缩略图多选提取 / 拆分模式
  const [selectMode, setSelectMode] = useState(false)
  const [selectedPages, setSelectedPages] = useState<number[]>([])

  // 切换文档时重置多选状态，防止跨文档残留越界页码
  useEffect(() => {
    setSelectMode(false)
    setSelectedPages([])
  }, [pdfFile?.filePath])

  // 页数缩减时自动过滤越界索引
  useEffect(() => {
    const count = pdfFile?.pageCount ?? 0
    setSelectedPages((prev) => {
      const next = prev.filter((p) => p >= 0 && p < count)
      return next.length === prev.length ? prev : next
    })
  }, [pdfFile?.pageCount])

  const toggleSelectPage = (idx: number) => {
    setSelectedPages((prev) =>
      prev.includes(idx) ? prev.filter((p) => p !== idx) : [...prev, idx].sort((a, b) => a - b)
    )
  }

  /** 【FEAT-30】提取选中页并在当前工作区打开盖章，或另存为新 PDF */
  const handleExtractSelected = async (openInWorkspace: boolean) => {
    if (!pdfBuffer || !pdfFile || selectedPages.length === 0) return
    setBusy(true)
    try {
      const res = await window.electronAPI.extractPdfPages(
        new Uint8Array(pdfBuffer.slice(0)),
        selectedPages
      )
      if (openInWorkspace) {
        const copy = new Uint8Array(res.bytes).buffer
        const extractedName = `${pdfFile.fileName.replace(/\.pdf$/i, '')}_提取${res.pageCount}页.pdf`
        useStampStore.getState().openDocumentTab(
          {
            filePath: `virtual:extract:${generateId()}/${extractedName}`,
            fileName: extractedName,
            pageCount: res.pageCount,
            fileSize: res.bytes.byteLength,
          },
          copy,
          { pdfModified: true }
        )
        setSelectMode(false)
        setSelectedPages([])
        toast.success(`已提取 ${res.pageCount} 页到新标签页，可直接盖章`)
      } else {
        const defaultName = `${pdfFile.fileName.replace(/\.pdf$/i, '')}_提取${res.pageCount}页.pdf`
        const saved = await window.electronAPI.saveFile(res.bytes, defaultName)
        if (saved) toast.success('已另存提取的 PDF：' + saved.split(/[/\\]/).pop())
      }
    } catch (err) {
      toast.error('提取页面失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setBusy(false)
    }
  }

  /** 【FEAT-30】按每页单独拆分到目标文件夹 */
  const handleSplitAllSingle = async () => {
    if (!pdfBuffer || !pdfFile || pdfFile.pageCount < 2) return
    const dir = await window.electronAPI.selectDirectory()
    if (!dir) return
    setBusy(true)
    try {
      const chunks = buildSplitChunks('everyN', { everyN: 1 }, pdfFile.pageCount)
      const outs = await window.electronAPI.splitPdfToDir(
        new Uint8Array(pdfBuffer.slice(0)),
        chunks,
        dir,
        pdfFile.fileName
      )
      toast.success(`已拆分为 ${outs.length} 个独立 PDF 文件`)
      if (outs[0]) void window.electronAPI.showItemInFolder(outs[0])
    } catch (err) {
      toast.error('拆分失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!pdfBuffer) return
    let cancelled = false
    setPdfDoc(null)
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBuffer.slice(0),
      password: pdfPassword || undefined,
    })
    loadingTask.promise
      .then((doc) => {
        if (!cancelled) setPdfDoc(doc)
        else void doc.destroy()
      })
      .catch((err) => {
        const e = err as { name?: string }
        if (e?.name !== 'PasswordException') {
          console.error('缩略图加载PDF失败:', err)
        }
      })
    return () => {
      cancelled = true
      loadingTask.destroy()
    }
  }, [pdfBuffer, pdfPassword])

  /** 【FEAT-20】统一执行页面操作：主进程重建 → store 迁移印章 */
  const execOps = async (ops: PdfPageOp[]): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      await runPageOps(ops)
    } catch (err) {
      toast.error('页面操作失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setBusy(false)
    }
  }

  /** 上移 / 下移一页 */
  const handleMove = (pageIndex: number, direction: -1 | 1): void => {
    if (!pdfFile) return
    const target = pageIndex + direction
    if (target < 0 || target >= pdfFile.pageCount) return
    void execOps([{ type: 'move', from: pageIndex, to: target }])
  }

  /** 顺时针旋转 90° */
  const handleRotate = (pageIndex: number): void => {
    void execOps([{ type: 'rotate', pageIndex, delta: 90 }])
  }

  /** 删除此页（有印章时二次确认；仅剩 1 页时禁用） */
  const handleDelete = async (pageIndex: number): Promise<void> => {
    if (!pdfFile || pdfFile.pageCount <= 1) return
    const count = (useStampStore.getState().pageStamps[pageIndex] || []).length
    if (count > 0) {
      const ok = await confirmDialog({
        title: '删除页面',
        message: `第 ${pageIndex + 1} 页上有 ${count} 枚印章，删除该页会一并移除这些印章。是否继续？`,
        confirmText: '删除',
        danger: true,
      })
      if (!ok) return
    }
    void execOps([{ type: 'delete', pageIndex }])
  }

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
        <span className="text-xs text-gray-500 dark:text-muted-foreground">
          页面 ({pdfFile.pageCount})
          {/* 【FEAT-20】内存态已修改标记 */}
          {pdfModified && <span className="ml-1 text-amber-600 dark:text-amber-400">· 已修改</span>}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => {
              setSelectMode((v) => !v)
              setSelectedPages([])
            }}
            className={`p-1 rounded ${
              selectMode
                ? 'bg-blue-100 text-blue-600 dark:bg-blue-950/50'
                : 'text-gray-500 hover:text-gray-800 dark:text-muted-foreground'
            }`}
            title="多选页面以提取或拆分"
          >
            <CheckSquare size={13} />
          </button>
          <button
            onClick={() => void handleSplitAllSingle()}
            disabled={busy || pdfFile.pageCount < 2}
            className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground disabled:opacity-30"
            title="逐页拆分整个 PDF 到文件夹"
          >
            <Scissors size={13} />
          </button>
          <button
            onClick={() => setCollapsed(true)}
            className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground"
            title="折叠缩略图"
          >
            <ChevronLeft size={14} />
          </button>
        </div>
      </div>
      {selectMode && (
        <div className="px-1.5 py-1.5 border-b border-gray-200 dark:border-border bg-blue-50/60 dark:bg-blue-950/20 space-y-1 text-[11px]">
          <div className="text-blue-700 dark:text-blue-300 font-medium">
            已选 {selectedPages.length} 页
          </div>
          <div className="flex gap-1">
            <button
              disabled={busy || selectedPages.length === 0}
              onClick={() => void handleExtractSelected(true)}
              className="flex-1 py-0.5 rounded bg-blue-600 text-white disabled:opacity-40"
              title="提取选中页并在当前画布盖章"
            >
              提取盖章
            </button>
            <button
              disabled={busy || selectedPages.length === 0}
              onClick={() => void handleExtractSelected(false)}
              className="flex-1 py-0.5 rounded border border-blue-300 text-blue-700 dark:text-blue-300 disabled:opacity-40"
              title="另存为独立 PDF"
            >
              另存
            </button>
          </div>
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-1 space-y-1">
        {pdfDoc &&
          Array.from({ length: pdfFile.pageCount }, (_, i) => (
            <div key={`${pdfFile.filePath}-${i}`} className="relative">
              {selectMode && (
                <input
                  type="checkbox"
                  checked={selectedPages.includes(i)}
                  onChange={() => toggleSelectPage(i)}
                  className="absolute top-2 left-2 z-20 w-3.5 h-3.5 cursor-pointer"
                />
              )}
              <ThumbnailItem
                pdfDoc={pdfDoc}
                pageNumber={i + 1}
                isLast={i === pdfFile.pageCount - 1}
                active={selectMode ? selectedPages.includes(i) : i === currentPage}
                stampCount={(pageStamps[i] || []).length}
                canDelete={pdfFile.pageCount > 1}
                busy={busy}
                onSelect={(p) => (selectMode ? toggleSelectPage(p) : setCurrentPage(p))}
                onMove={(dir) => handleMove(i, dir)}
                onRotate={() => handleRotate(i)}
                onDelete={() => void handleDelete(i)}
              />
            </div>
          ))}
      </div>
    </div>
  )
}
