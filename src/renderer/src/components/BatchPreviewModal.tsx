/**
 * 【FEAT-28】批量任务抽样可视化预检弹窗
 *
 * 在批量执行前，点击任意待处理 PDF 的「预检」按钮，真实加载该 PDF，
 * 按绑定模板展开相对页码、执行关键字定位（含未命中告警）、实时渲染动态日期/编号/二维码章、
 * 叠加骑缝章切片与水印，直观确认落章位置无误后再启动批量处理。
 */
import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { ChevronLeft, ChevronRight, AlertTriangle, CheckCircle2, X, Loader2 } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { resolveTemplateForExport, resolveStampsForExport } from './Toolbar'
import { searchKeywordAnchors } from '../utils/pdfTextSearch'
import { resolveStampImage } from '../utils/dynamicStampDraw'
import { resolveCrossPageIndices, mmSizeToNormalized } from '../../../core/pdfMath'
import { watermarkPreviewStyle } from '../utils/watermarkDraw'
import { toImageDataUrl } from '../utils/file'
import type { BatchTask, StampItem, CrossPageStampInput, WatermarkConfig } from '@shared/index'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

interface BatchPreviewModalProps {
  task: BatchTask
  indexOffset: number
  /** 【FEAT-70】可选 CSV 合并变量 */
  customVars?: Record<string, string>
  onClose: () => void
}

