import { describe, it, expect, vi } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { PDFDocument } from 'pdf-lib'

const trustedStoreMock: Array<{
  fingerprintSha256: string
  subjectCN: string
  issuerCN: string
  addedAt: number
}> = []

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  nativeImage: {},
}))

vi.mock('../src/main/services/auditService', () => ({
  findAuditBySha256: vi.fn(async () => []),
}))

vi.mock('../src/main/services/storageService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/services/storageService')>()
  return {
    ...actual,
    loadTrustedCerts: vi.fn(async () => [...trustedStoreMock]),
  }
})

import {
  DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC,
  resolveDynamicStampText,
  dynamicStampBadge,
  isDynamicPageNumberStamp,
} from '../src/core/dynamicStamp'
import {
  normalizedPosToMm,
  mmPosToNormalized,
  computeAnchorPosition,
  snapToGridMm,
  mmToNormalized,
} from '../src/core/pdfMath'
import { evaluateVerifyStatus, buildVerifyReportHtml } from '../src/core/verifyStatus'
import { parseCliArgs, hasCliFlag } from '../src/core/cliArgs'
import { generateSelfSignedCert, signPdf, verifyPdfSignatures } from '../src/main/services/signatureService'
import { stampPdfBytes } from '../src/main/services/pdfService'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('v1.6.0 FEAT-49：动态页码章纯函数与文本求值', () => {
  it('按页索引、起始号与 skipFirst 正确格式化页码并识别徽标', () => {
    expect(isDynamicPageNumberStamp(DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC)).toBe(true)
    expect(dynamicStampBadge(DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC)).toBe('动态页码')

    const spec = { ...DEFAULT_DYNAMIC_PAGE_NUMBER_SPEC, startAt: 1, skipFirst: true }
    expect(resolveDynamicStampText(spec, 0, new Date(), undefined, { pageIndex: 0, totalPages: 5 })).toBe('')
    expect(resolveDynamicStampText(spec, 0, new Date(), undefined, { pageIndex: 1, totalPages: 5 })).toBe(
      '第 2 页 / 共 5 页'
    )
  })
})

describe('v1.6.0 FEAT-53：毫米级物理坐标、9 宫格锚点与网格吸附', () => {
  const A4_W_PT = 595.28
  const A4_H_PT = 841.89
  const sizeNorm = {
    width: mmToNormalized(40, A4_W_PT),
    height: mmToNormalized(40, A4_H_PT),
  }

  it('左上边距与右下边距毫米坐标双向换算精确收敛', () => {
    const posTL = mmPosToNormalized({ xMm: 25, yMm: 30 }, sizeNorm, A4_W_PT, A4_H_PT, 'top-left')
    const backTL = normalizedPosToMm({ ...posTL, ...sizeNorm }, A4_W_PT, A4_H_PT, 'top-left')
    expect(backTL.xMm).toBeCloseTo(25, 2)
    expect(backTL.yMm).toBeCloseTo(30, 2)

    const posBR = mmPosToNormalized({ xMm: 20, yMm: 35 }, sizeNorm, A4_W_PT, A4_H_PT, 'bottom-right')
    const backBR = normalizedPosToMm({ ...posBR, ...sizeNorm }, A4_W_PT, A4_H_PT, 'bottom-right')
    expect(backBR.xMm).toBeCloseTo(20, 2)
    expect(backBR.yMm).toBeCloseTo(35, 2)
  })

  it('9 宫格锚点在右下角、正中央、左上角均落于预期毫米位置', () => {
    const br = computeAnchorPosition('bottom-right', sizeNorm, A4_W_PT, A4_H_PT, 18)
    const brMm = normalizedPosToMm({ ...br, ...sizeNorm }, A4_W_PT, A4_H_PT, 'bottom-right')
    expect(brMm.xMm).toBeCloseTo(18, 2)
    expect(brMm.yMm).toBeCloseTo(18, 2)

    const center = computeAnchorPosition('center', sizeNorm, A4_W_PT, A4_H_PT, 18)
    expect(center.x + sizeNorm.width / 2).toBeCloseTo(0.5, 4)
    expect(center.y + sizeNorm.height / 2).toBeCloseTo(0.5, 4)
  })

  it('snapToGridMm 按步长吸附并容错非法输入', () => {
    expect(snapToGridMm(17.4, 5)).toBe(15)
    expect(snapToGridMm(17.6, 5)).toBe(20)
    expect(snapToGridMm(12, 0)).toBe(12)
  })
})

