/**
 * 动态印章纯函数层（FEAT-18）
 *
 * 零依赖：不 import electron / pdf-lib / react / canvas，
 * 供渲染进程（Canvas 重绘）、主进程（文本求值）与 Vitest 单测共用。
 *
 * 覆盖两类动态章：
 * - date：按模板格式输出「当天日期」，日期变化时文本自动更新；
 * - serial：前缀/后缀中的 {YYYY}{MM}{DD} 变量替换 + 按 padLength 补零递增。
 */

import { formatPageNumberText, DEFAULT_PAGE_NUMBER_PATTERN, type PageNumberAlign } from './pageNumberStamp'

/** 日期章边框样式（与 DateStampModal 的 ellipse 统一为 oval） */
export type DynamicBorderStyle = 'none' | 'rect' | 'oval'

/** 动态日期章规格 */
export interface DynamicDateSpec {
  kind: 'date'
  /** 日期格式：YYYY-MM-DD | YYYY年MM月DD日 | YYYY.MM.DD | YYYY/MM/DD（支持任意组合） */
  format: string
  /** 边框样式 */
  borderStyle: DynamicBorderStyle
  /** 颜色（CSS 颜色） */
  color: string
  /** 字号 */
  fontSize: number
  /** 是否在导出/批量时自动取当天日期（默认 true） */
  useCurrentDate: boolean
  /** 固定日期字符串（YYYY-MM-DD，useCurrentDate=false 时使用） */
  fixedDate?: string
}

/** 动态编号章规格 */
export interface DynamicSerialSpec {
  kind: 'serial'
  /** 前缀，支持 {YYYY} {MM} {DD} 变量，如 "HT-{YYYY}{MM}-" */
  prefix: string
  /** 后缀，支持同样的变量 */
  suffix?: string
  /** 起始序号（默认 1） */
  startNumber: number
  /** 序号补零位数（如 3 表示 001） */
  padLength: number
  /** 边框样式（编号章仅支持无框/矩形） */
  borderStyle: 'none' | 'rect'
  /** 颜色 */
  color: string
  /** 字号 */
  fontSize: number
}

/** 【FEAT-49】动态页码章规格 */
export interface DynamicPageNumberSpec {
  kind: 'pageNumber'
  /** 页码格式模板，支持 {page} 与 {total} */
  pattern: string
  /** 起始页码（默认 1） */
  startAt: number
  /** 是否跳过首页（如封面不打页码） */
  skipFirst: boolean
  /** 水平对齐方式（用于快捷落位） */
  align: PageNumberAlign
  /** 边框样式 */
  borderStyle: 'none' | 'rect'
  /** 颜色 */
  color: string
  /** 字号 */
  fontSize: number
}

/** 动态印章元数据（无此字段视为普通静态图片章） */
export type DynamicStampSpec =
  | DynamicDateSpec
  | DynamicSerialSpec
  | DynamicTextSpec
  | DynamicQrSpec
  | DynamicPageNumberSpec

/** 【FEAT-26】自由文字批注章规格 */
export interface DynamicTextSpec {
  kind: 'text'
  /** 多行文本内容（支持 {YYYY} {MM} {DD} {fileName} 变量） */
  text: string
  /** 字体族：sans(黑体) | serif(宋体) | kai(楷体) | mono(等宽) */
  fontFamily: 'sans' | 'serif' | 'kai' | 'mono'
  /** 字号（逻辑 px，14~72） */
  fontSize: number
  /** 文字颜色 */
  color: string
  /** 加粗 */
  bold?: boolean
  /** 斜体 */
  italic?: boolean
  /** 对齐方式 */
  align?: 'left' | 'center' | 'right'
  /** 行高倍数（默认 1.3） */
  lineHeight?: number
  /** 边框样式 */
  borderStyle: 'none' | 'rect' | 'rounded' | 'double'
  /** 背景色：空或 'transparent' 表示透明 */
  backgroundColor?: string
  /** 内边距（px，默认 16） */
  padding?: number
}

/** 【FEAT-27】防伪溯源二维码章规格 */
export interface DynamicQrSpec {
  kind: 'qr'
  /** 内容模板（支持 {fileName} {date} {datetime} {serial} {sha256_16} {pageCount}） */
  contentTemplate: string
  /** 容错级别 */
  ecLevel: 'L' | 'M' | 'Q' | 'H'
  /** 前景色 */
  fgColor: string
  /** 背景色（'#ffffff' 或 'transparent'） */
  bgColor: string
  /** 底部可选说明文字（支持同套模板变量） */
  caption?: string
  /** 递增序号前缀（含 {serial} 时生效） */
  serialPrefix?: string
  /** 递增起始号 */
  serialStart?: number
  /** 递增补零位宽 */
  serialPadLength?: number
}

