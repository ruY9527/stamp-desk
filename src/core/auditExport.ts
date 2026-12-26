/**
 * 签章台账纯函数层（FEAT-23）
 *
 * 零依赖：不 import electron / fs / react，
 * 供主进程（auditService 落盘/导出）、渲染进程（筛选展示）与 Vitest 单测共用。
 *
 * 负责：
 * - AuditRecord 数据契约（同时由 src/types 重新导出）
 * - 多条件筛选（关键字 / 来源 / 时间范围）
 * - UTF-8 BOM CSV 生成（Excel 直接打开不乱码）
 */

/** 台账来源 */
export type AuditSource = 'single' | 'batch' | 'watch' | 'cli'

/** 单条签章记录 */
export interface AuditRecord {
  /** 唯一标识 */
  id: string
  /** 盖章完成时间戳（ms） */
  timestamp: number
  /** 来源：单文件 / 批量 / 热文件夹 */
  source: AuditSource
  /** 源文件名 */
  sourceFileName: string
  /** 源文件路径 */
  sourceFilePath: string
  /** 源文件 SHA-256 摘要（完整 64 位，用于防抵赖核验） */
  sourceSha256?: string
  /** 【FEAT-32】输出文件 SHA-256 摘要（用于已盖章文件拖入核验器直接溯源防篡改） */
  outputSha256?: string
  /** 输出文件路径 */
  outputPath: string
  /** 页数 */
  pageCount: number
  /** 使用的印章名称列表（去重） */
  stampNames: string[]
  /** 关联模板名称（如有） */
  templateName?: string
  /** 是否启用扁平化 */
  flattened?: boolean
  /** 是否附加数字签名 */
  signed?: boolean
  /** 是否添加水印 */
  watermarked?: boolean
  /** 结果状态 */
  status: 'success' | 'failed'
  /** 失败原因 */
  error?: string
  /** 【FEAT-64】前一条台账的哈希（防篡改哈希链） */
  prevHash?: string
  /** 【FEAT-64】当前台账条目的 SHA-256 链式摘要 */
  entryHash?: string
}

/** 台账查询条件 */
export interface AuditQueryFilter {
  /** 关键字：匹配文件名 / 印章名 / 模板名 / 输出路径 */
  keyword?: string
  /** 来源筛选，'all' 或空视为不限 */
  source?: AuditSource | 'all'
  /** 起始时间（含，ms） */
  from?: number
  /** 结束时间（含，ms） */
  to?: number
  /** 最多返回条数（取最新 N 条，0 / 空表示不限） */
  limit?: number
}

/** 是否为合法台账记录（解析 JSONL 时的防御性校验） */
export function isValidAuditRecord(value: unknown): value is AuditRecord {
  if (!value || typeof value !== 'object') return false
  const r = value as Partial<AuditRecord>
  return (
    typeof r.id === 'string' &&
    typeof r.timestamp === 'number' &&
    Number.isFinite(r.timestamp) &&
    (r.source === 'single' || r.source === 'batch' || r.source === 'watch' || r.source === 'cli') &&
    typeof r.outputPath === 'string' &&
    (r.status === 'success' || r.status === 'failed')
  )
}

/**
 * 按条件筛选台账记录（返回新数组，按时间倒序）。
 * 关键字大小写不敏感，覆盖文件名、印章名、模板名与输出路径。
 */
export function filterAuditRecords(records: AuditRecord[], filter: AuditQueryFilter = {}): AuditRecord[] {
  const keyword = (filter.keyword || '').trim().toLowerCase()
  const source = filter.source && filter.source !== 'all' ? filter.source : undefined
  const from = typeof filter.from === 'number' ? filter.from : undefined
  const to = typeof filter.to === 'number' ? filter.to : undefined

  const matched = records.filter((r) => {
    if (!r) return false
    if (source && r.source !== source) return false
    if (from != null && r.timestamp < from) return false
    if (to != null && r.timestamp > to) return false
    if (!keyword) return true
    const haystack = [
      r.sourceFileName,
      r.sourceFilePath,
      r.outputPath,
      r.templateName || '',
      ...(Array.isArray(r.stampNames) ? r.stampNames : []),
    ]
      .join('\n')
      .toLowerCase()
    return haystack.includes(keyword)
  })

  matched.sort((a, b) => b.timestamp - a.timestamp)
  if (filter.limit && filter.limit > 0) return matched.slice(0, filter.limit)
  return matched
}

/** CSV 字段转义：含逗号/引号/换行时用双引号包裹并转义内部引号 */
export function auditCsvEscape(value: string | number | undefined | boolean): string {
  const s = value == null ? '' : String(value)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** 台账 CSV 表头 */
const AUDIT_CSV_HEADER = [
  '时间',
  '来源',
  '源文件名',
  '源文件路径',
  '输出路径',
  '页数',
  '印章',
  '模板',
  '扁平化',
  '数字签名',
  '水印',
  '状态',
  'SHA-256',
  '失败原因',
]

/** 来源的中文展示文案 */
export const AUDIT_SOURCE_LABELS: Record<AuditSource, string> = {
  single: '单文件',
  batch: '批量',
  watch: '热文件夹',
  cli: '命令行 CLI',
}

/** 布尔值 → 是/否 */
function yesNo(value: boolean | undefined): string {
  return value ? '是' : '否'
}

/** 时间戳 → 本地可读时间（YYYY-MM-DD HH:mm:ss） */
export function formatAuditTime(timestamp: number): string {
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(
    d.getMinutes()
  )}:${p(d.getSeconds())}`
}

/**
 * 生成带 UTF-8 BOM 的台账 CSV 文本（Excel 打开不乱码）。
 * 行顺序即传入顺序（调用方通常已按时间倒序）。
 */
export function buildAuditCsv(records: AuditRecord[]): string {
  const lines = [AUDIT_CSV_HEADER.map(auditCsvEscape).join(',')]
  for (const r of records) {
    lines.push(
      [
        formatAuditTime(r.timestamp),
        AUDIT_SOURCE_LABELS[r.source] || r.source,
        r.sourceFileName || '',
        r.sourceFilePath || '',
        r.outputPath || '',
        r.pageCount ?? 0,
        (Array.isArray(r.stampNames) ? r.stampNames : []).join('、'),
        r.templateName || '',
        yesNo(r.flattened),
        yesNo(r.signed),
        yesNo(r.watermarked),
        r.status === 'success' ? '成功' : '失败',
        r.sourceSha256 || '',
        r.error || '',
      ]
        .map(auditCsvEscape)
        .join(',')
    )
  }
  return '\uFEFF' + lines.join('\r\n')
}
