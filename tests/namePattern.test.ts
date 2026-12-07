/**
 * FEAT-16 单测：批量输出文件名模板 + 同名冲突策略 + CSV 报告（FEAT-08/09）
 */
import { describe, it, expect } from 'vitest'
import { renderNamePattern } from '../src/core/pdfMath'
import {
  buildOutputFileName,
  buildOutputPath,
  resolveConflictPath,
  formatDate,
  formatTime,
  csvEscape,
  buildBatchReportCsv,
} from '../src/core/batchOutput'

const ctx = { name: '合同', date: '2026-12-07', time: '123456', index: 3 }

describe('renderNamePattern 文件名模板', () => {
  it('替换全部占位符', () => {
    expect(renderNamePattern('{name}_{date}_{time}_{index}', ctx)).toBe('合同_2026-12-07_123456_3')
  })

  it('清除 Windows 非法字符', () => {
    // :*?"<>|\/ 共 9 个非法字符，各替换为 1 个下划线
    expect(renderNamePattern('{name}:*?"<>|\\/{index}', ctx)).toBe('合同_________3')
  })

  it('未使用的占位符原样保留', () => {
    expect(renderNamePattern('{name}-{unknown}', ctx)).toBe('合同-{unknown}')
  })
})

describe('buildOutputFileName / buildOutputPath', () => {
  it('保留 .pdf 扩展名并套用模板', () => {
    const now = new Date(2026, 11, 7)
    const name = buildOutputFileName('D:\\in\\合同.pdf', { namePattern: '{name}_盖章', conflictStrategy: 'rename' }, 0, now)
    expect(name).toBe('合同_盖章.pdf')
  })

  it('outputDir 为空时输出到源文件目录', () => {
    const p = buildOutputPath('D:\\in\\合同.pdf', { namePattern: '{name}_盖章', conflictStrategy: 'rename' }, 0)
    expect(p).toMatch(/^D:\\in[\\/]合同_盖章\.pdf$/)
  })

  it('指定 outputDir 时输出到目标目录', () => {
    const p = buildOutputPath('D:\\in\\合同.pdf', { namePattern: '{name}_盖章', conflictStrategy: 'rename', outputDir: '/tmp/out' }, 0)
    expect(p).toBe('/tmp/out/合同_盖章.pdf')
  })

  it('formatDate / formatTime 补零', () => {
    expect(formatDate(new Date(2026, 0, 2))).toBe('2026-01-02')
    expect(formatTime(new Date(2026, 0, 2, 3, 4, 5))).toBe('030405')
  })
})

describe('resolveConflictPath 同名冲突策略', () => {
  const desired = '/out/合同_盖章.pdf'
  it('overwrite 直接返回期望路径', () => {
    expect(resolveConflictPath(desired, 'overwrite', () => true)).toBe(desired)
  })
  it('skip 且已存在返回 null', () => {
    expect(resolveConflictPath(desired, 'skip', () => true)).toBeNull()
  })
  it('skip 且不存在返回期望路径', () => {
    expect(resolveConflictPath(desired, 'skip', () => false)).toBe(desired)
  })
  it('rename 追加 (1)(2) 直到不冲突', () => {
    const existing = new Set([desired, '/out/合同_盖章 (1).pdf'])
    expect(resolveConflictPath(desired, 'rename', (p) => existing.has(p))).toBe('/out/合同_盖章 (2).pdf')
  })
})

describe('CSV 报告', () => {
  it('csvEscape 转义逗号/引号/换行', () => {
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('a"b')).toBe('"a""b"')
    expect(csvEscape(123)).toBe('123')
  })
  it('buildBatchReportCsv 带 BOM 与中文表头', () => {
    const csv = buildBatchReportCsv([
      { fileName: '合同.pdf', pageCount: 3, status: '成功', outputPath: '/o/合同.pdf', error: '', durationMs: 120 },
    ])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('文件名,页数,状态,输出路径,错误信息,耗时(ms)')
    expect(csv).toContain('合同.pdf,3,成功')
  })
})
