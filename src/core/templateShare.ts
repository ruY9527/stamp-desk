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
  /** 动态章元数据（日期/编号/文字批注/二维码，不含公章原图或 PIN） */
  dynamicSpec?: unknown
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
    dynamicSpec?: unknown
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
      ...(s.dynamicSpec !== undefined ? { dynamicSpec: s.dynamicSpec } : {}),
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
    if (
      typeof obj.version !== 'number' ||
      !Number.isInteger(obj.version) ||
      obj.version < 1 ||
      obj.version > TEMPLATE_SHARE_VERSION
    ) {
      return { ok: false, error: `Unsupported template version: ${String(obj.version)}` }
    }
    if (
      !obj.template ||
      typeof obj.template !== 'object' ||
      typeof obj.template.id !== 'string' ||
      !obj.template.id.trim() ||
      typeof obj.template.name !== 'string' ||
      !Array.isArray(obj.template.stamps)
    ) {
      return { ok: false, error: 'Missing required template fields' }
    }
    if (!Array.isArray(obj.stamps)) {
      return { ok: false, error: 'Missing stamps metadata array' }
    }
    const sanitizedStamps: SharedStampStub[] = []
    for (const item of obj.stamps) {
      if (!item || typeof item !== 'object') {
        return { ok: false, error: 'Invalid stamp entry in template package' }
      }
      const raw = item as unknown as Record<string, unknown>
      if (typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.name !== 'string') {
        return { ok: false, error: 'Stamp entry missing id or name' }
      }
      // 显式白名单拷贝，剥离外部文件中可能夹带的 pinHash / pinSalt 等敏感字段
      sanitizedStamps.push({
        id: raw.id,
        name: raw.name,
        mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : undefined,
        defaultWidth: Number.isFinite(raw.defaultWidth) ? Number(raw.defaultWidth) : 200,
        defaultHeight: Number.isFinite(raw.defaultHeight) ? Number(raw.defaultHeight) : 200,
        category: typeof raw.category === 'string' ? raw.category : undefined,
        defaultWidthMm: Number.isFinite(raw.defaultWidthMm) ? Number(raw.defaultWidthMm) : undefined,
        ...(raw.dynamicSpec !== undefined ? { dynamicSpec: raw.dynamicSpec } : {}),
        ...(typeof raw.imageBase64 === 'string' ? { imageBase64: raw.imageBase64 } : {}),
      })
    }
    return {
      ok: true,
      data: {
        ...(obj as SharedTemplatePackage),
        stamps: sanitizedStamps,
      },
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'JSON parse failed' }
  }
}
