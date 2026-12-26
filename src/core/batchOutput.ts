/**
 * 批量输出策略纯函数层（FEAT-08 / FEAT-09）
 * 零依赖：不 import electron / fs / path / react，供主进程、渲染进程与 Vitest 共用。
 * 负责：文件名模板渲染、输出目录解析、同名冲突策略、CSV 报告转义。
 *
 * 路径操作用纯字符串实现并同时兼容 Windows(\) 与 POSIX(/) 分隔符，
 * 这样渲染进程打包时不需要 Node path polyfill。
 */

import { renderNamePattern } from './pdfMath'

/** 批量输出选项 */
export interface BatchOutputOptions {
  /** 输出目录；为空时输出到各源文件所在目录 */
  outputDir?: string
  /** 文件名模板，支持 {name} {date} {time} {index} */
  namePattern: string
  /** 同名冲突策略：rename(自动编号) | overwrite(覆盖) | skip(跳过) */
  conflictStrategy: 'rename' | 'overwrite' | 'skip'
}

/** 默认输出选项 */
export const DEFAULT_BATCH_OUTPUT_OPTIONS: BatchOutputOptions = {
  namePattern: '{name}_盖章',
  conflictStrategy: 'rename',
}

/** 取路径最后一段文件名 */
function baseNameOf(p: string): string {
  const parts = p.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

/** 取路径所在目录（保留原分隔符，兼容 POSIX 根目录 /file.pdf） */
function dirNameOf(p: string): string {
  const m = p.match(/^(.*)[\\/][^\\/]*$/)
  if (!m) return ''
  if (m[1] === '' && p.startsWith('/')) return '/'
  return m[1]
}

/** 拆分文件名与扩展名 */
function splitExt(name: string): { base: string; ext: string } {
  const i = name.lastIndexOf('.')
  if (i > 0) return { base: name.slice(0, i), ext: name.slice(i) }
  return { base: name, ext: '' }
}

/** 拼接目录与文件名，使用与输入一致的分隔符 */
function joinPath(dir: string, name: string): string {
  if (!dir) return name
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.endsWith('\\') || dir.endsWith('/') ? `${dir}${name}` : `${dir}${sep}${name}`
}

/** 日期 YYYY-MM-DD */
export function formatDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 时间 HHMMSS（无冒号，避免非法文件名字符） */
export function formatTime(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  const s = String(d.getSeconds()).padStart(2, '0')
  return `${h}${m}${s}`
}

/** 生成输出文件名（不含目录，含 .pdf 扩展名） */
export function buildOutputFileName(
  sourcePath: string,
  options: BatchOutputOptions,
  index: number,
  now: Date = new Date()
): string {
  const { base, ext } = splitExt(baseNameOf(sourcePath))
  const rendered = renderNamePattern(options.namePattern || DEFAULT_BATCH_OUTPUT_OPTIONS.namePattern, {
    name: base,
    date: formatDate(now),
    time: formatTime(now),
    index,
  })
  const finalExt = ext.toLowerCase() === '.pdf' ? '.pdf' : ext || '.pdf'
  return `${rendered || `stamped_${index}`}${finalExt}`
}

/** 生成输出完整路径：outputDir 为空时用源文件目录 */
export function buildOutputPath(
  sourcePath: string,
  options: BatchOutputOptions,
  index: number,
  now?: Date
): string {
  const dir = options.outputDir || dirNameOf(sourcePath)
  return joinPath(dir, buildOutputFileName(sourcePath, options, index, now))
}

/**
 * 应用同名冲突策略，得到最终写入路径。
 * @param desiredPath 期望路径
 * @param strategy 冲突策略
 * @param exists 判断路径是否存在的回调（主进程注入 fs.existsSync）
 * @returns 最终路径；skip 策略且已存在时返回 null（表示跳过）
 */
export function resolveConflictPath(
  desiredPath: string,
  strategy: BatchOutputOptions['conflictStrategy'],
  exists: (p: string) => boolean
): string | null {
  if (strategy === 'overwrite') return desiredPath
  if (strategy === 'skip') return exists(desiredPath) ? null : desiredPath

  // rename：追加 (1)(2)… 直到不冲突
  if (!exists(desiredPath)) return desiredPath
  const dir = dirNameOf(desiredPath)
  const { base, ext } = splitExt(baseNameOf(desiredPath))
  let n = 1
  let candidate = joinPath(dir, `${base} (${n})${ext}`)
  while (exists(candidate)) {
    n++
    candidate = joinPath(dir, `${base} (${n})${ext}`)
  }
  return candidate
}

/** CSV 字段转义：包含逗号/引号/换行时用双引号包裹并转义内部引号 */
export function csvEscape(value: string | number | undefined): string {
  const s = value == null ? '' : String(value)
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** 批量报告行 */
export interface BatchReportRow {
  fileName: string
  pageCount: number
  status: string
  outputPath: string
  error: string
  durationMs: number
}

const BATCH_REPORT_HEADER = ['文件名', '页数', '状态', '输出路径', '错误信息', '耗时(ms)']

/** 生成带 UTF-8 BOM 的 CSV 文本（Excel 打开不乱码） */
export function buildBatchReportCsv(rows: BatchReportRow[]): string {
  const lines = [BATCH_REPORT_HEADER.map(csvEscape).join(',')]
  for (const r of rows) {
    lines.push(
      [r.fileName, r.pageCount, r.status, r.outputPath, r.error, r.durationMs]
        .map(csvEscape)
        .join(',')
    )
  }
  return '\uFEFF' + lines.join('\r\n')
}
