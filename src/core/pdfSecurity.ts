/**
 * PDF 导出安全策略契约与校验纯函数层（FEAT-46）
 *
 * 零依赖约束说明：
 * - StampDesk 当前使用 pdf-lib 1.17.1，原生不支持标准 RC4/AES-256 写出加密；
 * - 为避免引入需 node-gyp 编译的原生依赖，防篡改导出继续优先采用「扁平化 + P12 数字签名」；
 * - 本模块统一定义安全策略校验与环境能力描述，便于后续接入纯 JS 加密引擎时零破坏切换。
 */

export interface PdfExportSecurityPolicy {
  /** 是否启用打开密码 */
  encryptOpen?: boolean
  /** 是否禁止打印 */
  restrictPrint?: boolean
  /** 是否禁止复制文字 */
  restrictCopy?: boolean
  /** 是否启用防篡改扁平化 */
  flatten?: boolean
  /** 扁平化 DPI */
  flattenDpi?: 150 | 200 | 300
  /** 是否启用 P12 数字签名 */
  signEnabled?: boolean
}

export interface PdfSecurityCapability {
  supportsDecryptOpen: boolean
  supportsFlatten: boolean
  supportsPkcs7Sign: boolean
  supportsPasswordEncryptExport: boolean
  note: string
}

export function getPdfSecurityCapability(): PdfSecurityCapability {
  return {
    supportsDecryptOpen: true,
    supportsFlatten: true,
    supportsPkcs7Sign: true,
    supportsPasswordEncryptExport: false,
    note: 'pdf-lib 1.17.1 does not natively write encrypted PDFs without extra encryption libraries; use flatten + P12 PKCS#7 signing for tamper protection.',
  }
}

/** 校验导出安全策略；若请求了当前引擎不支持的密码加密导出则返回可读告警 */
export function validateSecurityPolicy(policy: PdfExportSecurityPolicy): {
  ok: boolean
  warnings: string[]
} {
  const warnings: string[] = []
  const cap = getPdfSecurityCapability()
  if ((policy.encryptOpen || policy.restrictPrint || policy.restrictCopy) && !cap.supportsPasswordEncryptExport) {
    warnings.push('当前零依赖 PDF 引擎暂不支持写出打开密码/权限加密，建议使用「扁平化 + P12 数字签名」。')
  }
  if (
    policy.flatten &&
    policy.flattenDpi !== undefined &&
    ![150, 200, 300].includes(policy.flattenDpi)
  ) {
    warnings.push(`不支持的扁平化 DPI：${policy.flattenDpi}（可选 150/200/300）。`)
  }
  return {
    ok: warnings.length === 0,
    warnings,
  }
}
