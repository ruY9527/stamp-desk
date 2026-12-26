/**
 * 【FEAT-59】PDF 导出敏感元数据清理纯函数层
 *
 * 零依赖：供主进程 pdfService、CLI、渲染进程导出选项与 Vitest 共用。
 */

export interface MetadataStripOptions {
  /** 是否清除 Author / Subject / Keywords / Creator / 原始时间等敏感元数据 */
  stripMetadata?: boolean
  /** 清理后可选自定义输出文档标题（留空则清空标题） */
  customTitle?: string
}

export interface NormalizedPdfMetadata {
  title: string
  author: string
  subject: string
  keywords: string[]
  creator: string
  producer: string
}

/** 构造清理后的安全元数据（移除员工姓名、内部工具路径与关键词痕迹） */
export function buildSanitizedMetadata(options?: MetadataStripOptions): NormalizedPdfMetadata {
  const title = (options?.customTitle || '').trim().slice(0, 200)
  return {
    title,
    author: '',
    subject: '',
    keywords: [],
    creator: 'StampDesk',
    producer: 'StampDesk',
  }
}
