/**
 * FEAT-24 单测：动态日期章 / 递增编号章纯函数（FEAT-18）
 */
import { describe, it, expect } from 'vitest'
import {
  formatDynamicDate,
  parseFixedDate,
  resolveDynamicDate,
  applyDateVars,
  formatSerialNumber,
  formatSerialText,
  resolveDynamicStampText,
  nextSerialStartNumber,
  isDynamicDateStamp,
  isDynamicSerialStamp,
  dynamicStampBadge,
  DYNAMIC_DATE_FORMATS,
} from '../src/core/dynamicStamp'
import type { DynamicDateSpec, DynamicSerialSpec } from '../src/core/dynamicStamp'

describe('formatDynamicDate 日期格式化', () => {
  const d = new Date(2026, 11, 14) // 2026-12-14（月份 0 基）

  it('YYYY年MM月DD日', () => {
    expect(formatDynamicDate('YYYY年MM月DD日', d)).toBe('2026年12月14日')
  })

  it('YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD', () => {
    expect(formatDynamicDate('YYYY-MM-DD', d)).toBe('2026-12-14')
    expect(formatDynamicDate('YYYY.MM.DD', d)).toBe('2026.12.14')
    expect(formatDynamicDate('YYYY/MM/DD', d)).toBe('2026/12/14')
  })

  it('跨年跨月：1 月 1 日与 12 月 31 日', () => {
    expect(formatDynamicDate('YYYY-MM-DD', new Date(2027, 0, 1))).toBe('2027-01-01')
    expect(formatDynamicDate('YYYY-MM-DD', new Date(2026, 11, 31))).toBe('2026-12-31')
  })

  it('每月 1 日与 9 日补零', () => {
    expect(formatDynamicDate('YYYY-MM-DD', new Date(2026, 2, 1))).toBe('2026-03-01')
    expect(formatDynamicDate('YYYY-MM-DD', new Date(2026, 2, 9))).toBe('2026-03-09')
  })

  it('闰年 2 月 29 日', () => {
    expect(formatDynamicDate('YYYY-MM-DD', new Date(2028, 1, 29))).toBe('2028-02-29')
  })

  it('空格式回退到默认格式', () => {
    expect(formatDynamicDate('', d)).toBe(formatDynamicDate(DYNAMIC_DATE_FORMATS[0], d))
  })
})

describe('parseFixedDate / resolveDynamicDate', () => {
  it('解析 YYYY-MM-DD 为本地日期', () => {
    const parsed = parseFixedDate('2026-12-14')!
    expect(parsed.getFullYear()).toBe(2026)
    expect(parsed.getMonth()).toBe(11)
    expect(parsed.getDate()).toBe(14)
  })

  it('非法字符串返回 null', () => {
    expect(parseFixedDate('')).toBeNull()
    expect(parseFixedDate('2026/12/14')).toBeNull()
    expect(parseFixedDate(undefined)).toBeNull()
  })

  it('useCurrentDate=false 时使用固定日期，否则使用传入日期', () => {
    const now = new Date(2026, 11, 20)
    const fixedSpec: DynamicDateSpec = {
      kind: 'date',
      format: 'YYYY-MM-DD',
      borderStyle: 'rect',
      color: '#c8102e',
      fontSize: 40,
      useCurrentDate: false,
      fixedDate: '2025-01-02',
    }
    expect(resolveDynamicDate(fixedSpec, now).getFullYear()).toBe(2025)
    expect(resolveDynamicDate({ ...fixedSpec, useCurrentDate: true }, now).getDate()).toBe(20)
  })
})

describe('applyDateVars 变量替换', () => {
  it('替换 {YYYY} {MM} {DD}', () => {
    expect(applyDateVars('HT-{YYYY}{MM}-{DD}', new Date(2026, 11, 14))).toBe('HT-202612-14')
  })

  it('无变量原样返回；空串返回空串', () => {
    expect(applyDateVars('HT-', new Date(2026, 11, 14))).toBe('HT-')
    expect(applyDateVars('')).toBe('')
  })
})