/** UI 可选的日期格式（顺序即下拉展示顺序） */
export const DYNAMIC_DATE_FORMATS = [
  'YYYY年MM月DD日',
  'YYYY-MM-DD',
  'YYYY.MM.DD',
  'YYYY/MM/DD',
] as const

/** 默认日期章规格 */
export const DEFAULT_DYNAMIC_DATE_SPEC: DynamicDateSpec = {
  kind: 'date',
  format: DYNAMIC_DATE_FORMATS[0],
  borderStyle: 'rect',
  color: '#c8102e',
  fontSize: 48,
  useCurrentDate: true,
}

/** 默认编号章规格 */
export const DEFAULT_DYNAMIC_SERIAL_SPEC: DynamicSerialSpec = {
  kind: 'serial',
  prefix: 'HT-{YYYY}{MM}-',
  suffix: '',
  startNumber: 1,
  padLength: 3,
  borderStyle: 'rect',
  color: '#c8102e',
  fontSize: 40,
}

/** 【FEAT-26】默认自由文字批注章规格 */
export const DEFAULT_DYNAMIC_TEXT_SPEC: DynamicTextSpec = {
  kind: 'text',
  text: '与原件核对无误\n{YYYY}-{MM}-{DD}',
  fontFamily: 'sans',
  fontSize: 36,
  color: '#c8102e',
  bold: true,
  italic: false,
  align: 'center',
  lineHeight: 1.35,
  borderStyle: 'rect',
  backgroundColor: 'transparent',
  padding: 16,
}

/** 【FEAT-27】默认防伪二维码章规格 */
export const DEFAULT_DYNAMIC_QR_SPEC: DynamicQrSpec = {
  kind: 'qr',
  contentTemplate: 'DOC:{fileName}|SHA:{sha256_16}|DATE:{date}',
  ecLevel: 'M',
  fgColor: '#111827',
  bgColor: '#ffffff',
  caption: '扫码核验 · {date}',
  serialPrefix: 'QR-{YYYY}{MM}-',
  serialStart: 1,
  serialPadLength: 3,
}

/** 【FEAT-49】默认动态页码章规格 */
export const DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC: DynamicPageNumberSpec = {
  kind: 'pageNumber',
  pattern: DEFAULT_PAGE_NUMBER_PATTERN,
  startAt: 1,
  skipFirst: false,
  align: 'center',
  borderStyle: 'none',
  color: '#374151',
  fontSize: 28,
}

/** 【FEAT-26/70】解析自由文字章内容中的变量（{YYYY} {MM} {DD} {fileName} + CSV 自定义变量，单次替换防二次插值） */
export function formatTextStampContent(
  text: string,
  date: Date = new Date(),
  fileName?: string,
  customVars?: Record<string, string>
): string {
  if (!text) return ''
  const cleanName = (fileName || 'document.pdf').split(/[/\\]/).pop() || 'document.pdf'
  const replacements: Record<string, string> = {
    ...(customVars || {}),
    YYYY: String(date.getFullYear()),
    MM: pad2(date.getMonth() + 1),
    DD: pad2(date.getDate()),
    fileName: cleanName,
  }
  return text.replace(/\{([^{}]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(replacements, key) ? replacements[key] : match
  )
}

/** 两位补零 */
function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * 按格式串输出日期文本。
 *
 * 支持占位符 YYYY / MM / DD（也兼容全角「年」「月」「日」等普通分隔符，
 * 它们会被原样保留），因此 "YYYY年MM月DD日" 直接可用。
 * 使用 replace 回调而非字符串模板，避免 `$&` 等特殊序列被误解析。
 */
export function formatDynamicDate(format: string, date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = pad2(date.getMonth() + 1)
  const d = pad2(date.getDate())
  return (format || DYNAMIC_DATE_FORMATS[0])
    .replace(/YYYY/g, () => String(y))
    .replace(/MM/g, () => m)
    .replace(/DD/g, () => d)
}

/**
 * 把 "YYYY-MM-DD" 解析为本地时区的 Date；非法输入返回 null。
 * 显式解析避免 `new Date('2026-12-14')` 被当作 UTC 造成跨时区差一天。
 */
export function parseFixedDate(value: string | undefined): Date | null {
  if (!value) return null
  const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return d
}

/** 解析动态章应使用的日期：固定日期优先（useCurrentDate=false），否则取传入的当天 */
export function resolveDynamicDate(spec: DynamicDateSpec, date: Date = new Date()): Date {
  if (spec.useCurrentDate === false) {
    const fixed = parseFixedDate(spec.fixedDate)
    if (fixed) return fixed
  }
  return date
}

/** 替换前缀/后缀中的日期变量 {YYYY} {MM} {DD} */
export function applyDateVars(template: string, date: Date = new Date()): string {
  if (!template) return ''
  const y = String(date.getFullYear())
  const m = pad2(date.getMonth() + 1)
  const d = pad2(date.getDate())
  return template
    .replace(/\{YYYY\}/g, () => y)
    .replace(/\{MM\}/g, () => m)
    .replace(/\{DD\}/g, () => d)
}

/** 序号补零（负数按 0 处理，位数不足时按实际位数输出） */
export function formatSerialNumber(value: number, padLength: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(value) ? value : 0))
  const width = Math.max(0, Math.min(12, Math.round(padLength || 0)))
  return String(n).padStart(width, '0')
}

