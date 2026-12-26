/**
 * PDF预览组件
 * 使用 pdf.js 渲染PDF页面，支持缩放和印章拖拽放置
 */

import { lazy, Suspense, useEffect, useRef, useState, useCallback, useMemo } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { Ruler, Search, X, ChevronUp, ChevronDown, Stamp } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { StampOverlay } from './StampOverlay'
import { searchKeywordAnchors } from '../utils/pdfTextSearch'
import { toast } from './Toast'

const TextStampModal = lazy(() =>
  import('./TextStampModal').then((m) => ({ default: m.TextStampModal }))
)
const PdfPasswordModal = lazy(() =>
  import('./PdfPasswordModal').then((m) => ({ default: m.PdfPasswordModal }))
)
import { toImageDataUrl } from '../utils/file'
import { clamp } from '../utils/coordinate'
import { resolveCrossPageIndices, ptToMm } from '../../../core/pdfMath'
import { isStampPinProtected } from '../../../core/stampPin'
import { watermarkPreviewStyle, renderWatermarkTile } from '../utils/watermarkDraw'
import type { SnapLine } from '../utils/alignment'
import type { CrossPageStampConfig, StampConfig } from '@shared/index'

// 设置pdf.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

export function PdfPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const pdfBuffer = useStampStore((s) => s.pdfBuffer)
  const currentPage = useStampStore((s) => s.currentPage)
  const zoom = useStampStore((s) => s.zoom)
  const selectedStampId = useStampStore((s) => s.selectedStampId)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const placeStamp = useStampStore((s) => s.placeStamp)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const crossPageStamps = useStampStore((s) => s.crossPageStamps)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const setCurrentPageSizePt = useStampStore((s) => s.setCurrentPageSizePt)
  const selectPlacedStamp = useStampStore((s) => s.selectPlacedStamp)
  const setSelectedPlacedStamps = useStampStore((s) => s.setSelectedPlacedStamps)
  // 【FEAT-13】水印预览 / 【FEAT-11】视口尺寸与 Ctrl+滚轮缩放
  const watermark = useStampStore((s) => s.watermark)
  const setPreviewViewport = useStampStore((s) => s.setPreviewViewport)
  const setZoom = useStampStore((s) => s.setZoom)
  const pdfPassword = useStampStore((s) => s.pdfPassword)
  const setPdfPassword = useStampStore((s) => s.setPdfPassword)
  const unlockedStampIds = useStampStore((s) => s.unlockedStampIds)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const setCurrentPage = useStampStore((s) => s.setCurrentPage)
  const redactions = useStampStore((s) => s.redactions)
  const redactionMode = useStampStore((s) => s.redactionMode)
  const addRedaction = useStampStore((s) => s.addRedaction)
  const updateRedaction = useStampStore((s) => s.updateRedaction)
  const removeRedaction = useStampStore((s) => s.removeRedaction)

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  // 【FEAT-53】标尺与 10mm 参考网格开关
  const [showRulerGrid, setShowRulerGrid] = useState(false)
  // 【FEAT-60】拖拽绘制涂黑脱敏框临时矩形
  const [redactionDraft, setRedactionDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  // 【FEAT-62】文档内全文搜索（Ctrl/Cmd + F）与命中高亮
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchHits, setSearchHits] = useState<
    Array<{ pageIndex: number; relativeX: number; relativeY: number; text: string }>
  >([])
  const [activeHitIdx, setActiveHitIdx] = useState(0)
  const [searching, setSearching] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  // 【FEAT-52】图片水印平铺 CSS 背景缓存
  const [imageTileBg, setImageTileBg] = useState<{ backgroundImage: string; backgroundSize: string } | null>(null)
  // BUG-12：canvasSize 保存 CSS 逻辑尺寸（覆盖层坐标基准），渲染像素按 DPR 放大
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const [rendering, setRendering] = useState(false)
  const [snapLines, setSnapLines] = useState<SnapLine[]>([])
  // 【FEAT-25】空白处拖拽框选多枚印章
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const marqueeMovedRef = useRef(false)
  const marqueeCleanupRef = useRef<(() => void) | null>(null)
  const activeRenderTaskRef = useRef<pdfjsLib.RenderTask | null>(null)
  // 【FEAT-26】双击画布自由文字章时的二次编辑对象
  const [editingTextConfig, setEditingTextConfig] = useState<StampConfig | null>(null)
  // 【FEAT-36】受保护 PDF 密码输入弹窗状态（passwordAttempt 保证重复提交同一错误密码也能重触发）
  const [passwordAttempt, setPasswordAttempt] = useState(0)
  const [passwordPrompt, setPasswordPrompt] = useState<{ open: boolean; incorrect: boolean }>({
    open: false,
    incorrect: false,
  })

  // 组件卸载时确保清理残留的 window 级框选监听；注册 Ctrl/Cmd + F 文档内搜索快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && pdfDoc) {
        e.preventDefault()
        setSearchOpen(true)
        window.setTimeout(() => searchInputRef.current?.focus(), 20)
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      marqueeCleanupRef.current?.()
      marqueeCleanupRef.current = null
    }
  }, [pdfDoc, searchOpen])

  /** 【FEAT-62】执行全篇文本搜索 */
  const runDocSearch = async (query: string) => {
    const q = query.trim()
    if (!q || !pdfDoc) {
      setSearchHits([])
      setActiveHitIdx(0)
      return
    }
    setSearching(true)
    try {
      const hits = await searchKeywordAnchors(pdfDoc, [
        {
          id: 'doc-search',
          keyword: q,
          stampConfigId: '',
          matchMode: 'all',
          offsetXMm: 0,
          offsetYMm: 0,
          widthMm: 40,
          rotation: 0,
        },
      ])
      const mapped = hits.map((h) => ({
        pageIndex: h.pageIndex,
        relativeX: h.relativeX,
        relativeY: h.relativeY,
        text: q,
      }))
      setSearchHits(mapped)
      setActiveHitIdx(0)
      if (mapped.length > 0) {
        setCurrentPage(mapped[0].pageIndex)
      } else {
        toast.info(`未找到「${q}」`)
      }
    } catch {
      toast.error('全文搜索失败')
    } finally {
      setSearching(false)
    }
  }

  /** 【FEAT-62】在单个或全部搜索命中位置放置当前选中印章 */
  const stampAtHits = (hits: Array<{ pageIndex: number; relativeX: number; relativeY: number }>) => {
    if (!selectedStampId) {
      toast.warning('请先在右侧印章库选中一枚印章')
      return
    }
    const config = stampConfigs.find((c) => c.id === selectedStampId)
    if (!config) return
    if (isStampPinProtected(config) && !unlockedStampIds.includes(config.id)) {
      toast.warning('该印章受 PIN 保护，请先解锁')
      return
    }
    const stampNormWidth = 0.15
    const pixelWidth = stampNormWidth * Math.max(1, canvasSize.width)
    const pixelHeight = (config.defaultHeight / Math.max(1, config.defaultWidth)) * pixelWidth
    const stampNormHeight = Math.min(0.4, pixelHeight / Math.max(1, canvasSize.height))
    for (const h of hits) {
      placeStamp(h.pageIndex, {
        stampConfigId: config.id,
        position: {
          x: clamp(h.relativeX - stampNormWidth / 2, 0, 1 - stampNormWidth),
          y: clamp(h.relativeY - stampNormHeight / 2, 0, 1 - stampNormHeight),
          width: stampNormWidth,
          height: stampNormHeight,
          rotation: 0,
          pageIndex: h.pageIndex,
          opacity: 1,
        },
      })
    }
    toast.success(`已在 ${hits.length} 处命中位置放置「${config.name}」`)
  }

  // 加载PDF文档：切换文档时取消旧任务并清空旧文档引用（BUG-08 竞态），传副本防 Worker detach
  useEffect(() => {
    if (!pdfBuffer) return
    let cancelled = false
    setPdfDoc(null)
    setPasswordPrompt({ open: false, incorrect: false })
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBuffer.slice(0),
      password: pdfPassword || undefined,
    })
    loadingTask.promise
      .then((doc) => {
        if (!cancelled) {
          setPdfDoc(doc)
          setPasswordPrompt({ open: false, incorrect: false })
        } else {
          void doc.destroy()
        }
      })
      .catch((err) => {
        if (cancelled) return
        const e = err as { name?: string; code?: number }
        if (e?.name === 'PasswordException') {
          setPasswordPrompt({ open: true, incorrect: e.code === 2 })
          return
        }
        console.error('加载PDF失败:', err)
      })
    return () => {
      cancelled = true
      loadingTask.destroy()
    }
  }, [pdfBuffer, pdfPassword, passwordAttempt])

  // 渲染当前页面：串行等待旧 RenderTask 取消完成后再重绘，避免 pdf.js 报同一 canvas 并发渲染白屏
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return

    let cancelled = false

    const renderPage = async () => {
      setRendering(true)
      try {
        const prevTask = activeRenderTaskRef.current
        if (prevTask) {
          try {
            prevTask.cancel()
          } catch {
            // 忽略已结束任务取消错误
          }
          await prevTask.promise.catch(() => {})
          if (activeRenderTaskRef.current === prevTask) {
            activeRenderTaskRef.current = null
          }
        }
        if (cancelled || !canvasRef.current) return

        const page = await pdfDoc.getPage(currentPage + 1) // pdf.js 页码从1开始
        if (cancelled || !canvasRef.current) return

        const dpr = window.devicePixelRatio || 1
        // CSS 视口用于布局与坐标换算；渲染视口按 DPR 放大保证高清（BUG-12）
        const cssViewport = page.getViewport({ scale: zoom })
        const renderViewport = page.getViewport({ scale: zoom * dpr })

        const canvas = canvasRef.current
        const context = canvas.getContext('2d')!
        canvas.width = Math.floor(renderViewport.width)
        canvas.height = Math.floor(renderViewport.height)
        canvas.style.width = `${cssViewport.width}px`
        canvas.style.height = `${cssViewport.height}px`

        // 覆盖层统一使用 CSS 逻辑尺寸，避免高分屏下坐标偏移（BUG-12）
        setCanvasSize({ width: cssViewport.width, height: cssViewport.height })

        // 【FEAT-02】同步当前页原始点数尺寸（PDF 1pt=1/72inch），供 mm 物理尺寸换算
        const ptViewport = page.getViewport({ scale: 1 })
        setCurrentPageSizePt({ widthPt: ptViewport.width, heightPt: ptViewport.height })

        const renderTask = page.render({
          canvasContext: context,
          viewport: renderViewport,
        })
        activeRenderTaskRef.current = renderTask
        await renderTask.promise
        if (activeRenderTaskRef.current === renderTask) {
          activeRenderTaskRef.current = null
        }
      } catch (err) {
        // 故意取消渲染属于正常流程，忽略
        const name = (err as { name?: string })?.name
        if (!cancelled && name !== 'RenderingCancelledException') {
          console.error('渲染PDF页面失败:', err)
        }
      } finally {
        if (!cancelled) setRendering(false)
      }
    }

    void renderPage()

    return () => {
      cancelled = true
      try {
        activeRenderTaskRef.current?.cancel()
      } catch {
        // 任务已结束时 cancel 可能抛错，忽略
      }
    }
  }, [pdfDoc, currentPage, zoom])

  // 【FEAT-11】监听容器尺寸变化，供工具栏「适应宽/高」计算缩放比例
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setPreviewViewport({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [setPreviewViewport])

  /** 【FEAT-11】Ctrl/Cmd + 滚轮缩放，阻止浏览器默认缩放 */
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const delta = e.deltaY > 0 ? -0.1 : 0.1
      setZoom(Math.max(0.25, Math.min(3, useStampStore.getState().zoom + delta)))
    },
    [setZoom]
  )

  // 【FEAT-13/52】文字水印平铺预览样式，随 zoom 缩放且不变形
  const watermarkStyle = useMemo(() => {
    if (!watermark.enabled) return null
    if (watermark.layout === 'center' || watermark.mode === 'image') return null
    return watermarkPreviewStyle(watermark, zoom)
  }, [watermark, zoom])

  // 【FEAT-52】居中单张水印（文字/图片）预览源
  const centerWatermarkSrc = useMemo(() => {
    if (!watermark.enabled || watermark.layout !== 'center') return ''
    if (watermark.mode === 'image') {
      return watermark.imageBase64 ? `data:image/png;base64,${watermark.imageBase64}` : ''
    }
    if (!watermark.text.trim()) return ''
    const b64 = renderWatermarkTile(watermark)
    return b64 ? `data:image/png;base64,${b64}` : ''
  }, [watermark])

  // 【FEAT-52】图片水印平铺背景图异步生成
  useEffect(() => {
    if (!watermark.enabled || watermark.mode !== 'image' || watermark.layout === 'center' || !watermark.imageBase64) {
      setImageTileBg(null)
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      const ratio = Math.max(0.06, Math.min(0.6, Number(watermark.imageScale) || 0.18))
      const pageW = Math.max(200, currentPageSizePt.widthPt || 595)
      const tileW = pageW * ratio
      const tileH = tileW * (img.naturalHeight / Math.max(1, img.naturalWidth))
      const rad = ((watermark.angle ?? -30) * Math.PI) / 180
      const rotW = Math.ceil(Math.abs(tileW * Math.cos(rad)) + Math.abs(tileH * Math.sin(rad)))
      const rotH = Math.ceil(Math.abs(tileW * Math.sin(rad)) + Math.abs(tileH * Math.cos(rad)))
      const cellW = Math.max(rotW, watermark.gapX || 200)
      const cellH = Math.max(rotH, watermark.gapY || 160)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(cellW))
      c.height = Math.max(1, Math.round(cellH))
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.translate(c.width / 2, c.height / 2)
      ctx.rotate(rad)
      ctx.drawImage(img, -tileW / 2, -tileH / 2, tileW, tileH)
      setImageTileBg({
        backgroundImage: `url(${c.toDataURL('image/png')})`,
        backgroundSize: `${Math.round(cellW * zoom)}px ${Math.round(cellH * zoom)}px`,
      })
    }
    img.src = `data:image/png;base64,${watermark.imageBase64}`
    return () => {
      cancelled = true
    }
  }, [
    watermark.enabled,
    watermark.mode,
    watermark.layout,
    watermark.imageBase64,
    watermark.imageScale,
    watermark.angle,
    watermark.gapX,
    watermark.gapY,
    currentPageSizePt.widthPt,
    zoom,
  ])

  const pageWidthMm = ptToMm(currentPageSizePt.widthPt || 595)
  const pageHeightMm = ptToMm(currentPageSizePt.heightPt || 842)

  /** 点击PDF页面放置印章：按 canvas 实际像素比例计算尺寸，修正非正方形页面变形（BUG-03） */
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (marqueeMovedRef.current) {
        marqueeMovedRef.current = false
        return
      }
      // 【FEAT-04】点击空白处取消画布印章选中（点印章本体已被 StampOverlay stopPropagation）
      if (!selectedStampId) {
        selectPlacedStamp(null)
        return
      }
      if (!canvasRef.current || canvasSize.width <= 0) return

      const rect = canvasRef.current.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top

      const config = stampConfigs.find((c) => c.id === selectedStampId)
      if (!config) return
      if (isStampPinProtected(config) && !unlockedStampIds.includes(config.id)) return

      // 印章默认占页面 CSS 宽度的 15%
      const stampNormWidth = 0.15
      // BUG-03：归一化高度必须乘以宽高比 (canvasW/canvasH)，
      // 否则 A4 竖版上 1:1 的方章会被拉高，横版则被压扁。
      const pixelWidth = stampNormWidth * canvasSize.width
      const pixelHeight = (config.defaultHeight / config.defaultWidth) * pixelWidth
      const stampNormHeight = pixelHeight / canvasSize.height

      const position = {
        x: clamp(x / rect.width - stampNormWidth / 2, 0, 1 - stampNormWidth),
        y: clamp(y / rect.height - stampNormHeight / 2, 0, 1 - stampNormHeight),
        width: stampNormWidth,
        height: stampNormHeight,
        rotation: 0,
        pageIndex: currentPage,
        opacity: 1,
      }

      placeStamp(currentPage, { stampConfigId: selectedStampId, position })
    },
    [selectedStampId, canvasSize, stampConfigs, unlockedStampIds, currentPage, placeStamp, selectPlacedStamp]
  )

  const currentPageStamps = pageStamps[currentPage] || []

  /** BUG-01：骑缝章切片预览，按导出相同的切片公式在当前页边缘渲染对应分块 */
  const renderCrossPagePreview = (cps: CrossPageStampConfig) => {
    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
    if (!config || canvasSize.width <= 0 || !pdfFile || pdfFile.pageCount < 1) return null

    const imgW = config.defaultWidth || 1
    const imgH = config.defaultHeight || 1
    const pageCount = pdfFile.pageCount

    // 【FEAT-01】页码范围过滤：与主进程共用 resolveCrossPageIndices，
    // 得到实际盖章的页索引（0 基），当前页不在其中则不渲染切片。
    const targetIndices = resolveCrossPageIndices(pageCount, {
      pageRangeMode: cps.pageRangeMode,
      startPage: cps.startPage,
      endPage: cps.endPage,
    })
    if (!targetIndices.includes(currentPage)) return null
    // 切片序号取当前页在目标页序列中的位置，保证与导出均分切片一致
    const sliceIndex = targetIndices.indexOf(currentPage)
    const sliceCount = targetIndices.length

    // 与 pdfService.applyCrossPageStamps 完全一致的切片计算
    const sliceX = Math.floor((sliceIndex * imgW) / sliceCount)
    const nextX = Math.floor(((sliceIndex + 1) * imgW) / sliceCount)
    const sliceW = Math.max(1, nextX - sliceX)

    const stampHeightPx = cps.heightPercent * canvasSize.height
    const totalWidthPx = stampHeightPx * (imgW / imgH)
    const sliceWidthPx = totalWidthPx * (sliceW / imgW)
    const leftPx = cps.side === 'right' ? canvasSize.width - sliceWidthPx : 0
    const topPx = cps.topPercent * canvasSize.height

    return (
      <div
        key={cps.id}
        className="absolute overflow-hidden pointer-events-none border border-blue-300/40"
        style={{ left: leftPx, top: topPx, width: sliceWidthPx, height: stampHeightPx }}
        title={`骑缝章（第 ${currentPage + 1} 页切片）`}
      >
        <img
          src={toImageDataUrl(config.imageBase64, config.mimeType)}
          alt="骑缝章切片"
          className="absolute max-w-none"
          style={{
            width: totalWidthPx,
            height: stampHeightPx,
            left: -((sliceX / imgW) * totalWidthPx),
            top: 0,
            // 【FEAT-01】骑缝章透明度 / 【FEAT-25】正片叠底
            opacity: cps.opacity ?? 1,
            mixBlendMode: cps.blendMode === 'multiply' ? 'multiply' : 'normal',
          }}
          draggable={false}
        />
      </div>
    )
  }

  /** 【FEAT-25/60】空白处拖拽：脱敏模式下绘制涂黑框，否则框选多枚印章 */
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canvasRef.current || canvasSize.width <= 0) return
    if (e.target !== canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const startX = e.clientX - rect.left
    const startY = e.clientY - rect.top

    if (redactionMode) {
      e.preventDefault()
      setRedactionDraft({ x1: startX, y1: startY, x2: startX, y2: startY })
      const onMove = (ev: MouseEvent) => {
        const curX = Math.max(0, Math.min(canvasSize.width, ev.clientX - rect.left))
        const curY = Math.max(0, Math.min(canvasSize.height, ev.clientY - rect.top))
        setRedactionDraft({ x1: startX, y1: startY, x2: curX, y2: curY })
      }
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        if (marqueeCleanupRef.current === cleanup) marqueeCleanupRef.current = null
      }
      const onUp = (ev: MouseEvent) => {
        cleanup()
        const endX = Math.max(0, Math.min(canvasSize.width, ev.clientX - rect.left))
        const endY = Math.max(0, Math.min(canvasSize.height, ev.clientY - rect.top))
        const w = Math.abs(endX - startX)
        const h = Math.abs(endY - startY)
        if (w >= 8 && h >= 6) {
          addRedaction({
            pageIndex: currentPage,
            x: Math.min(startX, endX) / canvasSize.width,
            y: Math.min(startY, endY) / canvasSize.height,
            width: w / canvasSize.width,
            height: h / canvasSize.height,
            color: '#000000',
          })
        }
        setRedactionDraft(null)
      }
      marqueeCleanupRef.current?.()
      marqueeCleanupRef.current = cleanup
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
      return
    }

    if (selectedStampId) return
    marqueeMovedRef.current = false

    const onMove = (ev: MouseEvent) => {
      const curX = Math.max(0, Math.min(canvasSize.width, ev.clientX - rect.left))
      const curY = Math.max(0, Math.min(canvasSize.height, ev.clientY - rect.top))
      if (Math.abs(curX - startX) > 4 || Math.abs(curY - startY) > 4) {
        marqueeMovedRef.current = true
        setMarquee({ x1: startX, y1: startY, x2: curX, y2: curY })
      }
    }

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (marqueeCleanupRef.current === cleanup) {
        marqueeCleanupRef.current = null
      }
    }

    const onUp = (ev: MouseEvent) => {
      cleanup()
      if (marqueeMovedRef.current) {
        const endX = Math.max(0, Math.min(canvasSize.width, ev.clientX - rect.left))
        const endY = Math.max(0, Math.min(canvasSize.height, ev.clientY - rect.top))
        const left = Math.min(startX, endX) / canvasSize.width
        const right = Math.max(startX, endX) / canvasSize.width
        const top = Math.min(startY, endY) / canvasSize.height
        const bottom = Math.max(startY, endY) / canvasSize.height
        const hits = currentPageStamps
          .filter((s) => {
            const sx2 = s.position.x + s.position.width
            const sy2 = s.position.y + s.position.height
            return s.position.x <= right && sx2 >= left && s.position.y <= bottom && sy2 >= top
          })
          .map((s) => s.id)
        setSelectedPlacedStamps(hits)
        // 若在画布外松手不会触发容器 onClick，需异步复位避免吞掉下一次点击
        window.setTimeout(() => {
          marqueeMovedRef.current = false
        }, 0)
      }
      setMarquee(null)
    }

    marqueeCleanupRef.current?.()
    marqueeCleanupRef.current = cleanup
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div
      className="flex-1 overflow-auto bg-gray-100 dark:bg-secondary/40 p-4 relative"
      ref={containerRef}
      onWheel={handleWheel}
    >
      {/* 【FEAT-53/62】浮动快捷工具：文档内搜索 + 毫米标尺网格 */}
      {canvasSize.width > 0 && (
        <div className="fixed bottom-12 right-80 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v)
              window.setTimeout(() => searchInputRef.current?.focus(), 20)
            }}
            className={`px-2 py-1 rounded-md border text-[11px] shadow-sm flex items-center gap-1 transition-colors ${
              searchOpen
                ? 'bg-amber-500 text-white border-amber-500'
                : 'bg-white/90 dark:bg-card/90 text-gray-600 dark:text-muted-foreground border-gray-200 dark:border-border hover:bg-gray-50'
            }`}
            title="全文搜索并一键落章 (Ctrl/Cmd + F)"
          >
            <Search size={12} /> 搜词落章
          </button>
          <button
            type="button"
            onClick={() => setShowRulerGrid((v) => !v)}
            className={`px-2 py-1 rounded-md border text-[11px] shadow-sm flex items-center gap-1 transition-colors ${
              showRulerGrid
                ? 'bg-blue-500 text-white border-blue-500'
                : 'bg-white/90 dark:bg-card/90 text-gray-600 dark:text-muted-foreground border-gray-200 dark:border-border hover:bg-gray-50'
            }`}
            title="切换毫米标尺与 10mm 参考网格"
          >
            <Ruler size={12} /> 标尺网格
          </button>
        </div>
      )}

      {/* 【FEAT-62】文档内全文搜索浮动栏 */}
      {searchOpen && pdfDoc && (
        <div className="sticky top-0 z-30 mb-3 mx-auto max-w-[600px] bg-white dark:bg-card border border-gray-200 dark:border-border rounded-lg shadow-lg px-3 py-2 flex items-center gap-2 text-xs">
          <Search size={14} className="text-gray-400 shrink-0" />
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (searchHits.length > 0 && !searching) {
                  const next = e.shiftKey
                    ? (activeHitIdx - 1 + searchHits.length) % searchHits.length
                    : (activeHitIdx + 1) % searchHits.length
                  setActiveHitIdx(next)
                  setCurrentPage(searchHits[next].pageIndex)
                } else {
                  void runDocSearch(searchQuery)
                }
              }
            }}
            placeholder="输入关键字（如：甲方盖章）按回车搜索…"
            className="flex-1 outline-none bg-transparent text-xs"
          />
          <button
            type="button"
            onClick={() => void runDocSearch(searchQuery)}
            disabled={searching}
            className="px-2 py-1 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {searching ? '搜索中' : '搜索'}
          </button>
          {searchHits.length > 0 && (
            <>
              <span className="text-gray-500 shrink-0">
                {activeHitIdx + 1}/{searchHits.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  const prev = (activeHitIdx - 1 + searchHits.length) % searchHits.length
                  setActiveHitIdx(prev)
                  setCurrentPage(searchHits[prev].pageIndex)
                }}
                className="p-0.5 hover:bg-gray-100 rounded"
                title="上一个"
              >
                <ChevronUp size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = (activeHitIdx + 1) % searchHits.length
                  setActiveHitIdx(next)
                  setCurrentPage(searchHits[next].pageIndex)
                }}
                className="p-0.5 hover:bg-gray-100 rounded"
                title="下一个"
              >
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                onClick={() => stampAtHits([searchHits[activeHitIdx]])}
                className="px-2 py-1 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 flex items-center gap-0.5 shrink-0"
                title="在当前命中处放置选中印章"
              >
                <Stamp size={12} /> 此处落章
              </button>
              <button
                type="button"
                onClick={() => stampAtHits(searchHits)}
                className="px-2 py-1 rounded bg-emerald-500 text-white hover:bg-emerald-600 shrink-0"
                title="在全篇所有命中处一键落章"
              >
                全部落章
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false)
              setSearchHits([])
            }}
            className="p-0.5 text-gray-400 hover:text-gray-700"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="flex justify-center">
        <div
          className="relative inline-block shadow-lg stamp-drop-zone"
          onClick={handleCanvasClick}
          onMouseDown={handleCanvasMouseDown}
          style={{
            width: canvasSize.width || undefined,
            height: canvasSize.height || undefined,
            marginTop: showRulerGrid ? 18 : 0,
            marginLeft: showRulerGrid ? 22 : 0,
          }}
        >
          {/* 【FEAT-53】毫米顶部/左侧标尺 */}
          {showRulerGrid && canvasSize.width > 0 && (
            <>
              <div
                className="absolute -top-[18px] left-0 right-0 h-[18px] bg-gray-50/95 dark:bg-card/95 border-b border-gray-300 dark:border-border pointer-events-none select-none overflow-hidden"
              >
                {Array.from({ length: Math.floor(pageWidthMm / 10) + 1 }, (_, i) => i * 10).map((mm) => (
                  <div
                    key={`rx-${mm}`}
                    className="absolute top-0 bottom-0 border-l border-gray-400/70 text-[9px] text-gray-500 pl-0.5 leading-none pt-0.5"
                    style={{ left: `${(mm / pageWidthMm) * 100}%` }}
                  >
                    {mm % 20 === 0 ? mm : ''}
                  </div>
                ))}
              </div>
              <div
                className="absolute top-0 bottom-0 -left-[22px] w-[22px] bg-gray-50/95 dark:bg-card/95 border-r border-gray-300 dark:border-border pointer-events-none select-none overflow-hidden"
              >
                {Array.from({ length: Math.floor(pageHeightMm / 10) + 1 }, (_, i) => i * 10).map((mm) => (
                  <div
                    key={`ry-${mm}`}
                    className="absolute left-0 right-0 border-t border-gray-400/70 text-[8px] text-gray-500 pl-0.5 leading-none"
                    style={{ top: `${(mm / pageHeightMm) * 100}%` }}
                  >
                    {mm % 20 === 0 ? mm : ''}
                  </div>
                ))}
              </div>
            </>
          )}

          <canvas ref={canvasRef} className="block bg-white" />

          {/* 【FEAT-53】10mm 参考网格覆盖层 */}
          {showRulerGrid && canvasSize.width > 0 && (
            <div
              className="absolute inset-0 pointer-events-none z-10"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(59,130,246,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(59,130,246,0.14) 1px, transparent 1px)',
                backgroundSize: `${(10 / pageWidthMm) * canvasSize.width}px ${(10 / pageHeightMm) * canvasSize.height}px`,
              }}
            />
          )}

          {/* 【FEAT-13/52】水印预览层（支持文字/图片 × 平铺/居中单张） */}
          {(watermarkStyle || imageTileBg) && canvasSize.width > 0 && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ ...(watermarkStyle || imageTileBg), opacity: watermark.opacity }}
            />
          )}
          {centerWatermarkSrc && canvasSize.width > 0 && (
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden">
              <img
                src={centerWatermarkSrc}
                alt="居中水印预览"
                style={{
                  width: `${Math.round(
                    Math.max(0.08, Math.min(0.9, Number(watermark.imageScale) || 0.36)) * 100
                  )}%`,
                  maxHeight: '85%',
                  objectFit: 'contain',
                  opacity: watermark.opacity,
                  transform: watermark.mode === 'image' ? `rotate(${watermark.angle ?? -30}deg)` : undefined,
                }}
              />
            </div>
          )}

          {/* 渲染中指示器 */}
          {rendering && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/50">
              <div className="text-sm text-gray-500">渲染中...</div>
            </div>
          )}

          {/* 骑缝章切片预览（BUG-01） */}
          {canvasSize.width > 0 && crossPageStamps.map(renderCrossPagePreview)}

          {/* 【FEAT-60】敏感信息涂黑脱敏框图层（位于印章之下） */}
          {canvasSize.width > 0 &&
            redactions
              .filter((r) => r.pageIndex === currentPage)
              .map((box) => (
                <div
                  key={box.id}
                  onClick={(e) => {
                    e.stopPropagation()
                    updateRedaction(box.id, {
                      color: box.color === '#000000' ? '#ffffff' : '#000000',
                    })
                  }}
                  title="点击切换黑/白遮罩，悬停右上角删除"
                  className="absolute group z-15 border border-amber-400/70 cursor-pointer"
                  style={{
                    left: box.x * canvasSize.width,
                    top: box.y * canvasSize.height,
                    width: box.width * canvasSize.width,
                    height: box.height * canvasSize.height,
                    backgroundColor: box.color,
                  }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeRedaction(box.id)
                    }}
                    className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center opacity-0 group-hover:opacity-100 shadow"
                    title="删除脱敏框"
                  >
                    ×
                  </button>
                </div>
              ))}

          {/* 【FEAT-60】正在拖拽绘制的脱敏遮罩预览 */}
          {redactionDraft && (
            <div
              className="absolute bg-black/75 border border-amber-400 pointer-events-none z-40"
              style={{
                left: Math.min(redactionDraft.x1, redactionDraft.x2),
                top: Math.min(redactionDraft.y1, redactionDraft.y2),
                width: Math.abs(redactionDraft.x2 - redactionDraft.x1),
                height: Math.abs(redactionDraft.y2 - redactionDraft.y1),
              }}
            />
          )}

          {/* 【FEAT-62】文档内搜索命中高亮标记 */}
          {canvasSize.width > 0 &&
            searchHits
              .map((h, idx) => ({ ...h, idx }))
              .filter((h) => h.pageIndex === currentPage)
              .map((h) => (
                <div
                  key={`hit-${h.idx}`}
                  className={`absolute pointer-events-none z-25 rounded border-2 ${
                    h.idx === activeHitIdx
                      ? 'border-amber-500 bg-amber-400/35 ring-2 ring-amber-300'
                      : 'border-amber-400/70 bg-amber-300/20'
                  }`}
                  style={{
                    left: Math.max(0, h.relativeX * canvasSize.width - 28),
                    top: Math.max(0, h.relativeY * canvasSize.height - 10),
                    width: 56,
                    height: 20,
                  }}
                />
              ))}

          {/* 印章覆盖层 */}
          {canvasSize.width > 0 &&
            currentPageStamps.map((stamp) => {
              const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
              if (!config) return null
              return (
                <StampOverlay
                  key={stamp.id}
                  stamp={stamp}
                  stampConfig={config}
                  canvasWidth={canvasSize.width}
                  canvasHeight={canvasSize.height}
                  pageIndex={currentPage}
                  onSnapLinesChange={setSnapLines}
                  onEditTextStamp={(cfg) => setEditingTextConfig(cfg)}
                />
              )
            })}

          {/* 【FEAT-25】框选矩形 */}
          {marquee && (
            <div
              className="absolute border border-blue-500 bg-blue-500/15 pointer-events-none z-40"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
            />
          )}

          {/* 【FEAT-04】对齐吸附参考线（蓝色虚线） */}
          {snapLines.map((line, idx) =>
            line.axis === 'v' ? (
              <div
                key={`v-${idx}`}
                className="absolute top-0 bottom-0 border-l border-dashed border-blue-500 pointer-events-none z-30"
                style={{ left: line.position }}
              />
            ) : (
              <div
                key={`h-${idx}`}
                className="absolute left-0 right-0 border-t border-dashed border-blue-500 pointer-events-none z-30"
                style={{ top: line.position }}
              />
            )
          )}

          {/* 印章放置预览光标提示 */}
          {selectedStampId && (
            <div className="absolute top-2 left-2 bg-blue-500/80 text-white text-xs px-2 py-1 rounded">
              点击放置印章
            </div>
          )}
        </div>
      </div>

      <Suspense fallback={null}>
        {/* 【FEAT-26】双击自由文字章原地二次编辑弹窗 */}
        {editingTextConfig && (
          <TextStampModal
            editingConfig={editingTextConfig}
            onClose={() => setEditingTextConfig(null)}
          />
        )}

        {/* 【FEAT-36】受保护 PDF 密码解密弹窗 */}
        {passwordPrompt.open && (
          <PdfPasswordModal
            fileName={pdfFile?.fileName}
            incorrect={passwordPrompt.incorrect}
            onSubmit={(pwd) => {
              setPdfPassword(pwd)
              setPasswordAttempt((n) => n + 1)
            }}
            onCancel={() => {
              setPasswordPrompt({ open: false, incorrect: false })
              setPdfPassword(null)
            }}
          />
        )}
      </Suspense>
    </div>
  )
}
