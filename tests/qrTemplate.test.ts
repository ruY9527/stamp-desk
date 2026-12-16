import { describe, it, expect } from 'vitest'
import { encodeQrMatrix } from '../src/core/qrEncoder'
import { resolveQrTemplate, checkQrContentDensity } from '../src/core/qrTemplate'
import {
  formatTextStampContent,
  dynamicStampBadge,
  DEFAULT_DYNAMIC_TEXT_SPEC,
  DEFAULT_DYNAMIC_QR_SPEC,
} from '../src/core/dynamicStamp'

describe('qrEncoder & qrTemplate (FEAT-26 / FEAT-27)', () => {
  it('能编码纯 ASCII 与 UTF-8 中文内容为标准方阵', () => {
    const m1 = encodeQrMatrix('https://stampdesk.app', 'M')
    expect(m1.length).toBeGreaterThanOrEqual(21)
    expect(m1.length).toBe(m1[0].length)
    // 左上角定位符外框固定为 true
    expect(m1[0][0]).toBe(true)
    expect(m1[0][6]).toBe(true)
    expect(m1[6][0]).toBe(true)

    const m2 = encodeQrMatrix('合同防伪核验：2026-12-16', 'H')
    expect(m2.length).toBe(m2[0].length)
    expect(m2.length).toBeGreaterThanOrEqual(25)
  })

  it('resolveQrTemplate 准确替换全部变量', () => {
    const date = new Date(2026, 11, 16, 9, 5, 3)
    const out = resolveQrTemplate(
      'FILE:{fileName}|SHA:{sha256_16}|NO:{serial}|D:{date}|P:{pageCount}',
      { serialPrefix: 'QR-{YYYY}-', serialStart: 5, serialPadLength: 3 },
      {
        fileName: 'C:\\docs\\采购合同.pdf',
        sha256: '0123456789abcdef9999999999999999',
        pageCount: 12,
        indexOffset: 2,
        date,
      }
    )
    expect(out).toBe('FILE:采购合同.pdf|SHA:0123456789abcdef|NO:QR-2026-007|D:2026-12-16|P:12')
  })

  it('checkQrContentDensity 按字节数正确分级', () => {
    expect(checkQrContentDensity('short').level).toBe('ok')
    expect(checkQrContentDensity('a'.repeat(320)).level).toBe('warn')
    expect(checkQrContentDensity('a'.repeat(450)).level).toBe('overflow')
  })

  it('文字批注章变量替换与徽标文本正确', () => {
    const date = new Date(2026, 11, 16)
    expect(formatTextStampContent('文件:{fileName}\n{YYYY}-{MM}-{DD}', date, 'a/b/报价单.pdf')).toBe(
      '文件:报价单.pdf\n2026-12-16'
    )
    expect(dynamicStampBadge(DEFAULT_DYNAMIC_TEXT_SPEC)).toBe('文字批注')
    expect(dynamicStampBadge(DEFAULT_DYNAMIC_QR_SPEC)).toBe('防伪码')
  })
})
