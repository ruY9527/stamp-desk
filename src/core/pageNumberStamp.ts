/**
 * 页码章纯函数层（FEAT-45）
 *
 * 零依赖：支持 `{page}` 与 `{total}` 占位符、页码起始偏移与 9 宫格/底边锚点归一化坐标计算。
 */

export type PageNumberAlign = 'left' | 'center' | 'right'

export interface PageNumberOptions {
  /** 模板字符串，如 "第 {page} 页 / 共 {total} 页" 或 "{page} / {total}" */
  pattern: string
  /** 当前页索引（0 基） */
  pageIndex: number
  /** 文档总页数 */
  totalPages: number
  /** 起始页码偏移（默认 1，即第 0 页显示为 1） */
  startAt?: number
  /** 是否跳过首页（如封面不打页码） */
  skipFirst?: boolean
}

export const DEFAULT_PAGE_NUMBER_PATTERN = '第 {page} 页 / 共 {total} 页'

/** 格式化单页的页码文本；若跳过则返空字符串 */
export function formatPageNumberText(opts: PageNumberOptions): string {
  const startAt = opts.startAt ?? 1
  if (opts.skipFirst && opts.pageIndex === 0) return ''
  const displayPage = opts.pageIndex + startAt
  const displayTotal = Math.max(displayPage, opts.totalPages + startAt - 1)
  return (opts.pattern || DEFAULT_PAGE_NUMBER_PATTERN)
    .replace(/\{page\}/g, String(displayPage))
    .replace(/\{total\}/g, String(displayTotal))
}

/** 计算页码章在页面底部的归一化 X 坐标（0-1） */
export function resolvePageNumberX(align: PageNumberAlign, boxWidthNorm: number, marginNorm = 0.05): number {
  if (align === 'left') return marginNorm
  if (align === 'right') return Math.max(0, 1 - marginNorm - boxWidthNorm)
  return Math.max(0, (1 - boxWidthNorm) / 2)
}
