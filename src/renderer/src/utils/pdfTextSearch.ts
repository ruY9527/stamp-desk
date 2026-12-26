/**
 * 【FEAT-03】PDF 文本搜索与关键字定位工具
 *
 * pdf.js 的 getTextContent 会把一行中文拆成多个 textItem（每个字/词组一项），
 * 直接逐项匹配会漏掉跨 item 的关键字。这里按 textItem.transform[5]（Y 基线）
 * 同行分组，按 X（transform[4]）排序后拼接，再做子串/正则匹配。
 *
 * 只依赖 pdfjs-dist 的类型，不引入额外运行时依赖。
 */

import type * as pdfjsLib from 'pdfjs-dist'
import type { KeywordAnchorRule, KeywordMatchMode } from '../../../core/pageRules'

/** 一条文本行（同行 items 拼接结果，记录每段起止偏移与真实 PDF X 坐标） */
export interface TextLine {
  pageIndex: number
  /** 0 基页索引 */
  text: string
  /** 行基线 Y（PDF 坐标，越大越靠上） */
  y: number
  /** 各片段在 text 中的字符范围与实际 X 坐标 */
  segments: Array<{ start: number; end: number; x: number; width: number }>
}

/** 关键字命中结果 */
export interface KeywordHit {
  pageIndex: number
  keyword: string
  ruleId: string
  /** 命中行在页面中的相对高度（0 顶 / 1 底），用于印章定位 */
  relativeY: number
  /** 命中文本在行内的相对宽度位置（0 左 / 1 右） */
  relativeX: number
}

/**
 * 从单页提取按视觉行拼接的文本。
 * 通过 viewport.convertToViewportPoint 统一映射到视觉视口坐标系（已应用 /Rotate 与 CropBox），
 * 解决 90°/180°/270° 旋转页面同行拆散或倒序问题。
 */
export async function extractPageLines(
  page: pdfjsLib.PDFPageProxy,
  pageIndex: number,
  /** 同一视觉行允许的 Y 偏差（pt），默认 3 */
  tolerance = 3
): Promise<TextLine[]> {
  const content = await page.getTextContent()
  const viewport = page.getViewport({ scale: 1 })
  // pdfjs-dist v4 的 TextItem 未从主入口单独导出，这里手工定义最小结构并做类型断言
  interface MinimalTextItem {
    str: string
    transform: number[]
    width?: number
  }
  const items = (content.items as unknown[]).filter((it): it is MinimalTextItem =>
    !!it && typeof it === 'object' &&
    'str' in it && 'transform' in it &&
    Array.isArray((it as { transform?: unknown }).transform)
  )
  const rows: Array<{ y: number; entries: Array<{ x: number; width: number; str: string }> }> = []
  for (const item of items) {
    if (!item.str) continue
    const t = item.transform
    const x0 = t[4]
    const y0 = t[5]
    const rawW = typeof item.width === 'number' ? item.width : 0
    const axisLen = Math.hypot(t[0] || 0, t[1] || 0)
    const dirX = axisLen > 0 ? t[0] / axisLen : 1
    const dirY = axisLen > 0 ? t[1] / axisLen : 0
    const x1 = x0 + dirX * rawW
    const y1 = y0 + dirY * rawW

    const [vx0, vy0] = viewport.convertToViewportPoint(x0, y0)
    const [vx1] = viewport.convertToViewportPoint(x1, y1)
    const vx = Math.min(vx0, vx1)
    const vw = Math.abs(vx1 - vx0)

    let row = rows.find((r) => Math.abs(r.y - vy0) <= tolerance)
    if (!row) {
      row = { y: vy0, entries: [] }
      rows.push(row)
    }
    row.entries.push({ x: vx, width: vw, str: item.str })
  }
  // 视口 Y 轴向下：升序即从上到下
  rows.sort((a, b) => a.y - b.y)
  return rows.map((row) => {
    row.entries.sort((a, b) => a.x - b.x)
    let text = ''
    const segments: TextLine['segments'] = []
    for (const e of row.entries) {
      const start = text.length
      text += e.str
      segments.push({ start, end: text.length, x: e.x, width: e.width })
    }
    return {
      pageIndex,
      text,
      y: row.y,
      segments,
    }
  })
}

/**
 * 在整个文档里按关键字规则搜索命中位置。
 * 对每条规则独立收集命中（支持同行多次命中与正则真实命中长度），再按 matchMode（all/first/last）筛选。
 */
export async function searchKeywordAnchors(
  doc: pdfjsLib.PDFDocumentProxy,
  rules: KeywordAnchorRule[],
  onProgress?: (done: number, total: number) => void
): Promise<KeywordHit[]> {
  const collected = new Map<string, KeywordHit[]>()
  for (const rule of rules) collected.set(rule.id, [])

  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1)
    const lines = await extractPageLines(page, i)
    const viewport = page.getViewport({ scale: 1 })
    for (const rule of rules) {
      for (const line of lines) {
        const matches = findAllMatches(line.text, rule.keyword, rule.isRegex)
        for (const m of matches) {
          const matchCenterChar = m.index + m.length / 2
          const seg =
            line.segments.find((s) => matchCenterChar >= s.start && matchCenterChar <= s.end) ||
            line.segments[0]
          const vx = seg
            ? seg.x +
              (seg.end > seg.start
                ? ((matchCenterChar - seg.start) / (seg.end - seg.start)) * seg.width
                : 0)
            : viewport.width * 0.5
          const vy = line.y
          collected.get(rule.id)!.push({
            pageIndex: i,
            keyword: rule.keyword,
            ruleId: rule.id,
            relativeY: viewport.height > 0 ? Math.max(0, Math.min(1, vy / viewport.height)) : 0,
            relativeX: viewport.width > 0 ? Math.max(0, Math.min(1, vx / viewport.width)) : 0.5,
          })
        }
      }
    }
    onProgress?.(i + 1, doc.numPages)
  }

  // 按每条规则的匹配策略筛选，并按页索引排序输出
  const result: KeywordHit[] = []
  for (const rule of rules) {
    result.push(...selectByMode(collected.get(rule.id) ?? [], rule.matchMode))
  }
  return result.sort((a, b) => a.pageIndex - b.pageIndex)
}

/** 返回关键字在行内的全部命中位置与真实命中长度（防零宽正则死循环） */
function findAllMatches(
  text: string,
  keyword: string,
  isRegex?: boolean
): Array<{ index: number; length: number }> {
  if (!keyword) return []
  const matches: Array<{ index: number; length: number }> = []
  if (isRegex) {
    try {
      const re = new RegExp(keyword, 'g')
      let m: RegExpExecArray | null
      while ((m = re.exec(text)) !== null) {
        matches.push({ index: m.index, length: m[0].length })
        if (m[0].length === 0) re.lastIndex++
      }
    } catch {
      return []
    }
    return matches
  }
  let pos = 0
  while (pos <= text.length) {
    const idx = text.indexOf(keyword, pos)
    if (idx < 0) break
    matches.push({ index: idx, length: keyword.length })
    pos = idx + Math.max(1, keyword.length)
  }
  return matches
}

/** 按匹配策略筛选命中：first 取首个、last 取最后、all 全取 */
function selectByMode(hits: KeywordHit[], mode: KeywordMatchMode): KeywordHit[] {
  if (hits.length === 0) return []
  if (mode === 'first') return [hits[0]]
  if (mode === 'last') return [hits[hits.length - 1]]
  return hits
}
