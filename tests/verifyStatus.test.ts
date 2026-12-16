import { describe, it, expect } from 'vitest'
import { evaluateVerifyStatus, type PdfSignatureEntry } from '../src/core/verifyStatus'
import type { AuditRecord } from '../src/core/auditExport'

const baseSig: PdfSignatureEntry = {
  signerCN: '测试公司',
  issuerCN: 'Authority CA',
  validFrom: '2026-01-01T00:00:00Z',
  validTo: '2029-01-01T00:00:00Z',
  integrityValid: true,
  coversWholeDocument: true,
  certNotExpired: true,
  isSelfSigned: false,
}

const dummyAudit: AuditRecord = {
  id: 'aud_1',
  timestamp: Date.now(),
  source: 'single',
  sourceFileName: 'a.pdf',
  sourceFilePath: '/a.pdf',
  outputPath: '/a_out.pdf',
  pageCount: 2,
  stampNames: ['公章'],
  status: 'success',
}

describe('verifyStatus (FEAT-32)', () => {
  it('权威证书完整有效签名返回 verified', () => {
    expect(evaluateVerifyStatus([baseSig], []).overallStatus).toBe('verified')
  })

  it('任一签名摘要校验失败立即返回 tampered', () => {
    expect(
      evaluateVerifyStatus([baseSig, { ...baseSig, integrityValid: false }], [dummyAudit]).overallStatus
    ).toBe('tampered')
  })

  it('自签名证书完整有效返回 warning', () => {
    const res = evaluateVerifyStatus([{ ...baseSig, isSelfSigned: true }], [])
    expect(res.overallStatus).toBe('warning')
    expect(res.summary).toContain('自签名')
  })

  it('无签名但命中本地台账返回 warning；均无则返回 unsigned', () => {
    expect(evaluateVerifyStatus([], [dummyAudit]).overallStatus).toBe('warning')
    expect(evaluateVerifyStatus([], []).overallStatus).toBe('unsigned')
  })
})