describe('v1.6.0 FEAT-55：本机信任证书白名单与核验报告 HTML 导出', () => {
  it('命中本机信任白名单的自签名证书综合结论升级为 verified', () => {
    const baseSig = {
      signerCN: '测试集团内网CA',
      issuerCN: '测试集团内网CA',
      validFrom: '2025-01-01T00:00:00.000Z',
      validTo: '2030-01-01T00:00:00.000Z',
      integrityValid: true,
      coversWholeDocument: true,
      certNotExpired: true,
      isSelfSigned: true,
      certFingerprintSha256: 'abc123',
    }
    expect(evaluateVerifyStatus([baseSig], []).overallStatus).toBe('warning')
    const trustedRes = evaluateVerifyStatus([{ ...baseSig, isTrustedByLocalStore: true }], [])
    expect(trustedRes.overallStatus).toBe('verified')
    expect(trustedRes.summary).toContain('本机信任证书')
  })

  it('buildVerifyReportHtml 正确渲染明细并转义恶意脚本标签', () => {
    const html = buildVerifyReportHtml({
      filePath: '/tmp/<script>alert(1)</script>.pdf',
      fileName: '<script>alert(1)</script>.pdf',
      fileSize: 12345,
      fileSha256: 'deadbeef',
      signatures: [],
      matchedAuditRecords: [],
      overallStatus: 'unsigned',
      summary: '未签名',
    })
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('StampDesk 电子签章与文档核验报告')
  })

  it('自定义签名原因与本机受信任指纹白名单端到端贯通', async () => {
    trustedStoreMock.length = 0
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stampdesk-v160-'))
    const certPath = path.join(tmpDir, 'trust.p12')
    const pdfPath = path.join(tmpDir, 'signed.pdf')
    try {
      const p12 = await generateSelfSignedCert({
        commonName: '内网测试证书',
        validYears: 1,
        keySize: 2048,
        password: 'pw1',
      })
      await fs.writeFile(certPath, p12)

      const doc = await PDFDocument.create()
      doc.addPage([400, 400])
      const signed = await signPdf({
        pdfBytes: await doc.save(),
        certPath,
        password: 'pw1',
        reason: '财务审批专用章',
        location: '北京总部',
      })
      await fs.writeFile(pdfPath, signed)

      const firstReport = await verifyPdfSignatures(pdfPath)
      expect(firstReport.overallStatus).toBe('warning')
      expect(firstReport.signatures[0].reason).toBe('财务审批专用章')
      const fp = firstReport.signatures[0].certFingerprintSha256
      expect(fp).toMatch(/^[0-9a-f]{64}$/)

      // 将该证书加入本机受信任白名单后再次核验 -> 升级为 verified
      trustedStoreMock.push({
        fingerprintSha256: fp!,
        subjectCN: '内网测试证书',
        issuerCN: '内网测试证书',
        addedAt: Date.now(),
      })
      const trustedReport = await verifyPdfSignatures(pdfPath)
      expect(trustedReport.overallStatus).toBe('verified')
      expect(trustedReport.signatures[0].isTrustedByLocalStore).toBe(true)
    } finally {
      trustedStoreMock.length = 0
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }, 15000)
})

describe('v1.6.0 FEAT-52 / FEAT-57：图片居中水印与 CLI 扩展参数', () => {
  it('pdfService 支持图片水印的 tile 与 center 双布局模式', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([595, 842])
    const baseBytes = await doc.save()

    const tiled = await stampPdfBytes(baseBytes, [], [], {
      enabled: true,
      mode: 'image',
      layout: 'tile',
      text: '',
      fontSize: 40,
      color: '#000',
      opacity: 0.2,
      angle: -30,
      gapX: 200,
      gapY: 160,
      imageBase64: TINY_PNG_BASE64,
      imageScale: 0.2,
    })
    expect(tiled.byteLength).toBeGreaterThan(baseBytes.byteLength)

    const centered = await stampPdfBytes(baseBytes, [], [], {
      enabled: true,
      mode: 'image',
      layout: 'center',
      text: '',
      fontSize: 40,
      color: '#000',
      opacity: 0.25,
      angle: -20,
      gapX: 200,
      gapY: 160,
      imageBase64: TINY_PNG_BASE64,
      imageScale: 0.4,
    })
    expect(centered.byteLength).toBeGreaterThan(baseBytes.byteLength)
  })

  it('CLI 正确解析 --list-templates、--dry-run、--conflict 与签名原因/地点', () => {
    expect(hasCliFlag(['StampDesk', '--list-templates'])).toBe(true)
    const listRes = parseCliArgs(['StampDesk', '--list-templates', '--json'])
    expect(listRes.mode).toBe('list-templates')
    expect(listRes.json).toBe(true)

    const dryRes = parseCliArgs([
      'StampDesk',
      '--cli',
      '--dry-run',
      '--input-dir',
      './in',
      '--output-dir',
      './out',
      '--template',
      'tpl1',
      '--conflict',
      'skip',
      '--sign-reason',
      '批量归档',
      '--sign-location',
      '深圳',
    ])
    expect(dryRes.mode).toBe('batch')
    expect(dryRes.dryRun).toBe(true)
    expect(dryRes.conflictStrategy).toBe('skip')
    expect(dryRes.signReason).toBe('批量归档')
    expect(dryRes.signLocation).toBe('深圳')

    const badConflict = parseCliArgs([
      'StampDesk',
      '--cli',
      '--input',
      'a.pdf',
      '--output',
      'b.pdf',
      '--template',
      't',
      '--conflict',
      'invalid',
    ])
    expect(badConflict.mode).toBe('error')
  })
})
