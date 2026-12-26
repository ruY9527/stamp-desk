/**
 * 【FEAT-29】无头渲染 Worker 入口（运行于主进程按需拉起的隐藏 BrowserWindow）
 *
 * 仅加载 pdfjs-dist + Canvas 绘制工具，不加载 React UI，内存开销极低。
 * 承担三类主进程无法直接执行的任务：
 * 1) renderDynamicStamps：按最新日期/序号/SHA-256 实时重绘动态章 PNG；
 * 2) searchKeywords：使用 pdfjs-dist 解析 PDF 文本并定位关键字规则坐标；
 * 3) rasterizePdf：按目标 DPI 与 JPEG 质量栅格化 PDF 供主进程扁平化。
 */
import * as pdfjsLib from 'pdfjs-dist'
import { renderDynamicStamp } from './utils/dynamicStampDraw'
import { searchKeywordAnchors } from './utils/pdfTextSearch'
import { rasterizePdfPages } from './utils/pdfRasterize'
import { mmSizeToNormalized } from '../../core/pdfMath'
import type {
  DynamicStampSpec,
  DynamicRenderContext,
  KeywordAnchorRule,
  StampConfig,
  FlattenPage,
} from '@shared/index'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

type HeadlessJob =
  | {
      id: string
      type: 'renderDynamicStamps'
      items: Array<{ id: string; spec: DynamicStampSpec; pageIndex?: number }>
      ctx: DynamicRenderContext
    }
  | {
      id: string
      type: 'searchKeywords'
      pdfBase64: string
      rules: KeywordAnchorRule[]
      stamps: Array<Pick<StampConfig, 'id' | 'defaultWidth' | 'defaultHeight'>>
    }
  | {
      id: string
      type: 'rasterizePdf'
      pdfBase64: string
      dpi: 150 | 200 | 300
      jpegQuality?: number
    }

interface WorkerBridge {
  onJob: (cb: (job: HeadlessJob) => void) => void
  sendResult: (payload: { id: string; ok: boolean; data?: unknown; error?: string }) => void
  notifyReady: () => void
}

declare global {
  interface Window {
    headlessBridge?: WorkerBridge
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function handleJob(job: HeadlessJob): Promise<unknown> {
  if (job.type === 'renderDynamicStamps') {
    const map: Record<string, { base64: string; width: number; height: number }> = {}
    const ctx: DynamicRenderContext = {
      ...job.ctx,
      date: job.ctx.date ? new Date(job.ctx.date) : new Date(),
    }
    for (const item of job.items) {
      const itemCtx: DynamicRenderContext =
        item.pageIndex !== undefined ? { ...ctx, pageIndex: item.pageIndex } : ctx
      const rendered = renderDynamicStamp(item.spec, itemCtx.indexOffset ?? 0, itemCtx.date, itemCtx)
      map[item.id] = { base64: rendered.base64, width: rendered.width, height: rendered.height }
    }
    return map
  }

  if (job.type === 'searchKeywords') {
    const bytes = base64ToUint8Array(job.pdfBase64)
    const loadingTask = pdfjsLib.getDocument({ data: bytes })
    const pdfDoc = await loadingTask.promise
    try {
      const results: Array<{
        stampConfigId: string
        position: {
          x: number
          y: number
          width: number
          height: number
          rotation: number
          pageIndex: number
          opacity?: number
        }
      }> = []

      const byId = new Map(job.stamps.map((s) => [s.id, s]))
      const pageSizes = new Map<number, { widthPt: number; heightPt: number }>()
      const getPageSize = async (pageIndex: number) => {
        const cached = pageSizes.get(pageIndex)
        if (cached) return cached
        const page = await pdfDoc.getPage(pageIndex + 1)
        const vp = page.getViewport({ scale: 1 })
        const sz = { widthPt: vp.width, heightPt: vp.height }
        pageSizes.set(pageIndex, sz)
        return sz
      }

      const hits = await searchKeywordAnchors(pdfDoc, job.rules)
      const ruleById = new Map(job.rules.map((r) => [r.id, r]))
      for (const hit of hits) {
        const rule = ruleById.get(hit.ruleId)
        if (!rule) continue
        const cfg = byId.get(rule.stampConfigId)
        if (!cfg) continue
        const { widthPt, heightPt } = await getPageSize(hit.pageIndex)
        const aspect = (cfg.defaultHeight || 1) / Math.max(1, cfg.defaultWidth || 1)
        const heightMm = rule.widthMm * aspect
        const normSize = mmSizeToNormalized(rule.widthMm, heightMm, widthPt, heightPt)
        const offsetNorm = mmSizeToNormalized(
          Math.abs(rule.offsetXMm),
          Math.abs(rule.offsetYMm),
          widthPt,
          heightPt
        )
        const dx = (rule.offsetXMm < 0 ? -1 : 1) * offsetNorm.width
        const dy = (rule.offsetYMm < 0 ? -1 : 1) * offsetNorm.height
        const x = Math.max(0, Math.min(1 - normSize.width, hit.relativeX - normSize.width / 2 + dx))
        const y = Math.max(0, Math.min(1 - normSize.height, hit.relativeY - normSize.height / 2 + dy))
        results.push({
          stampConfigId: rule.stampConfigId,
          position: {
            x,
            y,
            width: normSize.width,
            height: normSize.height,
            rotation: rule.rotation || 0,
            pageIndex: hit.pageIndex,
            opacity: rule.opacity ?? 1,
          },
        })
      }
      return results
    } finally {
      await pdfDoc.destroy()
    }
  }

  if (job.type === 'rasterizePdf') {
    const bytes = base64ToUint8Array(job.pdfBase64)
    const pages: FlattenPage[] = await rasterizePdfPages(bytes, job.dpi, undefined, job.jpegQuality)
    return pages
  }

  throw new Error('未知的无头渲染任务类型')
}

const bridge = window.headlessBridge
if (bridge) {
  let workerQueue: Promise<void> = Promise.resolve()
  bridge.onJob((job) => {
    workerQueue = workerQueue
      .catch(() => {})
      .then(() =>
        handleJob(job)
          .then((data) => bridge.sendResult({ id: job.id, ok: true, data }))
          .catch((err) =>
            bridge.sendResult({
              id: job.id,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            })
          )
      )
  })
  bridge.notifyReady()
}
