/**
 * 数字签名服务（FEAT-14）——纯 JS 实现，无原生编译依赖
 * 依赖：node-forge（解析 P12/PFX）+ @signpdf/signpdf + @signpdf/signer-p12
 *      + @signpdf/placeholder-pdf-lib（借助已 external 的 pdf-lib 插入签名占位符）
 *
 * 密码仅存在于内存参数中，不写日志、不落盘、不进入模板。
 */
import fs from 'fs/promises'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'
import { SignPdf } from '@signpdf/signpdf'
import { P12Signer } from '@signpdf/signer-p12'
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import type { CertInfo, SignPdfParams } from '../../types'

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

    const subjectCN = dnField(cert.subject as unknown as forge.pki.CertificateField[], '2.5.4.3')
      || dnField(cert.subject as unknown as forge.pki.CertificateField[], '2.5.4.10')
    const issuerCN = dnField(cert.issuer as unknown as forge.pki.CertificateField[], '2.5.4.3')
      || dnField(cert.issuer as unknown as forge.pki.CertificateField[], '2.5.4.10')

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
