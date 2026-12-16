/**
 * 防伪溯源二维码章内容模板解析纯函数（FEAT-27）
 *
 * 零依赖：支持变量替换 {fileName} {date} {datetime} {serial} {sha256_16} {pageCount}
 * 以及内容字节长度检查（防止扫码密度过高）。
 */

import { formatDynamicDate, formatSerialNumber, applyDateVars } from './dynamicStamp'
import type { DynamicQrSpec } from './dynamicStamp'

export interface DynamicRenderContext {
  /** 源文件名（含或不含扩展名，统一剥离路径仅留文件名） */
  fileName?: string
  /** 源文件 SHA-256（完整 64 位或前 16 位） */
  sha256?: string
  /** PDF 总页数 */
  pageCount?: number
  /** 批次序号偏移（0 基） */
  indexOffset?: number
  /** 求值日期（默认当天） */
  date?: Date
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatDateTime(date: Date): string {
  return `${formatDynamicDate('YYYY-MM-DD', date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

/** 粗略计算 UTF-8 字节长度（零依赖兼容 Node 与浏览器） */
export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  return unescape(encodeURIComponent(text)).length
}

/**
 * 解析二维码内容模板（或底部说明文字），替换全部占位符。
 */
export function resolveQrTemplate(
  template: string,
  spec: Pick<DynamicQrSpec, 'serialPrefix' | 'serialStart' | 'serialPadLength'>,
  ctx: DynamicRenderContext = {}
): string {
  if (!template) return ''
  const date = ctx.date ?? new Date()
  const indexOffset = ctx.indexOffset ?? 0
  const dateStr = formatDynamicDate('YYYY-MM-DD', date)
  const dateTimeStr = formatDateTime(date)
  const serialPrefix = applyDateVars(spec.serialPrefix || '', date)
  const serialVal = formatSerialNumber(
    (spec.serialStart ?? 1) + Math.trunc(indexOffset),
    spec.serialPadLength ?? 3
  )
  const serialFull = `${serialPrefix}${serialVal}`
  const rawName = (ctx.fileName || 'document.pdf').split(/[/\\]/).pop() || 'document.pdf'
  const sha16 = (ctx.sha256 || '0000000000000000').slice(0, 16)
  const pageCountStr = String(ctx.pageCount ?? 1)

  return template
    .replace(/\{fileName\}/g, () => rawName)
    .replace(/\{date\}/g, () => dateStr)
    .replace(/\{datetime\}/g, () => dateTimeStr)
    .replace(/\{serial\}/g, () => serialFull)
    .replace(/\{sha256_16\}/g, () => sha16)
    .replace(/\{pageCount\}/g, () => pageCountStr)
    .replace(/\{YYYY\}/g, () => String(date.getFullYear()))
    .replace(/\{MM\}/g, () => pad2(date.getMonth() + 1))
    .replace(/\{DD\}/g, () => pad2(date.getDate()))
}

/**
 * 检查二维码内容字节数是否超限或偏密。
 * - > 300 字节：告警（打印后手机扫码率下降）
 * - > 420 字节：超出编码器安全上限
 */
export function checkQrContentDensity(content: string): {
  bytes: number
  level: 'ok' | 'warn' | 'overflow'
  message?: string
} {
  const bytes = utf8ByteLength(content)
  if (bytes > 420) {
    return { bytes, level: 'overflow', message: `内容 ${bytes} 字节超出上限（420 字节），请精简内容` }
  }
  if (bytes > 300) {
    return { bytes, level: 'warn', message: `内容较长（${bytes} 字节），打印缩小时可能影响扫码率` }
  }
  return { bytes, level: 'ok' }
}
