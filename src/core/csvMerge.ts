/**
 * 【FEAT-70】批量 CSV 变量合并（Mail Merge）纯函数层
 *
 * 零依赖：RFC 4180 兼容 CSV 解析器（自动剥离 UTF-8 BOM、支持引号内逗号/换行与双引号转义），
 * 支持按文件名列（fileName / 文件名 / file）精准匹配或按行号顺序对齐。
 */

export interface CsvVarTable {
  /** 表头列名（不含首列空名） */
  headers: string[]
  /** 全部数据行（每行为 列名 → 字符串值） */
  rows: Array<Record<string, string>>
  /** 识别到的文件名匹配列（若存在） */
  fileNameColumn: string | null
}

const FILENAME_COL_CANDIDATES = new Set(['filename', 'file', 'pdf', '文件名', '文件'])

/**
 * 解析 RFC 4180 CSV 文本为二维字符串数组（剥离 UTF-8 BOM）
 */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = (rawText || '').replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field.trim())
      field = ''
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row)
      }
      row = []
    } else {
      field += ch
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim())
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row)
    }
  }
  return rows
}

/** 解析 CSV 文本为结构化变量表 */
export function parseCsvVarTable(rawText: string): CsvVarTable {
  const matrix = parseCsvMatrix(rawText)
  if (matrix.length < 2) {
    return { headers: matrix[0] || [], rows: [], fileNameColumn: null }
  }
  const headers = matrix[0].map((h) => h.trim()).filter(Boolean)
  const fileNameColumn =
    headers.find((h) => FILENAME_COL_CANDIDATES.has(h.toLowerCase())) ?? null

  const rows: Array<Record<string, string>> = []
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r]
    const obj: Record<string, string> = {}
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? ''
    })
    rows.push(obj)
  }
  return { headers, rows, fileNameColumn }
}

/** 归一化文件名用于比对（忽略路径、大小写与可选 .pdf 后缀） */
function normNameKey(name: string): { full: string; stem: string } {
  const base = (name || '').split(/[/\\]/).pop()?.trim().toLowerCase() || ''
  const stem = base.endsWith('.pdf') ? base.slice(0, -4) : base
  return { full: base, stem }
}

/**
 * 为批量任务中的某个文件查找对应的自定义变量行：
 * - 若 CSV 包含文件名列（fileName / 文件名 / file），按文件名或去后缀名精准匹配；
 * - 否则按任务顺序索引（index）一一对应。
 */
export function resolveRowVarsForFile(
  table: CsvVarTable | null | undefined,
  fileName: string,
  index: number
): Record<string, string> | undefined {
  if (!table || table.rows.length === 0) return undefined
  if (table.fileNameColumn) {
    const target = normNameKey(fileName)
    const col = table.fileNameColumn
    const hit = table.rows.find((row) => {
      const candidate = normNameKey(row[col] || '')
      return candidate.full === target.full || (candidate.stem && candidate.stem === target.stem)
    })
    return hit
  }
  return table.rows[index]
}

/**
 * 单次扫描替换 `{varName}` 自定义变量，避免二次插值与 `$&` 特殊字符污染
 */
export function applyCustomVars(
  template: string,
  customVars?: Record<string, string>
): string {
  if (!template || !customVars) return template
  return template.replace(/\{([^{}]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(customVars, key) ? customVars[key] : match
  )
}
