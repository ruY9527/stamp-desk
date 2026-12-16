/**
 * FEAT-24 单测：签章台账纯函数（FEAT-23）
 */
import { describe, it, expect } from 'vitest'
import {
  isValidAuditRecord,
  filterAuditRecords,
  auditCsvEscape,
  buildAuditCsv,
  formatAuditTime,
  AUDIT_SOURCE_LABELS,
} from '../src/core/auditExport'
import type { AuditRecord } from '../src/core/auditExport'

function makeRecord(overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    id: 'r1',
    timestamp: new Date(2026, 11, 14, 9, 5, 3).getTime(),
    source: 'single',
    sourceFileName: '合同A.pdf',
    sourceFilePath: 'D:/in/合同A.pdf',
    outputPath: 'D:/out/合同A_盖章.pdf',
    pageCount: 3,
    stampNames: ['公章'],
    status: 'success',
    ...overrides,
  }
}

describe('isValidAuditRecord 防御性校验', () => {
  it('合法记录通过', () => {
    expect(isValidAuditRecord(makeRecord())).toBe(true)
  })

  it('缺少必填字段 / 非法枚举 / 非对象均拒绝', () => {
    expect(isValidAuditRecord(null)).toBe(false)
    expect(isValidAuditRecord('x')).toBe(false)
    expect(isValidAuditRecord({})).toBe(false)
    expect(isValidAuditRecord({ ...makeRecord(), id: 1 })).toBe(false)
    expect(isValidAuditRecord({ ...makeRecord(), timestamp: 'now' })).toBe(false)
    expect(isValidAuditRecord({ ...makeRecord(), source: 'unknown' })).toBe(false)
    expect(isValidAuditRecord({ ...makeRecord(), status: 'pending' })).toBe(false)
    expect(isValidAuditRecord({ ...makeRecord(), outputPath: undefined })).toBe(false)
  })

  it('可选字段缺失不影响校验', () => {
    const r = makeRecord()
    expect(isValidAuditRecord(r)).toBe(true)
    expect(r.sourceSha256).toBeUndefined()
    expect(r.templateName).toBeUndefined()
  })
})

describe('filterAuditRecords 多条件筛选', () => {
  const t0 = new Date(2026, 0, 1, 10, 0, 0).getTime()
  const t1 = new Date(2026, 5, 1, 10, 0, 0).getTime()
  const t2 = new Date(2026, 11, 1, 10, 0, 0).getTime()

  const records: AuditRecord[] = [
    makeRecord({ id: 'a', timestamp: t0, source: 'single', sourceFileName: '合同A.pdf' }),
    makeRecord({
      id: 'b',
      timestamp: t1,
      source: 'batch',
      sourceFileName: '发票B.pdf',
      stampNames: ['财务章', '法人章'],
      templateName: '财务模板',
    }),
    makeRecord({
      id: 'c',
      timestamp: t2,
      source: 'watch',
      sourceFileName: '报告C.pdf',
      status: 'failed',
      error: '模板缺失',
    }),
  ]

  it('无筛选条件时按时间倒序返回全部', () => {
    const out = filterAuditRecords(records)
    expect(out.map((r) => r.id)).toEqual(['c', 'b', 'a'])
  })

  it('来源筛选，all / 空视为不限', () => {
    expect(filterAuditRecords(records, { source: 'batch' }).map((r) => r.id)).toEqual(['b'])
    expect(filterAuditRecords(records, { source: 'all' })).toHaveLength(3)
    expect(filterAuditRecords(records, { source: undefined })).toHaveLength(3)
  })

  it('关键字大小写不敏感，覆盖文件名 / 印章名 / 模板名 / 输出路径', () => {
    expect(filterAuditRecords(records, { keyword: '发票' }).map((r) => r.id)).toEqual(['b'])
    expect(filterAuditRecords(records, { keyword: '法人章' }).map((r) => r.id)).toEqual(['b'])
    expect(filterAuditRecords(records, { keyword: '财务模板' }).map((r) => r.id)).toEqual(['b'])
    // 全部输出路径都含 out 前缀
    expect(filterAuditRecords(records, { keyword: 'OUT' })).toHaveLength(3)
    // 前后空格被 trim
    expect(filterAuditRecords(records, { keyword: '  报告C  ' }).map((r) => r.id)).toEqual(['c'])
  })

  it('关键字无匹配时返回空数组', () => {
    expect(filterAuditRecords(records, { keyword: '不存在的名字' })).toEqual([])
  })

  it('时间范围闭区间（含边界）', () => {
    expect(filterAuditRecords(records, { from: t1 }).map((r) => r.id)).toEqual(['c', 'b'])
    expect(filterAuditRecords(records, { to: t1 }).map((r) => r.id)).toEqual(['b', 'a'])
    expect(filterAuditRecords(records, { from: t1, to: t1 }).map((r) => r.id)).toEqual(['b'])
    expect(filterAuditRecords(records, { from: t2 + 1 })).toEqual([])
  })

  it('limit 取最新的 N 条', () => {
    expect(filterAuditRecords(records, { limit: 2 }).map((r) => r.id)).toEqual(['c', 'b'])
    expect(filterAuditRecords(records, { limit: 0 })).toHaveLength(3)
  })

  it('多条件组合', () => {
    expect(filterAuditRecords(records, { source: 'watch', keyword: '报告', from: t1 }).map((r) => r.id)).toEqual([
      'c',
    ])
    expect(filterAuditRecords(records, { source: 'single', keyword: '发票' })).toEqual([])
  })

  it('不修改入参顺序', () => {
    const original = records.map((r) => r.id)
    filterAuditRecords(records)
    expect(records.map((r) => r.id)).toEqual(original)
  })
})