/**
 * 生成编号章文本。
 * @param spec 编号章规格
 * @param indexOffset 批次内偏移量（0 基）：第 i 个任务传 i
 * @param date 用于替换 {YYYY}/{MM}/{DD} 的日期
 */
export function formatSerialText(
  spec: DynamicSerialSpec,
  indexOffset = 0,
  date: Date = new Date()
): string {
  const start = Number.isFinite(spec.startNumber) ? spec.startNumber : 1
  const serial = formatSerialNumber(start + Math.trunc(indexOffset), spec.padLength)
  const prefix = applyDateVars(spec.prefix || '', date)
  const suffix = applyDateVars(spec.suffix || '', date)
  return `${prefix}${serial}${suffix}`
}

/**
 * 统一下发入口：按规格类型求值出最终印章文本。
 * 单文件导出传 indexOffset=0；批量第 i 个任务传 i。
 */
export function resolveDynamicStampText(
  spec: DynamicStampSpec,
  indexOffset = 0,
  date: Date = new Date(),
  fileName?: string,
  pageInfo?: { pageIndex?: number; totalPages?: number },
  customVars?: Record<string, string>
): string {
  if (spec.kind === 'date') {
    return formatDynamicDate(spec.format, resolveDynamicDate(spec, date))
  }
  if (spec.kind === 'serial') {
    return formatSerialText(spec, indexOffset, date)
  }
  if (spec.kind === 'text') {
    return formatTextStampContent(spec.text, date, fileName, customVars)
  }
  if (spec.kind === 'pageNumber') {
    return formatPageNumberText({
      pattern: spec.pattern,
      pageIndex: pageInfo?.pageIndex ?? 0,
      totalPages: Math.max(1, pageInfo?.totalPages ?? 1),
      startAt: spec.startAt,
      skipFirst: spec.skipFirst,
    })
  }
  return spec.contentTemplate
}

/**
 * 批量成功后推进编号起点：startNumber + 成功数量。
 * 返回新的 startNumber（供 UI 询问用户是否写回印章库）。
 */
export function nextSerialStartNumber(spec: DynamicSerialSpec, successCount: number): number {
  const start = Number.isFinite(spec.startNumber) ? spec.startNumber : 1
  return start + Math.max(0, Math.trunc(successCount))
}

/** 判断是否为动态日期章，且需要按当天重绘 */
export function isDynamicDateStamp(spec: DynamicStampSpec | undefined): spec is DynamicDateSpec {
  return !!spec && spec.kind === 'date'
}

/** 判断是否为动态编号章 */
export function isDynamicSerialStamp(spec: DynamicStampSpec | undefined): spec is DynamicSerialSpec {
  return !!spec && spec.kind === 'serial'
}

/** 判断是否为自由文字章 */
export function isDynamicTextStamp(spec: DynamicStampSpec | undefined): spec is DynamicTextSpec {
  return !!spec && spec.kind === 'text'
}

/** 判断是否为二维码章 */
export function isDynamicQrStamp(spec: DynamicStampSpec | undefined): spec is DynamicQrSpec {
  return !!spec && spec.kind === 'qr'
}

/** 【FEAT-49】判断是否为动态页码章 */
export function isDynamicPageNumberStamp(
  spec: DynamicStampSpec | undefined
): spec is DynamicPageNumberSpec {
  return !!spec && spec.kind === 'pageNumber'
}

/** 动态章卡片徽标文本 */
export function dynamicStampBadge(spec: DynamicStampSpec | undefined): string | null {
  if (!spec) return null
  if (spec.kind === 'date') return '动态日期'
  if (spec.kind === 'serial') return '动态编号'
  if (spec.kind === 'text') return '文字批注'
  if (spec.kind === 'qr') return '防伪码'
  if (spec.kind === 'pageNumber') return '动态页码'
  return null
}
