/**
 * PDF 页面提取、拆分计划与扁平化体积预估纯函数（FEAT-30）
 *
 * 零依赖：不 import electron / pdf-lib / react，供主进程、渲染进程与 Vitest 共用。
 */

/**
 * 解析 1-based 页码选择表达式，如 "1,3,5-8,last"，返回去重升序的 0-based 页索引数组。
 */
export function parsePageSelection(expr: string, totalPages: number): number[] {
  if (!expr || totalPages <= 0) return []
  const picked = new Set<number>()
  const parts = expr
    .split(/[,，;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

  const parseToken = (tok: string): number | null => {
    if (!tok) return null
    if (tok === 'last' || tok === 'end' || tok === '末页') return totalPages
    if (!/^\d+$/.test(tok)) return null
    const n = Number(tok)
    if (!Number.isFinite(n)) return null
    return Math.round(n)
  }

  for (const part of parts) {
    if (part.includes('-')) {
      const segs = part.split('-')
      if (segs.length !== 2) continue
      const a = parseToken(segs[0])
      const b = parseToken(segs[1])
      if (a == null || b == null) continue
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      if (hi < 1 || lo > totalPages) continue
      const start = Math.max(1, lo)
      const end = Math.min(totalPages, hi)
      for (let p = start; p <= end; p++) picked.add(p - 1)
    } else {
      const n = parseToken(part)
      if (n == null || n < 1 || n > totalPages) continue
      picked.add(n - 1)
    }
  }

  return Array.from(picked).sort((a, b) => a - b)
}

/**
 * 按拆分模式生成 0-based 页索引分组列表。
 * - everyN：每 N 页拆分为一份文件
 * - range：按用户表达式提取为单份文件
 * - selected：按已勾选页提取为单份文件
 */
export function buildSplitChunks(
  mode: 'everyN' | 'range' | 'selected',
  params: { everyN?: number; expr?: string; selected?: number[] },
  totalPages: number
): number[][] {
  if (totalPages <= 0) return []
  if (mode === 'everyN') {
    const step = Math.max(1, Math.round(params.everyN || 1))
    const chunks: number[][] = []
    for (let i = 0; i < totalPages; i += step) {
      const chunk: number[] = []
      for (let j = i; j < Math.min(totalPages, i + step); j++) chunk.push(j)
      chunks.push(chunk)
    }
    return chunks
  }
  if (mode === 'range') {
    const pages = parsePageSelection(params.expr || '', totalPages)
    return pages.length > 0 ? [pages] : []
  }
  const uniq = Array.from(
    new Set((params.selected || []).filter((p) => p >= 0 && p < totalPages))
  ).sort((a, b) => a - b)
  return uniq.length > 0 ? [uniq] : []
}

/** 扁平化压缩预设档位 */
export interface FlattenPreset {
  id: 'compact' | 'standard' | 'print'
  label: string
  dpi: 150 | 200 | 300
  jpegQuality: number
  desc: string
}

export const FLATTEN_PRESETS: FlattenPreset[] = [
  { id: 'compact', label: '轻量传输', dpi: 150, jpegQuality: 0.72, desc: '体积最小，适合邮件/OA上传' },
  { id: 'standard', label: '标准清晰', dpi: 200, jpegQuality: 0.85, desc: '清晰度与体积均衡（推荐）' },
  { id: 'print', label: '高清打印', dpi: 300, jpegQuality: 0.92, desc: '印刷级清晰度，体积较大' },
]

/**
 * 估算扁平化后的 PDF 体积（KB）。
 * 经验模型：A4 页面在 150 DPI / q=0.72 下约 ~140KB/页，按 DPI 平方与质量曲线缩放。
 */
export function estimateFlattenedSizeKb(
  pageCount: number,
  dpi: 150 | 200 | 300,
  jpegQuality = 0.85
): number {
  if (pageCount <= 0) return 0
  const dpiFactor = (dpi / 150) ** 1.75
  const q = Math.max(0.5, Math.min(0.95, jpegQuality))
  const qualityFactor = 0.55 + ((q - 0.5) / 0.45) * 1.15
  const perPageKb = 140 * dpiFactor * qualityFactor
  return Math.round(pageCount * perPageKb + 30)
}
