import { describe, it, expect } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'
import { renderNamePattern } from '../src/core/pdfMath'
import { resolveSnap } from '../src/renderer/src/utils/alignment'
import { verifyCert, signPdf } from '../src/main/services/signatureService'

describe('回归测试：Bug 修复验证', () => {
  it('renderNamePattern 遇到含 $& / $1 的文件名不触发正则特殊替换', () => {
    const out = renderNamePattern('{name}_{index}', {
      name: '合同$&100$1',
      date: '2026-12-07',
      time: '200000',
      index: 3,
    })
    expect(out).toBe('合同$&100$1_3')
  })

  it('resolveSnap 右边缘与底边缘吸附时参考线落在真实对齐边上', () => {
    // 另一个印章左边缘在 x=300、上边缘在 y=200
    const others = [{ x: 300, y: 200, width: 80, height: 80 }]
    // 当前印章右边缘在 298（距 300 仅 2px），底边缘在 198（距 200 仅 2px）
    const res = resolveSnap({ x: 218, y: 118, width: 80, height: 80 }, others, 1000, 1000)
    expect(res.x).toBe(220)
    expect(res.y).toBe(120)
    expect(res.lines).toContainEqual({ axis: 'v', position: 300 })
    expect(res.lines).toContainEqual({ axis: 'h', position: 200 })
  })

  it('signatureService.verifyCert 与 signPdf 可正确解析 P12 证书主体并完成签名', async () => {
    const keys = forge.pki.rsa.generateKeyPair(1024)
    const cert = forge.pki.createCertificate()
    cert.publicKey = keys.publicKey
    cert.serialNumber = '01'
    cert.validity.notBefore = new Date(Date.now() - 60_000)
    cert.validity.notAfter = new Date(Date.now() + 86_400_000)
    cert.setSubject([{ name: 'commonName', value: 'StampDeskTest' }])
    cert.setIssuer([{ name: 'commonName', value: 'StampDeskCA' }])
    cert.sign(keys.privateKey)

    const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'secret123', {
      algorithm: '3des',
    })
    const p12Buf = Buffer.from(forge.asn1.toDer(p12Asn1).getBytes(), 'binary')
    const tmpCertPath = path.join(os.tmpdir(), `stampdesk-test-${Date.now()}.p12`)
    await fs.writeFile(tmpCertPath, p12Buf)

    try {
      const info = await verifyCert(tmpCertPath, 'secret123')
      expect(info.subjectCN).toBe('StampDeskTest')
      expect(info.issuerCN).toBe('StampDeskCA')

      const doc = await PDFDocument.create()
      doc.addPage([400, 400])
      const pdfBytes = await doc.save()
      const signed = await signPdf({ pdfBytes, certPath: tmpCertPath, password: 'secret123' })
      expect(signed.byteLength).toBeGreaterThan(pdfBytes.byteLength)
    } finally {
      await fs.unlink(tmpCertPath).catch(() => {})
    }
  })
})
