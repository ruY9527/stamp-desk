import { describe, it, expect } from 'vitest'
import { getPdfSecurityCapability, validateSecurityPolicy } from '../src/core/pdfSecurity'

describe('pdfSecurity (FEAT-46)', () => {
  it('reports zero-dependency engine capabilities honestly', () => {
    const cap = getPdfSecurityCapability()
    expect(cap.supportsDecryptOpen).toBe(true)
    expect(cap.supportsFlatten).toBe(true)
    expect(cap.supportsPkcs7Sign).toBe(true)
    expect(cap.supportsPasswordEncryptExport).toBe(false)
  })

  it('warns when requesting unsupported password encryption export', () => {
    const res = validateSecurityPolicy({ encryptOpen: true, flatten: true, flattenDpi: 200 })
    expect(res.ok).toBe(false)
    expect(res.warnings.length).toBeGreaterThan(0)
  })

  it('passes valid flatten + signing policy', () => {
    const res = validateSecurityPolicy({ flatten: true, flattenDpi: 200, signEnabled: true })
    expect(res.ok).toBe(true)
    expect(res.warnings).toHaveLength(0)
  })
})