export function BatchPreviewModal({ task, indexOffset, customVars, onClose }: BatchPreviewModalProps) {
  const templates = useStampStore((s) => s.templates)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pageCount, setPageCount] = useState(1)
  const [currentPage, setCurrentPage] = useState(0)
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const [renderScale, setRenderScale] = useState(0.85)

  const [resolvedStamps, setResolvedStamps] = useState<StampItem[]>([])
  const [resolvedCross, setResolvedCross] = useState<CrossPageStampInput[]>([])
  const [resolvedWatermark, setResolvedWatermark] = useState<WatermarkConfig | undefined>(undefined)
  const [missedKeywords, setMissedKeywords] = useState<string[]>([])

  const template = templates.find((t) => t.id === task.templateId)

  useEffect(() => {
    let cancelled = false
    let docRef: pdfjsLib.PDFDocumentProxy | null = null

    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const { buffer, pageCount: pc } = await window.electronAPI.readPdf(task.pdfFile.filePath)
        if (cancelled) return
        const doc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise
        if (cancelled) {
          await doc.destroy()
          return
        }
        docRef = doc
        setPdfDoc(doc)
        setPageCount(pc)

        let sha256: string | undefined
        if (stampConfigs.some((c) => c.dynamicSpec?.kind === 'qr')) {
          try {
            sha256 = await window.electronAPI.hashPdfBytes({ filePath: task.pdfFile.filePath })
          } catch {
            sha256 = undefined
          }
        }
        const ctx = {
          fileName: task.pdfFile.fileName,
          pageCount: pc,
          sha256,
          indexOffset,
          date: new Date(),
          customVars,
        }

        let stamps: StampItem[] = []
        let cross: CrossPageStampInput[] = []
        let wm: WatermarkConfig | undefined
        const missed: string[] = []

        if (template) {
          const base = resolveTemplateForExport(template, pc, indexOffset, new Date(), ctx)
          stamps = [...base.stamps]
          cross = [...base.crossPageStamps]
          wm = base.watermark

          // 关键字规则真实定位
          const kwRules = template.keywordRules || []
          if (kwRules.length > 0) {
            const allHits = await searchKeywordAnchors(doc, kwRules)
            for (const rule of kwRules) {
              const cfg = stampConfigs.find((c) => c.id === rule.stampConfigId)
              if (!cfg) continue
              const hits = allHits.filter((h) => h.ruleId === rule.id)
              if (hits.length === 0) {
                missed.push(rule.keyword)
                continue
              }
              const img = resolveStampImage(cfg, indexOffset, new Date(), ctx).imageBase64
              for (const hit of hits) {
                const page = await doc.getPage(hit.pageIndex + 1)
                const vp = page.getViewport({ scale: 1 })
                const aspect = (cfg.defaultHeight || 1) / Math.max(1, cfg.defaultWidth || 1)
                const normSize = mmSizeToNormalized(rule.widthMm, rule.widthMm * aspect, vp.width, vp.height)
                const off = mmSizeToNormalized(Math.abs(rule.offsetXMm), Math.abs(rule.offsetYMm), vp.width, vp.height)
                const dx = (rule.offsetXMm < 0 ? -1 : 1) * off.width
                const dy = (rule.offsetYMm < 0 ? -1 : 1) * off.height
                stamps.push({
                  imageBase64: img,
                  position: {
                    x: Math.max(0, Math.min(1 - normSize.width, hit.relativeX - normSize.width / 2 + dx)),
                    y: Math.max(0, Math.min(1 - normSize.height, hit.relativeY - normSize.height / 2 + dy)),
                    width: normSize.width,
                    height: normSize.height,
                    rotation: rule.rotation || 0,
                    pageIndex: hit.pageIndex,
                    opacity: rule.opacity ?? 1,
                  },
                })
              }
            }
          }
        } else {
          const cur = resolveStampsForExport(indexOffset, new Date(), ctx)
          stamps = cur.stamps
          cross = cur.crossPageStamps
          const curWm = useStampStore.getState().watermark
          if (curWm.enabled && curWm.text.trim()) wm = curWm
        }

        if (!cancelled) {
          setResolvedStamps(stamps)
          setResolvedCross(cross)
          setResolvedWatermark(wm)
          setMissedKeywords(missed)
          // 默认跳到第一个有印章的页面方便立即核对
          const firstStampedPage = stamps[0]?.position.pageIndex ?? 0
          setCurrentPage(Math.max(0, Math.min(pc - 1, firstStampedPage)))
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载预检失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      if (docRef) void docRef.destroy()
    }
  }, [task.pdfFile.filePath, task.templateId, indexOffset])

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return
    let cancelled = false
    const render = async () => {
      try {
        const prev = activeRenderTaskRef.current
        if (prev) {
          try {
            prev.cancel()
          } catch {
            // ignore
          }
          await prev.promise.catch(() => {})
          if (activeRenderTaskRef.current === prev) activeRenderTaskRef.current = null
        }
        if (cancelled || !canvasRef.current) return

        const page = await pdfDoc.getPage(currentPage + 1)
        if (cancelled || !canvasRef.current) return
        const pt = page.getViewport({ scale: 1 })
        const scale = Math.min(540 / pt.width, 620 / pt.height)
        const dpr = window.devicePixelRatio || 1
        const cssVp = page.getViewport({ scale })
        const renderVp = page.getViewport({ scale: scale * dpr })
        const canvas = canvasRef.current
        canvas.width = Math.floor(renderVp.width)
        canvas.height = Math.floor(renderVp.height)
        canvas.style.width = `${cssVp.width}px`
        canvas.style.height = `${cssVp.height}px`
        setCanvasSize({ width: cssVp.width, height: cssVp.height })
        setRenderScale(scale)
        const renderTask = page.render({ canvasContext: canvas.getContext('2d')!, viewport: renderVp })
        activeRenderTaskRef.current = renderTask
        await renderTask.promise
        if (activeRenderTaskRef.current === renderTask) activeRenderTaskRef.current = null
      } catch (err) {
        const name = (err as { name?: string })?.name
        if (!cancelled && name !== 'RenderingCancelledException') {
          console.error('批量预检渲染失败:', err)
        }
      }
    }
    void render()
    return () => {
      cancelled = true
      try {
        activeRenderTaskRef.current?.cancel()
      } catch {
        // ignore
      }
    }
  }, [pdfDoc, currentPage])

  const pageStamps = resolvedStamps.filter((s) => s.position.pageIndex === currentPage)
  const wmStyle = resolvedWatermark?.enabled ? watermarkPreviewStyle(resolvedWatermark, renderScale) : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl w-[720px] max-w-[95vw] max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-gray-200 dark:border-border shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium text-sm truncate">批量抽样预检：{task.pdfFile.fileName}</span>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-600 shrink-0">
              {template ? `模板: ${template.name}` : '当前画布印章'}
            </span>
          </div>
          <button onClick={onClose} className="p-1 text-gray-500 hover:text-gray-800">
            <X size={18} />
          </button>
        </div>

        {/* 预检摘要条 */}
        <div className="px-4 py-2 bg-gray-50 dark:bg-secondary/40 border-b border-gray-200 dark:border-border flex flex-wrap items-center gap-3 text-xs">
          <span className="flex items-center gap-1 text-emerald-600">
            <CheckCircle2 size={14} /> 共落章 {resolvedStamps.length} 枚
            {resolvedCross.length > 0 ? ` · 骑缝章 ${resolvedCross.length} 枚` : ''}
          </span>
          {missedKeywords.length > 0 && (
            <span className="flex items-center gap-1 text-amber-600">
              <AlertTriangle size={14} /> 未命中关键字：{missedKeywords.join('、')}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            <button
              disabled={currentPage <= 0}
              onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
              className="p-1 border rounded disabled:opacity-30"
            >
              <ChevronLeft size={14} />
            </button>
            <span>
              第 {currentPage + 1} / {pageCount} 页
            </span>
            <button
              disabled={currentPage >= pageCount - 1}
              onClick={() => setCurrentPage((p) => Math.min(pageCount - 1, p + 1))}
              className="p-1 border rounded disabled:opacity-30"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-gray-100 dark:bg-secondary/30 min-h-[420px]">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 size={18} className="animate-spin" /> 正在解析页面与定位规则...
            </div>
          ) : error ? (
            <div className="text-sm text-red-500">{error}</div>
          ) : (
            <div
              className="relative shadow-lg bg-white"
              style={{ width: canvasSize.width || undefined, height: canvasSize.height || undefined }}
            >
              <canvas ref={canvasRef} className="block" />
              {wmStyle && resolvedWatermark && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{ ...wmStyle, opacity: resolvedWatermark.opacity }}
                />
              )}
              {canvasSize.width > 0 &&
                pageStamps.map((s, idx) => (
                  <img
                    key={idx}
                    src={toImageDataUrl(s.imageBase64)}
                    alt="预检印章"
                    className="absolute pointer-events-none object-fill"
                    style={{
                      left: s.position.x * canvasSize.width,
                      top: s.position.y * canvasSize.height,
                      width: s.position.width * canvasSize.width,
                      height: s.position.height * canvasSize.height,
                      transform: `rotate(${s.position.rotation}deg)`,
                      opacity: s.position.opacity ?? 1,
                      mixBlendMode: s.position.blendMode === 'multiply' ? 'multiply' : 'normal',
                    }}
                  />
                ))}
              {canvasSize.width > 0 &&
                resolvedCross.map((cps, idx) => {
                  const targets = resolveCrossPageIndices(pageCount, cps)
                  if (!targets.includes(currentPage)) return null
                  const h = cps.heightPercent * canvasSize.height
                  const w = Math.max(8, h / Math.max(1, targets.length))
                  return (
                    <div
                      key={`cps-${idx}`}
                      className="absolute border border-red-400/70 bg-red-500/15 pointer-events-none text-[10px] text-red-600 flex items-center justify-center"
                      style={{
                        left: cps.side === 'right' ? canvasSize.width - w : 0,
                        top: cps.topPercent * canvasSize.height,
                        width: w,
                        height: h,
                      }}
                    >
                      骑缝
                    </div>
                  )
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