describe('formatSerialNumber / formatSerialText', () => {
  const spec: DynamicSerialSpec = {
    kind: 'serial',
    prefix: 'HT-{YYYY}{MM}-',
    suffix: '',
    startNumber: 1,
    padLength: 3,
    borderStyle: 'rect',
    color: '#c8102e',
    fontSize: 40,
  }

  it('补零位数生效', () => {
    expect(formatSerialNumber(1, 3)).toBe('001')
    expect(formatSerialNumber(42, 3)).toBe('042')
    expect(formatSerialNumber(1234, 3)).toBe('1234')
    expect(formatSerialNumber(7, 0)).toBe('7')
  })

  it('批量 5 份输出 001 ~ 005', () => {
    const now = new Date(2026, 11, 14)
    const texts = Array.from({ length: 5 }, (_, i) => formatSerialText(spec, i, now))
    expect(texts).toEqual([
      'HT-202612-001',
      'HT-202612-002',
      'HT-202612-003',
      'HT-202612-004',
      'HT-202612-005',
    ])
  })

  it('后缀中的日期变量同样被替换', () => {
    expect(
      formatSerialText({ ...spec, suffix: '/{DD}' }, 0, new Date(2026, 11, 14))
    ).toBe('HT-202612-001/14')
  })

  it('起始序号非 1 时按偏移累加', () => {
    expect(formatSerialText({ ...spec, startNumber: 100 }, 4, new Date(2026, 11, 14))).toBe(
      'HT-202612-104'
    )
  })
})

describe('resolveDynamicStampText / nextSerialStartNumber', () => {
  it('日期章返回格式化日期文本', () => {
    const spec: DynamicDateSpec = {
      kind: 'date',
      format: 'YYYY-MM-DD',
      borderStyle: 'none',
      color: '#000',
      fontSize: 32,
      useCurrentDate: true,
    }
    expect(resolveDynamicStampText(spec, 3, new Date(2026, 11, 14))).toBe('2026-12-14')
  })

  it('编号章按 indexOffset 递增', () => {
    const spec: DynamicSerialSpec = {
      kind: 'serial',
      prefix: 'A-',
      startNumber: 1,
      padLength: 2,
      borderStyle: 'none',
      color: '#000',
      fontSize: 32,
    }
    expect(resolveDynamicStampText(spec, 0, new Date(2026, 11, 14))).toBe('A-01')
    expect(resolveDynamicStampText(spec, 9, new Date(2026, 11, 14))).toBe('A-10')
  })

  it('批量成功后起始序号推进为 startNumber + 成功数量', () => {
    const spec: DynamicSerialSpec = {
      kind: 'serial',
      prefix: '',
      startNumber: 1,
      padLength: 3,
      borderStyle: 'none',
      color: '#000',
      fontSize: 32,
    }
    expect(nextSerialStartNumber(spec, 5)).toBe(6)
    expect(nextSerialStartNumber(spec, 0)).toBe(1)
  })
})

describe('类型守卫与徽标', () => {
  const dateSpec: DynamicDateSpec = {
    kind: 'date',
    format: 'YYYY-MM-DD',
    borderStyle: 'oval',
    color: '#000',
    fontSize: 32,
    useCurrentDate: true,
  }
  const serialSpec: DynamicSerialSpec = {
    kind: 'serial',
    prefix: 'X',
    startNumber: 1,
    padLength: 2,
    borderStyle: 'rect',
    color: '#000',
    fontSize: 32,
  }

  it('isDynamicDateStamp / isDynamicSerialStamp', () => {
    expect(isDynamicDateStamp(dateSpec)).toBe(true)
    expect(isDynamicDateStamp(serialSpec)).toBe(false)
    expect(isDynamicSerialStamp(serialSpec)).toBe(true)
    expect(isDynamicDateStamp(undefined)).toBe(false)
  })

  it('dynamicStampBadge 返回中文徽标', () => {
    expect(dynamicStampBadge(dateSpec)).toBe('动态日期')
    expect(dynamicStampBadge(serialSpec)).toBe('动态编号')
    expect(dynamicStampBadge(undefined)).toBeNull()
  })
})
