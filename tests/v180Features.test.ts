/**
 * StampDesk v1.8.0（FEAT-68 ~ FEAT-76）核心逻辑单元测试
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  INK_COLOR_PRESETS,
  hexToRgb,
  deterministicNoise,
  normalizeInkFilterOptions,
} from '../src/core/inkFilter'
import {
  parseCsvMatrix,
  parseCsvVarTable,
  resolveRowVarsForFile,
  applyCustomVars,
} from '../src/core/csvMerge'
import {
  encryptBundleJson,
  decryptBundleJson,
  isEncryptedBundleText,
} from '../src/core/bundleCrypto'
import { resolveQrTemplate } from '../src/core/qrTemplate'
import { formatTextStampContent } from '../src/core/dynamicStamp'
import { parseCliArgs, hasCliFlag } from '../src/core/cliArgs'
import { buildBatchVerifyCsv, buildBatchVerifyHtml, type PdfVerifyReport } from '../src/core/verifyStatus'
import { useStampStore } from '../src/renderer/src/stores/useStampStore'

describe('FEAT-68: 印泥调色与纸纹做旧纯函数 (inkFilter)', () => {
  it('正确解析 6 位与 3 位 HEX 颜色，非法值返回 null', () => {
    expect(hexToRgb('#D92020')).toEqual({ r: 217, g: 32, b: 32 })
    expect(hexToRgb('1e40af')).toEqual({ r: 30, g: 64, b: 175 })
    expect(hexToRgb('#f0a')).toEqual({ r: 255, g: 0, b: 170 })
    expect(hexToRgb('not-a-color')).toBeNull()
    expect(INK_COLOR_PRESETS.length).toBeGreaterThanOrEqual(4)
  })

  it('确定性噪声在相同坐标与种子下输出稳定且落在 [0, 1]', () => {
    const a = deterministicNoise(42, 17, 1337)
    const b = deterministicNoise(42, 17, 1337)
    const c = deterministicNoise(43, 17, 1337)
    expect(a).toBe(b)
    expect(a).toBeGreaterThanOrEqual(0)
    expect(a).toBeLessThanOrEqual(1)
    expect(c).not.toBe(a)
  })

  it('参数归一化夹取 tintStrength / agedAmount 到 [0, 1]', () => {
    const opts = normalizeInkFilterOptions({
      targetHex: ' #C8161D ',
      tintStrength: 2.5,
      agedAmount: -0.3,
    })
    expect(opts.targetHex).toBe('#C8161D')
    expect(opts.tintStrength).toBe(1)
    expect(opts.agedAmount).toBe(0)
  })
})

describe('FEAT-70: CSV 变量合并解析与占位符替换 (csvMerge)', () => {
  it('支持 UTF-8 BOM、引号内逗号、转义双引号与引号内换行', () => {
    const raw = '\uFEFFfile,company,amount\r\n"contract_a.pdf","星辰, ""科技""\n有限公司",12000\r\ncontract_b.pdf,华东集团,8500'
    const matrix = parseCsvMatrix(raw)
    expect(matrix.length).toBe(3)
    expect(matrix[1][1]).toBe('星辰, "科技"\n有限公司')
    const table = parseCsvVarTable(raw)
    expect(table.headers).toEqual(['file', 'company', 'amount'])
    expect(table.fileNameColumn).toBe('file')
    expect(table.rows.length).toBe(2)
  })

  it('按文件名（忽略大小写及有无 .pdf 后缀）优先匹配，无文件列时按行号匹配', () => {
    const table = parseCsvVarTable('文件名,客户,合同号\n合同A.pdf,甲方A,HT-001\n合同B,甲方B,HT-002')
    expect(resolveRowVarsForFile(table, '合同A.pdf', 1)).toEqual({
      文件名: '合同A.pdf',
      客户: '甲方A',
      合同号: 'HT-001',
    })
    expect(resolveRowVarsForFile(table, '合同B.pdf', 0)).toEqual({
      文件名: '合同B',
      客户: '甲方B',
      合同号: 'HT-002',
    })
    expect(resolveRowVarsForFile(table, '未命中.pdf', 0)).toBeUndefined()

    const indexTable = parseCsvVarTable('客户,编号\n客户1,NO1\n客户2,NO2')
    expect(indexTable.fileNameColumn).toBeNull()
    expect(resolveRowVarsForFile(indexTable, '任意.pdf', 1)).toEqual({ 客户: '客户2', 编号: 'NO2' })
  })

  it('applyCustomVars / formatTextStampContent / resolveQrTemplate 单次扫描替换且防止二次注入', () => {
    const vars = { company: '{amount}', amount: '9999', contract_no: 'SD-88' }
    expect(applyCustomVars('公司:{company} 金额:{amount}', vars)).toBe('公司:{amount} 金额:9999')

    const text = formatTextStampContent(
      '客户：{company}\n单号：{contract_no}',
      new Date('2026-12-26T00:00:00Z'),
      'demo.pdf',
      vars
    )
    expect(text).toBe('客户：{amount}\n单号：SD-88')

    const qr = resolveQrTemplate(
      'https://verify.local/{contract_no}?c={company}&f={fileName}',
      { serialPrefix: 'SD-', serialStart: 1, serialPadLength: 3 },
      {
        fileName: 'demo.pdf',
        pageCount: 3,
        customVars: vars,
      }
    )
    expect(qr).toBe('https://verify.local/SD-88?c={amount}&f=demo.pdf')
  })
})

describe('FEAT-72: AES-256-GCM 备份包加解密 (bundleCrypto)', () => {
  it('加密与解密完整往返，且正确识别加密信封', () => {
    const plain = JSON.stringify({ version: 1, stamps: [{ id: 's1', name: '公章' }], templates: [] })
    const env = encryptBundleJson(plain, 'StrongPass!2026')
    const serialized = JSON.stringify(env)
    expect(isEncryptedBundleText(serialized)).toBe(true)
    expect(isEncryptedBundleText(plain)).toBe(false)
    expect(decryptBundleJson(env, 'StrongPass!2026')).toBe(plain)
  })

  it('错误密码或篡改密文时抛出解密失败异常', () => {
    const env = encryptBundleJson('{"hello":"world"}', 'correct-pwd')
    expect(() => decryptBundleJson(env, 'wrong-pwd')).toThrow()
    const tampered = { ...env, ciphertext: env.ciphertext.slice(0, -2) + 'AA' }
    expect(() => decryptBundleJson(tampered, 'correct-pwd')).toThrow()
  })
})

describe('FEAT-73 / FEAT-74: 批量核验报告导出 & CLI 参数扩展', () => {
  it('CLI 解析 --verify 与 --vars-csv 参数', () => {
    expect(hasCliFlag(['stampdesk', '--verify', 'signed.pdf'])).toBe(true)
    const verifyRes = parseCliArgs(['stampdesk', '--verify', './out', '--json'])
    expect(verifyRes.mode).toBe('verify')
    expect(verifyRes.verifyTarget).toBe('./out')
    expect(verifyRes.json).toBe(true)

    const batchRes = parseCliArgs([
      'stampdesk',
      '--cli',
      '--input-dir',
      './in',
      '--output-dir',
      './out',
      '--template',
      '合同',
      '--vars-csv',
      './vars.csv',
    ])
    expect(batchRes.mode).toBe('batch')
    expect(batchRes.varsCsv).toBe('./vars.csv')
  })

  it('批量核验导出 CSV 与 HTML 包含统计与明细', () => {
    const reports: PdfVerifyReport[] = [
      {
        filePath: 'C:/a.pdf',
        fileName: 'a.pdf',
        fileSize: 1024,
        fileSha256: 'abc123def4567890',
        signatures: [
          {
            signerCN: '测试公司',
            issuerCN: '测试CA',
            validFrom: '2026-01-01T00:00:00Z',
            validTo: '2029-01-01T00:00:00Z',
            integrityValid: true,
            coversWholeDocument: true,
            certNotExpired: true,
            isSelfSigned: false,
          },
        ],
        matchedAuditRecords: [],
        overallStatus: 'verified',
        summary: '完整有效',
      },
      {
        filePath: 'C:/b.pdf',
        fileName: 'b.pdf',
        fileSize: 2048,
        fileSha256: '9999888877776666',
        signatures: [],
        matchedAuditRecords: [],
        overallStatus: 'unsigned',
        summary: '无签名',
      },
    ]
    const csv = buildBatchVerifyCsv(reports)
    expect(csv).toContain('a.pdf')
    expect(csv).toContain('测试公司')
    expect(csv).toContain('b.pdf')

    const html = buildBatchVerifyHtml(reports, new Date('2026-12-26T00:00:00Z'))
    expect(html).toContain('批量电子签章核验汇总报告')
    expect(html).toContain('a.pdf')
    expect(html).toContain('b.pdf')
  })
})

describe('FEAT-69: Store updateSelectedStampPageRule', () => {
  beforeEach(() => {
    useStampStore.setState({
      pageStamps: {
        0: [
          {
            id: 'st-1',
            stampConfigId: 'cfg-1',
            position: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0, pageIndex: 0 },
          },
        ],
      },
      selectedPlacedStampId: 'st-1',
      selectedPlacedStampIds: ['st-1'],
      past: [],
      future: [],
    })
  })

  it('可设置、修改并清除选中印章的 pageRule，且计入撤销栈', () => {
    const store = useStampStore.getState()
    store.updateSelectedStampPageRule({ type: 'last' })
    expect(useStampStore.getState().pageStamps[0][0].pageRule).toEqual({ type: 'last' })
    expect(useStampStore.getState().past.length).toBe(1)

    store.updateSelectedStampPageRule({ type: 'range', start: 2, end: 5 })
    expect(useStampStore.getState().pageStamps[0][0].pageRule).toEqual({ type: 'range', start: 2, end: 5 })

    store.updateSelectedStampPageRule(undefined)
    expect(useStampStore.getState().pageStamps[0][0].pageRule).toBeUndefined()
  })
})
