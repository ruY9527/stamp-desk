/**
 * PDF 签章与台账核验状态纯函数（FEAT-32）
 *
 * 零依赖：定义核验报告契约与综合安全等级判定矩阵。
 */
import type { AuditRecord } from './auditExport'

export interface PdfSignatureEntry {
  /** 签名人 (CN) */
  signerCN: string
  /** 颁发机构 (CN / O) */
  issuerCN: string
  /** 证书有效期起（ISO） */
  validFrom: string
  /** 证书有效期止（ISO） */
  validTo: string
  /** 签名时间（ISO，可选） */
  signingTime?: string
  /** 签名原因 */
  reason?: string
  /** PKCS#7 摘要与签名完整性校验是否通过 */
  integrityValid: boolean
  /** 签名 ByteRange 是否覆盖文档末尾（防增量追加篡改） */
  coversWholeDocument: boolean
  /** 证书当前是否在有效期内 */
  certNotExpired: boolean
  /** 是否自签名证书（subject === issuer） */
  isSelfSigned: boolean
}

export type VerifyOverallStatus = 'verified' | 'warning' | 'tampered' | 'unsigned'

export interface PdfVerifyReport {
  filePath: string
  fileName: string
  fileSize: number
  /** 当前待核验文件的完整 SHA-256 */
  fileSha256: string
  /** PDF 内嵌数字签名列表 */
  signatures: PdfSignatureEntry[]
  /** 命中本地签章台账的记录（按 outputSha256 或 sourceSha256 匹配） */
  matchedAuditRecords: AuditRecord[]
  /** 综合核验结论 */
  overallStatus: VerifyOverallStatus
  /** 面向用户的中文结论摘要 */
  summary: string
}

/**
 * 根据数字签名列表与本地台账匹配记录，综合判定核验状态：
 * - 任一签名 integrityValid=false → 'tampered'（文档已被篡改）
 * - 全部签名完整、覆盖整文档、未过期且非自签名 → 'verified'
 * - 存在完整签名（但自签名 / 过期 / 未覆盖全文档）或仅命中本地台账 → 'warning'
 * - 无签名且无台账 → 'unsigned'
 */
export function evaluateVerifyStatus(
  signatures: PdfSignatureEntry[],
  matchedAuditRecords: AuditRecord[]
): { overallStatus: VerifyOverallStatus; summary: string } {
  if (signatures.length > 0) {
    const anyTampered = signatures.some((s) => !s.integrityValid)
    if (anyTampered) {
      return {
        overallStatus: 'tampered',
        summary: '检测到数字签名摘要不匹配，文档在签署后可能已被篡改！',
      }
    }
    // 多重会签时前序合法签名天然不覆盖后续增量，仅要求最新（或至少一条）签名覆盖至文件末尾
    const latestCoversWhole = signatures.some((s) => s.coversWholeDocument)
    const allClean =
      latestCoversWhole &&
      signatures.every((s) => s.integrityValid && s.certNotExpired && !s.isSelfSigned)
    if (allClean) {
      return {
        overallStatus: 'verified',
        summary: `共 ${signatures.length} 个数字签名完整有效，文档未被篡改`,
      }
    }
    const reasons: string[] = []
    if (signatures.some((s) => s.isSelfSigned)) reasons.push('包含自签名证书')
    if (signatures.some((s) => !s.certNotExpired)) reasons.push('证书已过期')
    if (!latestCoversWhole) reasons.push('签署后存在增量追加内容')
    return {
      overallStatus: 'warning',
      summary: `数字签名完整性通过（${reasons.join('、')}）`,
    }
  }

  if (matchedAuditRecords.length > 0) {
    return {
      overallStatus: 'warning',
      summary: `未携带 P12 数字签名，但哈希精准命中本机签章台账（${matchedAuditRecords.length} 条记录），确认未被修改`,
    }
  }

  return {
    overallStatus: 'unsigned',
    summary: '未检测到数字签名，且未在本机签章台账中找到匹配记录',
  }
}
