/**
 * 数字签名服务（FEAT-14）——纯 JS 实现，无原生编译依赖
 * 依赖：node-forge（解析 P12/PFX）+ @signpdf/signpdf + @signpdf/signer-p12
 *      + @signpdf/placeholder-pdf-lib（借助已 external 的 pdf-lib 插入签名占位符）
 *
 * 密码仅存在于内存参数中，不写日志、不落盘、不进入模板。
 */
import fs from 'fs/promises'
import path from 'path'
import { createHash } from 'crypto'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'
import { SignPdf } from '@signpdf/signpdf'
import { P12Signer } from '@signpdf/signer-p12'
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import type { CertInfo, SignPdfParams, GenerateCertParams, PdfSignatureEntry, PdfVerifyReport } from '../../types'
import { evaluateVerifyStatus } from '../../core/verifyStatus'
import { findAuditBySha256 } from './auditService'

/** 从 forge 证书 DN 中读取指定 OID 字段（CN=2.5.4.3，O=2.5.4.10） */
function dnField(dn: forge.pki.CertificateField[] | undefined, oid: string): string {
  if (!dn) return ''
  const field = dn.find((f) => f.type === oid || f.shortName === (oid === '2.5.4.3' ? 'CN' : 'O'))
  if (!field) return ''
  return String(field.value ?? '')
}

/**
 * 验证证书密码并读取主体信息
 * @param certPath P12/PFX 文件路径
 * @param password 证书密码（仅内存）
 */
export async function verifyCert(certPath: string, password: string): Promise<CertInfo> {
  let fileBytes: Buffer
  try {
    fileBytes = await fs.readFile(certPath)
  } catch {
    throw new Error('证书文件读取失败，请检查文件路径')
  }

  try {
    // Buffer → forge 二进制字符串
    const der = forge.util.createBuffer(fileBytes.toString('binary')).bytes()
    const asn1 = forge.asn1.fromDer(der)
    // 空密码也允许（部分自签名证书无密码）
    const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password || '')
    const bags = p12.getBags({ bagType: forge.pki.oids.certBag })
    const certBags = bags[forge.pki.oids.certBag] || []
    const cert = certBags.find((b) => b.cert)?.cert
    if (!cert) throw new Error('证书中未找到可用的 X.509 证书')

    const subjectCN = dnField(cert.subject?.attributes, '2.5.4.3')
      || dnField(cert.subject?.attributes, '2.5.4.10')
    const issuerCN = dnField(cert.issuer?.attributes, '2.5.4.3')
      || dnField(cert.issuer?.attributes, '2.5.4.10')

    return {
      subjectCN: subjectCN || '未知主体',
      issuerCN: issuerCN || '未知颁发机构',
      validFrom: cert.validity.notBefore.toISOString(),
      validTo: cert.validity.notAfter.toISOString(),
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/password|mac|invalid|decrypt/i.test(message)) {
      throw new Error('证书密码错误或证书已损坏')
    }
    throw new Error(`证书解析失败：${message}`)
  }
}

/**
 * 对已盖章 PDF 附加 P12/PFX 数字签名（PKCS#7 detached）
 * 流程：pdf-lib 加载 → 插入签名占位符 → 序列化 → P12Signer 签名 → 写回签名字节。
 */
export async function signPdf(params: SignPdfParams): Promise<Uint8Array> {
  const { pdfBytes, certPath, password } = params
  let certBuf: Buffer
  try {
    certBuf = await fs.readFile(certPath)
  } catch {
    throw new Error('证书文件读取失败，请检查文件路径')
  }

  try {
    // 1) 用 pdf-lib 插入签名占位符（byteRange 与 /Contents 预留空间）
    const pdfDoc = await PDFDocument.load(pdfBytes)
    const firstPage = pdfDoc.getPages()[0]
    const certInfo = await verifyCert(certPath, password)
    pdflibAddPlaceholder({
      pdfDoc,
      pdfPage: firstPage,
      reason: 'StampDesk 电子盖章',
      contactInfo: '',
      name: certInfo.subjectCN,
      location: 'StampDesk',
      signingTime: new Date(),
    })
    const withPlaceholder = await pdfDoc.save()

    // 2) 用 P12Signer 生成 PKCS#7 签名并写入占位符
    const signer = new P12Signer(certBuf, { passphrase: password || '' })
    const signerInstance = new SignPdf()
    const signed = await signerInstance.sign(Buffer.from(withPlaceholder), signer)
    return new Uint8Array(signed)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/password|mac|invalid|decrypt/i.test(message)) {
      throw new Error('证书密码错误或证书已损坏')
    }
    throw new Error(`数字签名失败：${message}`)
  }
}

/**
 * 【FEAT-31】使用 node-forge 纯 JS 生成自签名 X.509 v3 证书并打包为标准 PKCS#12 (.p12) Buffer
 * 零原生依赖，密码仅用于加密导出字节流，不写日志不落盘。
 */
