/**
 * 单模板独立导入/导出纯函数层（FEAT-44）
 *
 * 零依赖：支持将单个模板序列化为 `.sdtemplate.json`：
 * - 完整模式（includeStamps=true）：附带模板引用的印章图片（不含 PIN 哈希/盐）
 * - 脱敏模式（includeStamps=false）：仅导出布局、页码规则与水印，不泄露公章原图
 */

export const TEMPLATE_SHARE_FORMAT = 'stampdesk-template'
export const TEMPLATE_SHARE_VERSION = 1

export interface SharedStampStub {
  id: string
  name: string
  mimeType?: string
  defaultWidth: number
  defaultHeight: number
  category?: string
  defaultWidthMm?: number
  /** 完整模式下携带 base64；脱敏模式下为空 */
  imageBase64?: string
}

export interface SharedTemplatePackage {
  format: typeof TEMPLATE_SHARE_FORMAT
  version: number
  exportedAt: number
  redacted: boolean
  template: {
    id: string
    name: string
    stamps: unknown[]
    crossPageStamps?: unknown[]
    keywordRules?: unknown[]
    watermark?: unknown
  }
  stamps: SharedStampStub[]
}

/** 序列化单个模板为分享包 JSON */
export function buildSharedTemplatePackage(
  template: {
    id: string
    name: string
    stamps: Array<{ stampConfigId: string; [k: string]: unknown }>
    crossPageStamps?: Array<{ stampConfigId: string; [k: string]: unknown }>
    keywordRules?: Array<{ stampConfigId: string; [k: string]: unknown }>
    watermark?: unknown
  },
  allStamps: Array<{
    id: string
    name: string
    imageBase64: string
    mimeType?: string
    defaultWidth: number
    defaultHeight: number
    category?: string
    defaultWidthMm?: number
  }>,
  options: { includeStamps: boolean; now?: number }
): SharedTemplatePackage {
  const usedIds = new Set<string>([
    ...(template.stamps || []).map((s) => s.stampConfigId),
    ...(template.crossPageStamps || []).map((c) => c.stampConfigId),
    ...(template.keywordRules || []).map((k) => k.stampConfigId),
  ])

  const stamps: SharedStampStub[] = allStamps
    .filter((s) => usedIds.has(s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      mimeType: s.mimeType,
      defaultWidth: s.defaultWidth,
      defaultHeight: s.defaultHeight,
      category: s.category,
      defaultWidthMm: s.defaultWidthMm,
      // 严禁把 pinHash/pinSalt 导出到共享模板；脱敏模式不带 imageBase64
      ...(options.includeStamps ? { imageBase64: s.imageBase64 } : {}),
    }))

  return {
    format: TEMPLATE_SHARE_FORMAT,
    version: TEMPLATE_SHARE_VERSION,
    exportedAt: options.now ?? Date.now(),
    redacted: !options.includeStamps,
    template: {
      id: template.id,
      name: template.name,
      stamps: template.stamps,
      crossPageStamps: template.crossPageStamps,
      keywordRules: template.keywordRules,
      watermark: template.watermark,
    },
    stamps,
  }
}

/** 解析并校验导入的 `.sdtemplate.json` 文本 */
export function parseSharedTemplatePackage(
  rawJson: string
): { ok: true; data: SharedTemplatePackage } | { ok: false; error: string } {
  try {
    const obj = JSON.parse(rawJson) as Partial<SharedTemplatePackage>
    if (!obj || typeof obj !== 'object') {
      return { ok: false, error: 'Invalid JSON object' }
    }
    if (obj.format !== TEMPLATE_SHARE_FORMAT) {
      return { ok: false, error: `Unsupported template format: ${String(obj.format)}` }
    }
    if (!obj.template || typeof obj.template.name !== 'string' || !Array.isArray(obj.template.stamps)) {
      return { ok: false, error: 'Missing required template fields' }
    }
    if (!Array.isArray(obj.stamps)) {
      return { ok: false, error: 'Missing stamps metadata array' }
    }
    return { ok: true, data: obj as SharedTemplatePackage }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON parse failed' }
  }
}
