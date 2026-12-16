/**
 * 批量文件名 → 模板自动路由纯函数（FEAT-28）
 *
 * 零依赖：支持 contains（逗号分隔多关键字）、regex、glob 三种匹配模式，
 * 按 priority 升序依次匹配，未命中时回退到 defaultTemplateId。
 */

export type RoutingMatchType = 'contains' | 'regex' | 'glob'

export interface BatchRoutingRule {
  id: string
  /** 规则名称，如 "合同类自动匹配" */
  name: string
  /** 匹配模式 */
  matchType: RoutingMatchType
  /** 匹配表达式（contains 支持逗号/中文逗号分隔多关键字） */
  pattern: string
  /** 命中的目标模板 ID */
  templateId: string
  /** 优先级（数字越小越先匹配） */
  priority: number
  /** 是否启用 */
  enabled: boolean
}

/** 轻量通配符（* 与 ?）转正则（不区分大小写） */
export function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

/** 判断单个文件名是否命中一条路由规则 */
export function testRoutingRule(fileName: string, rule: Pick<BatchRoutingRule, 'matchType' | 'pattern'>): boolean {
  const name = (fileName || '').trim()
  const raw = (rule.pattern || '').trim()
  if (!name || !raw) return false

  if (rule.matchType === 'contains') {
    const lower = name.toLowerCase()
    const tokens = raw
      .split(/[,，]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
    return tokens.some((tok) => lower.includes(tok))
  }

  if (rule.matchType === 'glob') {
    const tokens = raw
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
    return tokens.some((tok) => globToRegExp(tok).test(name))
  }

  // regex：非法正则安全兜底为 false，避免崩溃
  try {
    return new RegExp(raw, 'i').test(name)
  } catch {
    return false
  }
}

/**
 * 按优先级从规则列表中为文件名匹配目标模板 ID。
 * 仅匹配 enabled=true 且模板仍在 validTemplateIds（若提供）中的规则。
 */
export function matchTemplateByFileName(
  fileName: string,
  rules: BatchRoutingRule[],
  defaultTemplateId?: string,
  validTemplateIds?: Set<string>
): { templateId?: string; matchedRuleName?: string } {
  const sorted = [...rules]
    .filter((r) => r.enabled && r.templateId && (!validTemplateIds || validTemplateIds.has(r.templateId)))
    .sort((a, b) => a.priority - b.priority)

  for (const rule of sorted) {
    if (testRoutingRule(fileName, rule)) {
      return { templateId: rule.templateId, matchedRuleName: rule.name }
    }
  }
  return { templateId: defaultTemplateId }
}