export async function generateSelfSignedCert(params: GenerateCertParams): Promise<Buffer> {
  const cn = (params.commonName || '').trim()
  if (!cn) throw new Error('请填写证书主体名称（姓名或企业名称）')
  const keySize = params.keySize === 4096 ? 4096 : 2048
  const validYears = Math.max(1, Math.min(10, Math.round(params.validYears || 3)))

  const keys = await new Promise<forge.pki.rsa.KeyPair>((resolve, reject) => {
    forge.pki.rsa.generateKeyPair({ bits: keySize, workers: -1 }, (err, kp) => {
      if (err) reject(err)
      else resolve(kp)
    })
  })

  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = Date.now().toString(16) + Math.floor(Math.random() * 1e6).toString(16)
  const now = new Date()
  cert.validity.notBefore = now
  cert.validity.notAfter = new Date(
    now.getFullYear() + validYears,
    now.getMonth(),
    now.getDate()
  )

  const attrs: forge.pki.CertificateField[] = [
    { name: 'commonName', value: cn },
    { name: 'countryName', value: (params.country || 'CN').trim().slice(0, 2).toUpperCase() },
  ]
  if (params.organization?.trim()) {
    attrs.push({ name: 'organizationName', value: params.organization.trim() })
  }
  if (params.organizationalUnit?.trim()) {
    attrs.push({ name: 'organizationalUnitName', value: params.organizationalUnit.trim() })
  }
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
  ])
  cert.sign(keys.privateKey, forge.md.sha256.create())

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], params.password || '', {
    algorithm: '3des',
    friendlyName: cn,
  })
  const derBytes = forge.asn1.toDer(p12Asn1).getBytes()
  return Buffer.from(derBytes, 'binary')
}

/** 从 PDF 二进制中提取所有 /ByteRange + /Contents 签名块 */
function extractPdfSignatureBlocks(pdfBuf: Buffer): Array<{
  byteRange: [number, number, number, number]
  contentsHex: string
  reason?: string
}> {
  const latin = pdfBuf.toString('latin1')
  const results: Array<{
    byteRange: [number, number, number, number]
    contentsHex: string
    reason?: string
  }> = []

  const brRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g
  let match: RegExpExecArray | null
  while ((match = brRegex.exec(latin)) !== null) {
    const b0 = Number(match[1])
    const b1 = Number(match[2])
    const b2 = Number(match[3])
    const b3 = Number(match[4])
    if (b1 <= 0 || b2 < b0 + b1 || b2 + b3 > pdfBuf.length) continue

    // /Contents 的尖括号区间恰好位于 ByteRange 两段之间：[b0 + b1, b2)
    const sliceStr = latin.slice(b0 + b1, b2).trim()
    const hexMatch = sliceStr.match(/^<([0-9a-fA-F\s]+)>$/)
    if (!hexMatch) continue
    const contentsHex = hexMatch[1].replace(/\s+/g, '')

    // 附近区域尝试读取 /Reason
    const windowStr = latin.slice(Math.max(0, match.index - 400), Math.min(latin.length, match.index + 600))
    const reasonMatch = windowStr.match(/\/Reason\s*\(([^)]*)\)/)
    results.push({
      byteRange: [b0, b1, b2, b3],
      contentsHex,
      reason: reasonMatch ? reasonMatch[1] : undefined,
    })
  }
  return results
}

/** 去除 PKCS#7 DER 尾部 0x00 填充字节 */
function stripDerTrailingZeros(buf: Buffer): Buffer {
  // DER SEQUENCE 头部（0x30）记录了精确长度，直接按 ASN.1 长度截取最安全
  if (buf.length >= 2 && buf[0] === 0x30) {
    const lenByte = buf[1]
    if ((lenByte & 0x80) === 0) {
      return buf.subarray(0, 2 + lenByte)
    }
    const numOctets = lenByte & 0x7f
    if (numOctets > 0 && numOctets <= 4 && buf.length >= 2 + numOctets) {
      let bodyLen = 0
      for (let i = 0; i < numOctets; i++) {
        bodyLen = (bodyLen << 8) | buf[2 + i]
      }
      const totalLen = 2 + numOctets + bodyLen
      if (totalLen <= buf.length) return buf.subarray(0, totalLen)
    }
  }
  let end = buf.length
  while (end > 0 && buf[end - 1] === 0) end--
  return buf.subarray(0, end)
}

/** 根据 OID 映射 Node crypto 哈希算法名 */
function oidToHashAlgo(oid: string): string {
  switch (oid) {
    case '1.3.14.3.2.26': return 'sha1'
    case '2.16.840.1.101.3.4.2.1': return 'sha256'
    case '2.16.840.1.101.3.4.2.2': return 'sha384'
    case '2.16.840.1.101.3.4.2.3': return 'sha512'
    default: return 'sha256'
  }
}

