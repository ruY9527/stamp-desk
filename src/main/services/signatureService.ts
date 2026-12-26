/**
 * 数字签名服务（FEAT-14）——纯 JS 实现，无原生编译依赖
 * 依赖：node-forge（解析 P12/PFX）+ @signpdf/signpdf + @signpdf/signer-p12
 *      + @signpdf/placeholder-pdf-lib（借助已 external 的 pdf-lib 插入签名占位符）
 *
 * 密码仅存在于内存参数中，不写日志、不落盘、不进入模板。
 */
import fs from 'fs/promises'
import path from 'path'
import { createHash, createVerify, randomBytes } from 'crypto'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'
import { SignPdf } from '@signpdf/signpdf'
import { P12Signer } from '@signpdf/signer-p12'
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import type { CertInfo, SignPdfParams, GenerateCertParams, PdfSignatureEntry, PdfVerifyReport } from '../../types'
import { evaluateVerifyStatus } from '../../core/verifyStatus'
import { findAuditBySha256 } from './auditService'
import { loadTrustedCerts } from './storageService'

/** node-forge 运行时要求 valueTagClass 为 asn1.Type.UTF8（@types/node-forge 类型声明为 asn1.Class） */
const ASN1_UTF8_TAG = forge.asn1.Type.UTF8 as unknown as forge.asn1.Class

/** 从 forge 证书 DN 中读取指定 OID 字段（CN=2.5.4.3，O=2.5.4.10），正确解码 UTF-8 */
function dnField(dn: forge.pki.CertificateField[] | undefined, oid: string): string {
  if (!dn) return ''
  const field = dn.find((f) => f.type === oid || f.shortName === (oid === '2.5.4.3' ? 'CN' : 'O'))
  if (!field || field.value == null) return ''
  const raw = String(field.value)
  if (field.valueTagClass === ASN1_UTF8_TAG) {
    return Buffer.from(raw, 'binary').toString('utf8')
  }
  return raw
}

/** 构造带 UTF-8 编码标签的 X.509 DN 属性，防止中文主体名破坏 PKCS#12 MAC */
function utf8DnAttr(name: string, value: string): forge.pki.CertificateField {
  return {
    name,
    value,
    valueTagClass: ASN1_UTF8_TAG,
  }
}

