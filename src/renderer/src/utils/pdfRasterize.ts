/**
 * PDF 栅格化工具（FEAT-12）
 * 渲染进程用 pdfjs 按目标 DPI 把 PDF 每一页渲染为 JPEG，
 * 交给主进程 createFlattenedPdf 重建为「图像页」PDF，使文字不可选中。
 * 不引入任何原生编译依赖。
 */
import * as pdfjsLib from 'pdfjs-dist'
import type { FlattenPage } from '@shared/index'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString()

/**
 * 把带章 PDF 字节流按 DPI 栅格化为图像页列表
 * @param pdfBytes 已盖章 PDF 的字节
 * @param dpi 目标分辨率 150/200/300
 * @param onProgress 进度回调（0-1）
 */
export async function rasterizePdfPages(
  pdfBytes: Uint8Array,
  dpi: 150 | 200 | 300 = 200,
  onProgress?: (ratio: number) => void,
  jpegQuality = 0.92,
  password?: string | null
): Promise<FlattenPage[]> {
  // pdfjs 需要拷贝一份 ArrayBuffer，避免与主进程共享时被 detach
  const data = new Uint8Array(pdfBytes)
  const loadingTask = pdfjsLib.getDocument({
    data,
    password: password || undefined,
  })
  let doc: pdfjsLib.PDFDocumentProxy | null = null
  const scale = dpi / 72 // PDF 基础单位 72 DPI
  const pages: FlattenPage[] = []
  const canvas = document.createElement('canvas')

  try {
    doc = await loadingTask.promise
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      try {
        const viewport = page.getViewport({ scale })
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const ctx = canvas.getContext('2d')!
        // 白底，避免透明区域在部分阅读器显示异常
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)

        const renderTask = page.render({ canvasContext: ctx, viewport })
        await renderTask.promise

        // 【FEAT-30】支持自定义 JPEG 压缩质量（0.5~0.95）
        const q = Math.max(0.5, Math.min(0.95, jpegQuality))
        const dataUrl = canvas.toDataURL('image/jpeg', q)
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
        const ptViewport = page.getViewport({ scale: 1 })
        pages.push({
          imageBase64: base64,
          mimeType: 'image/jpeg',
          widthPt: ptViewport.width,
          heightPt: ptViewport.height,
        })
        onProgress?.(i / doc.numPages)
      } finally {
        page.cleanup()
      }
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
    if (doc) {
      await doc.destroy()
    } else {
      await loadingTask.destroy().catch(() => {})
    }
  }

  return pages
}