/**
 * 【FEAT-32】一键核验 PDF 数字签名（PKCS#7 ByteRange 摘要校验）+ 本地签章台账溯源
 */
export async function verifyPdfSignatures(filePath: string): Promise<PdfVerifyReport> {
  const pdfBuf = await fs.readFile(filePath)
  const fileSha256 = createHash('sha256').update(pdfBuf).digest('hex')
  const blocks = extractPdfSignatureBlocks(pdfBuf)
  const signatures: PdfSignatureEntry[] = []
  const now = Date.now()

  for (const blk of blocks) {
    const [b0, b1, b2, b3] = blk.byteRange
    const signedData = Buffer.concat([pdfBuf.subarray(b0, b0 + b1), pdfBuf.subarray(b2, b2 + b3)])
    const coversWholeDocument = b2 + b3 >= pdfBuf.length - 4

    try {
      const rawDer = stripDerTrailingZeros(Buffer.from(blk.contentsHex, 'hex'))
      const asn1 = forge.asn1.fromDer(forge.util.createBuffer(rawDer.toString('binary')))
      const p7 = forge.pkcs7.messageFromAsn1(asn1) as unknown as {
        certificates?: forge.pki.Certificate[]
        rawCapture?: {
          digestAlgorithm?: string
          authenticatedAttributes?: Array<{ value?: unknown[] }>
        }
      }
      const cert = p7.certificates?.[0]
      const subjectCN = cert
        ? dnField(cert.subject?.attributes, '2.5.4.3') || dnField(cert.subject?.attributes, '2.5.4.10')
        : '未知主体'
      const issuerCN = cert
        ? dnField(cert.issuer?.attributes, '2.5.4.3') || dnField(cert.issuer?.attributes, '2.5.4.10')
        : '未知颁发机构'
      const validFrom = cert ? cert.validity.notBefore.toISOString() : ''
      const validTo = cert ? cert.validity.notAfter.toISOString() : ''
      const certNotExpired = cert
        ? now >= cert.validity.notBefore.getTime() && now <= cert.validity.notAfter.getTime()
        : false
      const isSelfSigned = subjectCN === issuerCN

      // 提取 authenticatedAttributes 中的 messageDigest (1.2.840.113549.1.9.4) 与 signingTime (1.2.840.113549.1.9.5)
      let integrityValid = false
      let signingTime: string | undefined
      const digestOid = p7.rawCapture?.digestAlgorithm
        ? forge.asn1.derToOid(p7.rawCapture.digestAlgorithm)
        : '2.16.840.1.101.3.4.2.1'
      const algo = oidToHashAlgo(digestOid)
      const actualDigest = createHash(algo).update(signedData).digest('hex')

      const attrs = p7.rawCapture?.authenticatedAttributes || []
      for (const attr of attrs) {
        const vals = attr?.value as Array<{ value?: unknown }> | undefined
        if (!vals || vals.length < 2) continue
        const attrOid = forge.asn1.derToOid(String(vals[0].value ?? ''))
        const setVal = vals[1]?.value as Array<{ value?: unknown }> | undefined
        const inner = setVal?.[0]?.value
        if (attrOid === '1.2.840.113549.1.9.4' && typeof inner === 'string') {
          const embeddedHex = Buffer.from(inner, 'binary').toString('hex')
          integrityValid = embeddedHex.toLowerCase() === actualDigest.toLowerCase()
        } else if (attrOid === '1.2.840.113549.1.9.5' && typeof inner === 'string') {
          try {
            const dt = forge.asn1.utcTimeToDate(inner)
            signingTime = dt.toISOString()
          } catch {
            signingTime = inner
          }
        }
      }

      signatures.push({
        signerCN: subjectCN || '未知主体',
        issuerCN: issuerCN || '未知颁发机构',
        validFrom,
        validTo,
        signingTime,
        reason: blk.reason,
        integrityValid,
        coversWholeDocument,
        certNotExpired,
        isSelfSigned,
      })
    } catch {
      signatures.push({
        signerCN: '签名结构损坏或无法解析',
        issuerCN: '-',
        validFrom: '',
        validTo: '',
        reason: blk.reason,
        integrityValid: false,
        coversWholeDocument,
        certNotExpired: false,
        isSelfSigned: false,
      })
    }
  }

  const matchedAuditRecords = await findAuditBySha256(fileSha256)
  const { overallStatus, summary } = evaluateVerifyStatus(signatures, matchedAuditRecords)

  return {
    filePath,
    fileName: path.basename(filePath),
    fileSize: pdfBuf.length,
    fileSha256,
    signatures,
    matchedAuditRecords,
    overallStatus,
    summary,
  }
}
