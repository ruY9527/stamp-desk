/**
 * 页面管理交互层（FEAT-20）
 *
 * 串联「主进程重建 PDF」与「store 内印章迁移」，组件只调用这里：
 * - runPageOps：删页 / 上移下移 / 旋转
 * - mergeAppendPdfs：把外部 PDF 追加到当前文档末尾
 *
 * 所有结果先作用于内存中的 pdfBuffer（不破坏磁盘源文件），并标记 pdfModified。
 */
import { useStampStore } from '../stores/useStampStore'
import { applyPageOps } from '../../../core/pageOrder'
import type { PdfPageOp } from '../../../core/pageOrder'

/** IPC 返回的字节流 → 独立 ArrayBuffer 副本（避免共享底层 pool 被 detach） */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as ArrayBuffer)
  const copy = new Uint8Array(view.byteLength)
  copy.set(view)
  return copy.buffer
}

/**
 * 执行一组页面操作并刷新工作区。
 * @returns 新的总页数
 */
export async function runPageOps(ops: PdfPageOp[]): Promise<number> {
  const { pdfBuffer, pdfFile } = useStampStore.getState()
  if (!pdfBuffer || !pdfFile || ops.length === 0) return pdfFile?.pageCount ?? 0

  const oldCount = pdfFile.pageCount
  const input = new Uint8Array(pdfBuffer.slice(0))
  const out = await window.electronAPI.manipulatePdfPages(input, ops)
  const buffer = toArrayBuffer(out)
  const newCount = applyPageOps(oldCount, ops).length
  useStampStore.getState().applyDocumentBytes(buffer, newCount, ops)
  return newCount
}

/**
 * 合并追加：把若干 PDF 追加到当前文档末尾（当前页序保留在前，印章不受影响）。
 * 当前文档以内存字节传入，避免为读源文件而写临时文件。
 * @returns 追加后的总页数
 */
export async function mergeAppendPdfs(filePaths: string[]): Promise<number> {
  if (filePaths.length === 0) return useStampStore.getState().pdfFile?.pageCount ?? 0
  const { pdfBuffer, pdfFile } = useStampStore.getState()
  if (!pdfBuffer || !pdfFile) throw new Error('请先打开一份参考 PDF，再追加合并')

  const merged = await window.electronAPI.mergePdfFiles(
    filePaths,
    new Uint8Array(pdfBuffer.slice(0))
  )
  const buffer = toArrayBuffer(merged.bytes)
  // ops 为空：页序不变，仅页数增加，已放置印章保持原位
  useStampStore.getState().applyDocumentBytes(buffer, merged.pageCount, [])
  return merged.pageCount
}

/**
 * 【FEAT-21】把图片转为 PDF 并作为新文档载入工作区。
 * @param filePaths 图片路径（按顺序即页面顺序）
 * @param mode 排版模式：a4-fit（默认）| image-size
 */
export async function openImagesAsPdf(
  filePaths: string[],
  mode: 'a4-fit' | 'image-size' = 'a4-fit'
): Promise<void> {
  if (filePaths.length === 0) return
  const result = await window.electronAPI.imagesToPdf(filePaths, mode)
  const buffer = toArrayBuffer(result.bytes)
  const first = filePaths[0].replace(/\\/g, '/')
  const dir = first.includes('/') ? first.slice(0, first.lastIndexOf('/')) : ''
  const name = filePaths.length === 1 ? '图片文档.pdf' : `图片合并_${filePaths.length}页.pdf`
  const store = useStampStore.getState()
  store.resetWorkspace()
  store.setPdfBuffer(buffer)
  store.setPdfFile({
    // 虚拟路径：仅用于默认文件名与台账展示；导出时统一走内存字节
    filePath: dir ? `${dir}/${name}` : name,
    fileName: name,
    pageCount: result.pageCount,
    fileSize: buffer.byteLength,
  })
  // 图片源没有可读的磁盘 PDF，标记为已修改以便导出直接使用内存字节
  useStampStore.getState().applyDocumentBytes(buffer, result.pageCount, [])
}