/** 解码 PDF 字符串（支持普通括号字符串与 UTF-16BE 十六进制串 <FEFF...>） */
function decodePdfString(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    const hex = trimmed.slice(1, -1).replace(/\s+/g, '')
    const buf = Buffer.from(hex, 'hex')
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      const payload = Buffer.from(buf.subarray(2))
      if (payload.length % 2 === 0) {
        payload.swap16()
        return payload.toString('utf16le')
      }
    }
    return buf.toString('utf8')
  }
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\([()\\])/g, '$1')
  }
  return trimmed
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
      reason: params.reason?.trim() || 'StampDesk 电子盖章',
      contactInfo: params.contactInfo?.trim() || '',
      name: certInfo.subjectCN,
      location: params.location?.trim() || 'StampDesk',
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
  // 生成 16 字节正整数序列号（最高位清零，确保 ASN.1 INTEGER 非负且定长偶数 hex）
  const serialBuf = randomBytes(16)
  serialBuf[0] &= 0x7f
  if (serialBuf[0] === 0) serialBuf[0] = 0x01
  cert.serialNumber = serialBuf.toString('hex')
  const now = new Date()
  cert.validity.notBefore = now
  cert.validity.notAfter = new Date(
    now.getFullYear() + validYears,
    now.getMonth(),
    now.getDate()
  )

  const attrs: forge.pki.CertificateField[] = [
    utf8DnAttr('commonName', cn),
    { name: 'countryName', value: (params.country || 'CN').trim().slice(0, 2).toUpperCase() },
  ]
  if (params.organization?.trim()) {
    attrs.push(utf8DnAttr('organizationName', params.organization.trim()))
  }
  if (params.organizationalUnit?.trim()) {
    attrs.push(utf8DnAttr('organizationalUnitName', params.organizationalUnit.trim()))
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
    if (b0 < 0 || b1 <= 0 || b2 < b0 + b1 || b2 + b3 > pdfBuf.length) continue

    // /Contents 的尖括号区间恰好位于 ByteRange 两段之间：[b0 + b1, b2)
    const sliceStr = latin.slice(b0 + b1, b2).trim()
    const hexMatch = sliceStr.match(/^<([0-9a-fA-F\s]+)>$/)
    if (!hexMatch) continue
    const contentsHex = hexMatch[1].replace(/\s+/g, '')

    // 同时搜索 /ByteRange 前后与 /Contents 结束（b2）之后的签名词典区域读取 /Reason（兼容括号与 UTF-16BE <FEFF...>）
    const beforeWindow = latin.slice(Math.max(0, match.index - 600), Math.min(latin.length, match.index + 600))
    const afterWindow = latin.slice(b2, Math.min(latin.length, b2 + 1200))
    const searchStr = `${beforeWindow}\n${afterWindow}`
    const reasonMatch = searchStr.match(/\/Reason\s*(\((?:\\.|[^)])*\)|<[0-9a-fA-F\s]+>)/)
    results.push({
      byteRange: [b0, b1, b2, b3],
      contentsHex,
      reason: reasonMatch ? decodePdfString(reasonMatch[1]) : undefined,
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

/** 根据 OID 映射 Node crypto 哈希算法名，未知 OID 返回 null（绝不静默回退） */
function oidToHashAlgo(oid: string): string | null {
  switch (oid) {
    case '1.3.14.3.2.26': return 'sha1'
    case '2.16.840.1.101.3.4.2.1': return 'sha256'
    case '2.16.840.1.101.3.4.2.2': return 'sha384'
    case '2.16.840.1.101.3.4.2.3': return 'sha512'
    default: return null
  }
}

/** 归一化十六进制序列号（去前导零、转小写） */
function normalizeSerialHex(hex: string): string {
  return hex.toLowerCase().replace(/^0+/, '') || '0'
}

/** 从证书列表中按 SignerInfo 序列号精准查找签名者证书 */
function findSignerCertificate(
  certificates: forge.pki.Certificate[] | undefined,
  rawSerialBinary: string | undefined
): forge.pki.Certificate | undefined {
  if (!certificates || certificates.length === 0) return undefined
  if (rawSerialBinary) {
    const target = normalizeSerialHex(Buffer.from(rawSerialBinary, 'binary').toString('hex'))
    const matched = certificates.find((c) => normalizeSerialHex(c.serialNumber || '') === target)
    if (matched) return matched
  }
  return certificates[0]
}

/** 判定证书是否自签名（DN 哈希一致且可自验证签发签名） */
function checkIsSelfSigned(cert: forge.pki.Certificate | undefined): boolean {
  if (!cert) return false
  if (cert.subject?.hash && cert.issuer?.hash && cert.subject.hash !== cert.issuer.hash) {
    return false
  }
  try {
    return cert.verify(cert)
  } catch {
    return false
  }
}

/**
 * 【FEAT-32】一键核验 PDF 数字签名（PKCS#7 ByteRange 摘要 + 公钥密码学验签）+ 本地签章台账溯源
 */
export async function verifyPdfSignatures(filePath: string): Promise<PdfVerifyReport> {
  const pdfBuf = await fs.readFile(filePath)
  const fileSha256 = createHash('sha256').update(pdfBuf).digest('hex')
  const blocks = extractPdfSignatureBlocks(pdfBuf)
  const signatures: PdfSignatureEntry[] = []
  const now = Date.now()
  const trustedList = await loadTrustedCerts().catch(() => [])
  const trustedFingerprints = new Set(trustedList.map((c) => c.fingerprintSha256.toLowerCase()))

  for (const blk of blocks) {
    const [b0, b1, b2, b3] = blk.byteRange
    const signedData = Buffer.concat([pdfBuf.subarray(b0, b0 + b1), pdfBuf.subarray(b2, b2 + b3)])
    const coversWholeDocument = b0 === 0 && b2 + b3 >= pdfBuf.length - 4

    try {
      const rawDer = stripDerTrailingZeros(Buffer.from(blk.contentsHex, 'hex'))
      const asn1 = forge.asn1.fromDer(forge.util.createBuffer(rawDer.toString('binary')))
      const p7 = forge.pkcs7.messageFromAsn1(asn1) as unknown as {
        certificates?: forge.pki.Certificate[]
        rawCapture?: {
          serial?: string
          digestAlgorithm?: string
          signature?: string
          authenticatedAttributes?: forge.asn1.Asn1[]
        }
      }
      const cert = findSignerCertificate(p7.certificates, p7.rawCapture?.serial)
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
      const isSelfSigned = checkIsSelfSigned(cert)

      let digestValid = false
      let cryptoSigValid = false
      let signingTime: string | undefined
      const digestOid = p7.rawCapture?.digestAlgorithm
        ? forge.asn1.derToOid(p7.rawCapture.digestAlgorithm)
        : ''
      const algo = oidToHashAlgo(digestOid)
      const sigRaw = p7.rawCapture?.signature
      const attrs = p7.rawCapture?.authenticatedAttributes || []

      if (algo && cert && sigRaw) {
        const pubKeyPem = forge.pki.publicKeyToPem(cert.publicKey)
        const sigBuf = Buffer.from(sigRaw, 'binary')

        if (attrs.length > 0) {
          const actualDigest = createHash(algo).update(signedData).digest('hex')
          for (const attr of attrs) {
            const vals = attr?.value as Array<{ value?: unknown; type?: number }> | undefined
            if (!vals || vals.length < 2) continue
            const attrOid = forge.asn1.derToOid(String(vals[0].value ?? ''))
            const setVal = vals[1]?.value as Array<{ value?: unknown; type?: number }> | undefined
            const innerNode = setVal?.[0]
            const inner = innerNode?.value
            if (attrOid === '1.2.840.113549.1.9.4' && typeof inner === 'string') {
              const embeddedHex = Buffer.from(inner, 'binary').toString('hex')
              digestValid = embeddedHex.toLowerCase() === actualDigest.toLowerCase()
            } else if (attrOid === '1.2.840.113549.1.9.5' && typeof inner === 'string') {
              try {
                const dt =
                  innerNode?.type === forge.asn1.Type.GENERALIZEDTIME
                    ? forge.asn1.generalizedTimeToDate(inner)
                    : forge.asn1.utcTimeToDate(inner)
                signingTime = dt.toISOString()
              } catch {
                signingTime = inner
              }
            }
          }

          // 按 RFC 5652 §5.4：将 authenticatedAttributes 的隐式 [0] 替换为 SET (0x31) 重新 DER 编码，
          // 再用签名者公钥严格验证 encryptedDigest，杜绝伪造 messageDigest 绕过核验
          if (digestValid) {
            const attrSet = forge.asn1.create(
              forge.asn1.Class.UNIVERSAL,
              forge.asn1.Type.SET,
              true,
              attrs
            )
            const attrDer = Buffer.from(forge.asn1.toDer(attrSet).getBytes(), 'binary')
            cryptoSigValid = createVerify(algo).update(attrDer).verify(pubKeyPem, sigBuf)
          }
        } else {
          // 兼容无 authenticatedAttributes 的裸 PKCS#7 签名：直接对 signedData 验签
          digestValid = true
          cryptoSigValid = createVerify(algo).update(signedData).verify(pubKeyPem, sigBuf)
        }
      }

      // b0 必须从文档头部 0 开始才算完整受保护；且摘要与密码学公钥验签必须同时通过
      const integrityValid = b0 === 0 && digestValid && cryptoSigValid
      let certFingerprintSha256: string | undefined
      if (cert) {
        try {
          const certDer = Buffer.from(
            forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),
            'binary'
          )
          certFingerprintSha256 = createHash('sha256').update(certDer).digest('hex')
        } catch {
          certFingerprintSha256 = undefined
        }
      }
      const isTrustedByLocalStore = Boolean(
        certFingerprintSha256 && trustedFingerprints.has(certFingerprintSha256.toLowerCase())
      )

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
        ...(certFingerprintSha256 ? { certFingerprintSha256 } : {}),
        ...(isTrustedByLocalStore ? { isTrustedByLocalStore: true } : {}),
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
