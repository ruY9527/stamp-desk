/**
 * PDF预览组件
 * 使用 pdf.js 渲染PDF页面，支持缩放和印章拖拽放置
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import { useStampStore } from '../stores/useStampStore'
import { StampOverlay } from './StampOverlay'
import { TextStampModal } from './TextStampModal'
import { PdfPasswordModal } from './PdfPasswordModal'
import { toImageDataUrl } from '../utils/file'
import { clamp } from '../utils/coordinate'
import { resolveCrossPageIndices } from '../../../core/pdfMath'
import { isStampPinProtected } from '../../../core/stampPin'
import { watermarkPreviewStyle } from '../utils/watermarkDraw'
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

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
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

  // 组件卸载时确保清理残留的 window 级框选监听
  useEffect(() => {
    return () => {
      marqueeCleanupRef.current?.()
      marqueeCleanupRef.current = null
    }
  }, [])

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

  // 【FEAT-13】水印预览样式（CSS 平铺），随 zoom 缩放且不变形
  const watermarkStyle = useMemo(
    () => (watermark.enabled ? watermarkPreviewStyle(watermark, zoom) : null),
    [watermark, zoom]
  )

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

  /** 【FEAT-25】空白处按下鼠标拖拽框选多枚印章（仅未选中待盖章印章库项时启用） */
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (selectedStampId || e.button !== 0 || !canvasRef.current || canvasSize.width <= 0) return
    if (e.target !== canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const startX = e.clientX - rect.left
    const startY = e.clientY - rect.top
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
      className="flex-1 overflow-auto bg-gray-100 dark:bg-secondary/40 p-4"
      ref={containerRef}
      onWheel={handleWheel}
    >
      <div className="flex justify-center">
        <div
          className="relative inline-block shadow-lg stamp-drop-zone"
          onClick={handleCanvasClick}
          onMouseDown={handleCanvasMouseDown}
          style={{ width: canvasSize.width || undefined, height: canvasSize.height || undefined }}
        >
          <canvas ref={canvasRef} className="block bg-white" />

          {/* 【FEAT-13】水印平铺预览层（CSS 背景平铺，导出时由主进程嵌入 PDF） */}
          {watermarkStyle && canvasSize.width > 0 && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ ...watermarkStyle, opacity: watermark.opacity }}
            />
          )}

          {/* 渲染中指示器 */}
          {rendering && (
            <div className="absolute inset-0 flex items-center justify-center bg-white/50">
              <div className="text-sm text-gray-500">渲染中...</div>
            </div>
          )}

          {/* 骑缝章切片预览（BUG-01） */}
          {canvasSize.width > 0 && crossPageStamps.map(renderCrossPagePreview)}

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
    </div>
  )
}