describe('auditCsvEscape CSV 字段转义', () => {
  it('普通字段原样输出', () => {
    expect(auditCsvEscape('合同A.pdf')).toBe('合同A.pdf')
    expect(auditCsvEscape(3)).toBe('3')
  })

  it('空值输出空串', () => {
    expect(auditCsvEscape(undefined)).toBe('')
    expect(auditCsvEscape('')).toBe('')
  })

  it('含逗号、双引号、换行时用双引号包裹', () => {
    expect(auditCsvEscape('A,B')).toBe('"A,B"')
    expect(auditCsvEscape('他说"好"')).toBe('"他说""好"""')
    expect(auditCsvEscape('第一行\n第二行')).toBe('"第一行\n第二行"')
    expect(auditCsvEscape('回车\r结束')).toBe('"回车\r结束"')
  })

  it('布尔值转字符串', () => {
    expect(auditCsvEscape(true)).toBe('true')
    expect(auditCsvEscape(false)).toBe('false')
  })
})

describe('formatAuditTime 本地时间格式化', () => {
  it('YYYY-MM-DD HH:mm:ss 且补零', () => {
    expect(formatAuditTime(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe('2026-01-02 03:04:05')
    expect(formatAuditTime(new Date(2026, 11, 14, 23, 59, 59).getTime())).toBe('2026-12-14 23:59:59')
  })

  it('非法时间戳返回空串', () => {
    expect(formatAuditTime(Number.NaN)).toBe('')
  })
})

describe('buildAuditCsv 台账 CSV 导出', () => {
  it('以 UTF-8 BOM 开头，Excel 不乱码', () => {
    expect(buildAuditCsv([]).charCodeAt(0)).toBe(0xfeff)
  })

  it('空台账仅含表头', () => {
    const csv = buildAuditCsv([])
    const body = csv.slice(1)
    expect(body.split('\r\n')).toHaveLength(1)
    expect(body).toContain('时间,来源,源文件名')
    expect(body).toContain('SHA-256')
  })

  it('字段顺序与内容正确（来源中文化、是/否、成功/失败）', () => {
    const csv = buildAuditCsv([
      makeRecord({
        source: 'batch',
        templateName: '财务模板',
        flattened: true,
        signed: false,
        watermarked: true,
        sourceSha256: 'a'.repeat(64),
      }),
    ])
    const row = csv.split('\r\n')[1]
    expect(row).toContain(AUDIT_SOURCE_LABELS.batch)
    expect(row).toContain('财务模板')
    expect(row).toContain('D:/out/合同A_盖章.pdf')
    expect(row).toContain('成功')
    expect(row).toContain('a'.repeat(64))
    // 扁平化=是、签名=否、水印=是
    expect(row.split(',').slice(-6, -3)).toEqual(['是', '否', '是'])
  })

  it('含逗号/换行的文件名与失败原因被正确转义', () => {
    const csv = buildAuditCsv([
      makeRecord({
        sourceFileName: '合同,附件.pdf',
        status: 'failed',
        error: '模板缺失\n请重新绑定',
      }),
    ])
    expect(csv).toContain('"合同,附件.pdf"')
    expect(csv).toContain('"模板缺失\n请重新绑定"')
    // 转义后仍为 1 条数据行（换行在引号内，不产生额外 \r\n 分隔）
    expect(csv.split('\r\n')).toHaveLength(2)
  })

  it('多条记录按传入顺序输出', () => {
    const csv = buildAuditCsv([
      makeRecord({ id: 'x', sourceFileName: '第一份.pdf' }),
      makeRecord({ id: 'y', sourceFileName: '第二份.pdf' }),
    ])
    const lines = csv.split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('第一份.pdf')
    expect(lines[2]).toContain('第二份.pdf')
  })

  it('可选字段缺失时输出空列而非 undefined', () => {
    const csv = buildAuditCsv([makeRecord()])
    expect(csv).not.toContain('undefined')
    expect(csv).not.toContain('null')
  })
})
