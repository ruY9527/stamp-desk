/**
 * 智能定位规则纯函数（FEAT-03 / FEAT-16 单测对象）
 *
 * 零依赖：不 import electron / pdf-lib / react，供主进程批量处理与 Vitest 共用。
 *
 * - PageRule：相对页码规则（兼容旧模板的绝对 pageIndex）
 * - KeywordAnchorRule：关键字定位规则（坐标提取在渲染进程 pdfTextSearch 完成）
 */

/**
 * 页码定位规则（1-based 的 range 与 0-based 的 exact/lastOffset 保持规划文档语义）
 * - exact：精确页（0 基）
 * - last：最后一页
 * - lastOffset：倒数第 N 页；offset=1 表示倒数第 2 页，offset=0 即最后一页
 * - all：所有页
 * - odd：奇数页（按人类阅读习惯，第 1、3、5 页）
 * - even：偶数页（第 2、4、6 页）
 * - range：1-based 闭区间
 */
export type PageRule =
  | { type: 'exact'; pageIndex: number }
  | { type: 'last' }
  | { type: 'lastOffset'; offset: number }
  | { type: 'all' }
  | { type: 'odd' }
  | { type: 'even' }
  | { type: 'range'; start: number; end: number }

/** 把整数夹取到 [0, max] 并取整 */
function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

/**
 * 解析页码规则，返回目标页索引数组（0 基，去重且升序）
 *
 * 兼容策略：若 rule 为空则退化为「仅第 0 页」，调用方应传入由旧 position.pageIndex
 * 构造的 { type: 'exact', pageIndex }，以保持旧模板行为不变。
 */
export function resolvePageRule(rule: PageRule | undefined, totalPages: number): number[] {
  if (totalPages <= 0) return []
  const last = totalPages - 1
  const effective: PageRule = rule ?? { type: 'exact', pageIndex: 0 }

  switch (effective.type) {
    case 'exact': {
      const idx = clampInt(effective.pageIndex, 0, last)
      return [idx]
    }
    case 'last':
      return [last]
    case 'lastOffset': {
      const idx = clampInt(last - Math.max(0, effective.offset), 0, last)
      return [idx]
    }
    case 'all':
      return Array.from({ length: totalPages }, (_, i) => i)
    case 'odd':
      // 0 基索引 i 对应人类第 i+1 页；奇数页 => i 为偶数
      return Array.from({ length: totalPages }, (_, i) => i).filter((i) => (i + 1) % 2 === 1)
    case 'even':
      return Array.from({ length: totalPages }, (_, i) => i).filter((i) => (i + 1) % 2 === 0)
    case 'range': {
      // range 为 1-based 闭区间，转换为 0 基
      const start = clampInt(effective.start - 1, 0, last)
      const end = clampInt(effective.end - 1, 0, last)
      if (start > end) return []
      const out: number[] = []
      for (let i = start; i <= end; i++) out.push(i)
      return out
    }
    default:
      return []
  }
}

/** 关键字匹配策略 */
export type KeywordMatchMode = 'all' | 'first' | 'last'

/** 关键字定位规则 */
export interface KeywordAnchorRule {
  id: string
  stampConfigId: string
  /** 匹配关键词或正则表达式 */
  keyword: string
  /** 是否为正则（默认 false） */
  isRegex?: boolean
  /** 匹配策略 */
  matchMode: KeywordMatchMode
  /** 相对关键字中心点的水平偏移（mm，正为右） */
  offsetXMm: number
  /** 相对关键字中心点的垂直偏移（mm，正为下） */
  offsetYMm: number
  /** 印章物理宽度（mm） */
  widthMm: number
  /** 旋转角度（度） */
  rotation: number
  /** 透明度（0-1） */
  opacity?: number
}

/**
 * 按匹配模式从候选命中中挑选最终结果
 * 命中项结构由渲染进程 pdfTextSearch 提供，这里只处理选择逻辑（纯函数便于单测）。
 */
export function selectKeywordMatches<T>(matches: T[], mode: KeywordMatchMode): T[] {
  if (matches.length === 0) return []
  if (mode === 'first') return [matches[0]]
  if (mode === 'last') return [matches[matches.length - 1]]
  return matches
}
