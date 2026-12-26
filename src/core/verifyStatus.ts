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
  /** 【FEAT-55】签名者证书 DER SHA-256 指纹（小写 64 位 hex，用于本机信任白名单比对） */
  certFingerprintSha256?: string
  /** 【FEAT-55】是否命中本机受信任证书白名单 */
  isTrustedByLocalStore?: boolean
}

/** 【FEAT-55】本机受信任证书白名单条目（仅存公钥指纹与展示元数据，不含私钥） */
export interface TrustedCertEntry {
  /** 证书 DER SHA-256 指纹（小写 hex） */
  fingerprintSha256: string
  /** 主体名称 CN */
  subjectCN: string
  /** 颁发机构 CN/O */
  issuerCN: string
  /** 用户备注（如：集团内部法务根证书） */
  note?: string
  /** 添加时间戳 */
  addedAt: number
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
    const isEffectivelyTrusted = (s: PdfSignatureEntry) => !s.isSelfSigned || Boolean(s.isTrustedByLocalStore)
    const allClean =
      latestCoversWhole &&
      signatures.every((s) => s.integrityValid && s.certNotExpired && isEffectivelyTrusted(s))
    if (allClean) {
      const anyLocalTrust = signatures.some((s) => s.isSelfSigned && s.isTrustedByLocalStore)
      return {
        overallStatus: 'verified',
        summary: anyLocalTrust
          ? `共 ${signatures.length} 个数字签名完整有效（命中本机信任证书），文档未被篡改`
          : `共 ${signatures.length} 个数字签名完整有效，文档未被篡改`,
      }
    }
    const reasons: string[] = []
    if (signatures.some((s) => s.isSelfSigned && !s.isTrustedByLocalStore)) reasons.push('包含未信任的自签名证书')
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

/** HTML 特殊字符转义（防报告注入） */
function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 【FEAT-55】生成可归档/打印的自包含 HTML《电子签章核验报告》
 */
export function buildVerifyReportHtml(report: PdfVerifyReport, generatedAt = new Date()): string {
  const statusMap: Record<VerifyOverallStatus, { label: string; color: string; bg: string }> = {
    verified: { label: '核验通过（完整有效）', color: '#047857', bg: '#ecfdf5' },
    warning: { label: '完整性通过（需注意提醒）', color: '#b45309', bg: '#fffbeb' },
    tampered: { label: '检测到篡改风险', color: '#b91c1c', bg: '#fef2f2' },
    unsigned: { label: '未检测到签名或台账', color: '#374151', bg: '#f3f4f6' },
  }
  const st = statusMap[report.overallStatus]
  const sigRows =
    report.signatures.length === 0
      ? '<tr><td colspan="6" class="empty">文档未携带 PKCS#7 内嵌数字签名</td></tr>'
      : report.signatures
          .map(
            (s, i) => `<tr>
              <td>#${i + 1}</td>
              <td>${escapeHtml(s.signerCN)}</td>
              <td>${escapeHtml(s.issuerCN)}${s.isTrustedByLocalStore ? ' <span class="tag ok">本机信任</span>' : s.isSelfSigned ? ' <span class="tag warn">自签名</span>' : ''}</td>
              <td>${escapeHtml(s.validFrom.slice(0, 10))} ~ ${escapeHtml(s.validTo.slice(0, 10))}</td>
              <td>${s.integrityValid ? '<span class="tag ok">完整</span>' : '<span class="tag bad">损坏/篡改</span>'}${s.coversWholeDocument ? '' : ' <span class="tag warn">非末尾</span>'}</td>
              <td>${escapeHtml(s.reason || '—')}</td>
            </tr>`
          )
          .join('\n')

  const auditRows =
    report.matchedAuditRecords.length === 0
      ? '<tr><td colspan="5" class="empty">未命中本机签章台账记录</td></tr>'
      : report.matchedAuditRecords
          .map(
            (r) => `<tr>
              <td>${escapeHtml(new Date(r.timestamp).toLocaleString())}</td>
              <td>${escapeHtml(r.source)}</td>
              <td>${escapeHtml(r.sourceFileName)}</td>
              <td>${escapeHtml((r.stampNames || []).join('、') || '—')}</td>
              <td>${escapeHtml(r.templateName || '—')}</td>
            </tr>`
          )
          .join('\n')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>电子签章核验报告 - ${escapeHtml(report.fileName)}</title>
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1f2937; max-width: 900px; margin: 32px auto; padding: 0 24px; line-height: 1.6; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  .meta { color: #6b7280; font-size: 12px; margin-bottom: 20px; }
  .banner { padding: 14px 18px; border-radius: 8px; border: 1px solid ${st.color}33; background: ${st.bg}; color: ${st.color}; margin-bottom: 20px; }
  .banner strong { font-size: 16px; display: block; margin-bottom: 4px; }
  h2 { font-size: 15px; margin: 22px 0 10px; border-left: 3px solid #2563eb; padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 16px; }
  th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; word-break: break-all; }
  th { background: #f9fafb; font-weight: 600; }
  .mono { font-family: Consolas, monospace; font-size: 12px; }
  .empty { text-align: center; color: #9ca3af; }
  .tag { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 11px; }
  .tag.ok { background: #d1fae5; color: #065f46; }
  .tag.warn { background: #fef3c7; color: #92400e; }
  .tag.bad { background: #fee2e2; color: #991b1b; }
  .footer { margin-top: 28px; font-size: 11px; color: #9ca3af; border-top: 1px solid #e5e7eb; padding-top: 10px; }
</style>
</head>
<body>
  <h1>StampDesk 电子签章与文档核验报告</h1>
  <div class="meta">报告生成时间：${escapeHtml(generatedAt.toISOString())}</div>
  <div class="banner">
    <strong>${escapeHtml(st.label)}</strong>
    <span>${escapeHtml(report.summary)}</span>
  </div>
  <h2>一、待核验文件信息</h2>
  <table>
    <tr><th style="width:140px">文件名</th><td>${escapeHtml(report.fileName)}</td></tr>
    <tr><th>文件路径</th><td class="mono">${escapeHtml(report.filePath)}</td></tr>
    <tr><th>文件大小</th><td>${report.fileSize.toLocaleString()} bytes</td></tr>
    <tr><th>文件 SHA-256</th><td class="mono">${escapeHtml(report.fileSha256)}</td></tr>
  </table>
  <h2>二、PDF 数字签名核验明细（${report.signatures.length}）</h2>
  <table>
    <thead><tr><th>#</th><th>签名主体</th><th>颁发机构</th><th>有效期</th><th>完整性</th><th>签署原因</th></tr></thead>
    <tbody>${sigRows}</tbody>
  </table>
  <h2>三、本地签章台账溯源记录（${report.matchedAuditRecords.length}）</h2>
  <table>
    <thead><tr><th>签章时间</th><th>来源</th><th>源文件</th><th>印章</th><th>模板</th></tr></thead>
    <tbody>${auditRows}</tbody>
  </table>
  <div class="footer">本报告由 StampDesk 离线本地核验生成，文件完整性依赖标准 PKCS#7 密码学校验与本机 SHA-256 台账比对。</div>
</body>
</html>`
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '')
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/**
 * 【FEAT-73】生成批量 PDF 验签汇总 CSV（含 UTF-8 BOM 友好列头）
 */
export function buildBatchVerifyCsv(reports: PdfVerifyReport[]): string {
  const header = [
    '文件名',
    '文件路径',
    '综合状态',
    '结论摘要',
    '签名数',
    '有效签名数',
    '签名主体',
    '台账命中数',
    '文件SHA256',
  ]
  const rows = reports.map((r) => [
    r.fileName,
    r.filePath,
    r.overallStatus,
    r.summary,
    r.signatures.length,
    r.signatures.filter((s) => s.integrityValid).length,
    r.signatures.map((s) => s.signerCN).join('; '),
    r.matchedAuditRecords.length,
    r.fileSha256,
  ])
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
}

/**
 * 【FEAT-73】生成批量 PDF 验签汇总 HTML 报告
 */
export function buildBatchVerifyHtml(reports: PdfVerifyReport[], generatedAt = new Date()): string {
  const verified = reports.filter((r) => r.overallStatus === 'verified').length
  const warning = reports.filter((r) => r.overallStatus === 'warning').length
  const tampered = reports.filter((r) => r.overallStatus === 'tampered').length
  const unsigned = reports.filter((r) => r.overallStatus === 'unsigned').length
  const badge = (s: VerifyOverallStatus) =>
    s === 'verified'
      ? '<span class="tag ok">完整有效</span>'
      : s === 'tampered'
        ? '<span class="tag bad">疑似篡改</span>'
        : s === 'warning'
          ? '<span class="tag warn">需注意</span>'
          : '<span class="tag">无签名</span>'
  const trs = reports
    .map(
      (r, i) => `<tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(r.fileName)}</td>
        <td>${badge(r.overallStatus)}</td>
        <td>${r.signatures.length}</td>
        <td>${r.matchedAuditRecords.length}</td>
        <td>${escapeHtml(r.summary)}</td>
        <td class="mono">${escapeHtml(r.fileSha256.slice(0, 16))}…</td>
      </tr>`
    )
    .join('\n')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>批量签章核验汇总报告</title>
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #1f2937; max-width: 1080px; margin: 28px auto; padding: 0 20px; line-height: 1.5; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .meta { color: #6b7280; font-size: 12px; margin-bottom: 16px; }
  .stats { display: flex; gap: 12px; margin-bottom: 18px; font-size: 13px; }
  .card { padding: 8px 14px; border-radius: 8px; border: 1px solid #e5e7eb; background: #f9fafb; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #e5e7eb; padding: 7px 9px; text-align: left; word-break: break-all; }
  th { background: #f9fafb; font-weight: 600; }
  .mono { font-family: Consolas, monospace; font-size: 11px; }
  .tag { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 11px; background: #f3f4f6; color: #374151; }
  .tag.ok { background: #d1fae5; color: #065f46; }
  .tag.warn { background: #fef3c7; color: #92400e; }
  .tag.bad { background: #fee2e2; color: #991b1b; }
</style>
</head>
<body>
  <h1>StampDesk 批量电子签章核验汇总报告</h1>
  <div class="meta">生成时间：${escapeHtml(generatedAt.toISOString())} · 共核验 ${reports.length} 份 PDF</div>
  <div class="stats">
    <div class="card">完整有效：<strong>${verified}</strong></div>
    <div class="card">需注意：<strong>${warning}</strong></div>
    <div class="card">疑似篡改：<strong style="color:#b91c1c">${tampered}</strong></div>
    <div class="card">无签名：<strong>${unsigned}</strong></div>
  </div>
  <table>
    <thead><tr><th>#</th><th>文件名</th><th>状态</th><th>签名数</th><th>台账</th><th>核验结论</th><th>SHA-256</th></tr></thead>
    <tbody>${trs}</tbody>
  </table>
</body>
</html>`
}
