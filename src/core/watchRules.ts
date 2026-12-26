/**
 * 热文件夹规则纯函数层（FEAT-22）
 *
 * 零依赖：不 import electron / fs / react，
 * 供主进程（配置迁移、冲突校验）、渲染进程（规则表单校验）与 Vitest 单测共用。
 */

/** 冲突策略（与 BatchOutputOptions 保持一致命名） */
export type WatchConflictStrategy = 'rename' | 'overwrite' | 'skip'

/** 旧版（v1.1）单条热文件夹配置结构 */
export interface LegacyWatchConfigLike {
  watchDir: string
  outputDir: string
  templateId: string
  moveToProcessed?: boolean
}

/** 单条热文件夹规则（v1.2 / v1.3 FEAT-29 扩展，兼容旧版单条配置） */
export interface WatchRuleLike extends LegacyWatchConfigLike {
  id: string
  name: string
  enabled: boolean
  /** 文件名输出模板（默认 "{name}_盖章"） */
  namePattern?: string
  /** 同名冲突策略（默认 "rename"） */
  conflictStrategy?: WatchConflictStrategy
  /** 【FEAT-29】文件名包含过滤（通配符，逗号分隔，如 "*合同*.pdf"，空表示全部） */
  includePattern?: string
  /** 【FEAT-29】文件名排除过滤（通配符，逗号分隔，如 "*_盖章.pdf,*草稿*.pdf"） */
  excludePattern?: string
  /** 【FEAT-29】是否监控子目录（默认 false） */
  recursive?: boolean
  /** 【FEAT-29】是否启用防篡改扁平化（默认 false） */
  flatten?: boolean
  /** 【FEAT-29】扁平化 DPI（默认 200） */
  flattenDpi?: 150 | 200 | 300
  /** 【FEAT-29】失败时是否移入 failed/ 隔离目录（默认 true） */
  moveFailedToDir?: boolean
  /** 【FEAT-29】处理完成/失败时是否推送桌面系统通知（默认 true） */
  notify?: boolean
}

/** 默认文件名模板 */
export const DEFAULT_WATCH_NAME_PATTERN = '{name}_盖章'
/** 默认冲突策略 */
export const DEFAULT_WATCH_CONFLICT_STRATEGY: WatchConflictStrategy = 'rename'

/** 生成规则 ID（不依赖 crypto，主进程/渲染进程通用） */
export function makeWatchRuleId(seed = Date.now()): string {
  return `rule_${seed}_${Math.random().toString(36).slice(2, 8)}`
}

/** 规则名缺省时的兜底名称 */
export function defaultWatchRuleName(watchDir: string): string {
  const parts = String(watchDir || '').split(/[\\/]/).filter(Boolean)
  const tail = parts[parts.length - 1]
  return tail ? `${tail} 自动盖章` : '热文件夹规则'
}

/** 统一补全可选字段的默认值（不改变入参） */
export function normalizeWatchRule(rule: WatchRuleLike): WatchRuleLike {
  return {
    ...rule,
    name: (rule.name || '').trim() || defaultWatchRuleName(rule.watchDir),
    enabled: rule.enabled !== false,
    moveToProcessed: !!rule.moveToProcessed,
    namePattern: (rule.namePattern || '').trim() || DEFAULT_WATCH_NAME_PATTERN,
    conflictStrategy: rule.conflictStrategy || DEFAULT_WATCH_CONFLICT_STRATEGY,
    includePattern: (rule.includePattern || '').trim() || undefined,
    excludePattern: (rule.excludePattern || '').trim() || undefined,
    recursive: !!rule.recursive,
    flatten: !!rule.flatten,
    flattenDpi: rule.flattenDpi || 200,
    moveFailedToDir: rule.moveFailedToDir !== false,
    notify: rule.notify !== false,
  }
}

/**
 * 旧版单条配置迁移：把 watch-config.json 转成 1 条默认规则。
 *
 * - 旧配置为 null / 字段缺失时返回 null（无需迁移）；
 * - 若已有同目录规则，视为已迁移，返回 null，避免重复生成；
 * - 生成结果 enabled=true，直接接续旧版「启动即生效」的行为。
 */
export function migrateLegacyWatchConfig(
  legacy: LegacyWatchConfigLike | null | undefined,
  existingRules: WatchRuleLike[] = [],
  now = Date.now()
): WatchRuleLike | null {
  if (!legacy || !legacy.watchDir || !legacy.templateId) return null
  const resolved = normalizePathForCompare(legacy.watchDir)
  const duplicated = existingRules.some((r) => normalizePathForCompare(r.watchDir) === resolved)
  if (duplicated) return null

  return normalizeWatchRule({
    id: makeWatchRuleId(now),
    name: defaultWatchRuleName(legacy.watchDir),
    enabled: true,
    watchDir: legacy.watchDir,
    outputDir: legacy.outputDir || legacy.watchDir,
    templateId: legacy.templateId,
    moveToProcessed: legacy.moveToProcessed,
  })
}

/** 路径比较归一化：统一分隔符、去尾部分隔符（保留 POSIX 根路径 /）、Windows 下忽略大小写 */
export function normalizePathForCompare(p: string): string {
  let s = String(p || '').trim().replace(/\\/g, '/')
  if (s.length > 1) s = s.replace(/\/+$/, '')
  if (/^[a-zA-Z]:/.test(s)) s = s.toLowerCase()
  return s
}

/** 规则校验结果 */
export interface WatchRuleValidation {
  ok: boolean
  /** 错误信息（ok=false 时至少一条） */
  errors: string[]
}

/**
 * 校验规则集合是否可正常运行：
 * - 必填字段完整；
 * - 同一目录不允许被两条「启用」规则同时监控（防止竞争写入）。
 *
 * @param rules 待校验规则（含未启用项）
 */
export function validateWatchRules(rules: WatchRuleLike[]): WatchRuleValidation {
  const errors: string[] = []
  const seen = new Map<string, string>()

  for (const rule of rules) {
    if (!rule.watchDir) errors.push(`规则「${rule.name}」缺少监控目录`)
    if (!rule.outputDir) errors.push(`规则「${rule.name}」缺少输出目录`)
    if (!rule.templateId) errors.push(`规则「${rule.name}」未绑定模板`)
    if (!rule.enabled) continue

    const key = normalizePathForCompare(rule.watchDir)
    if (!key) continue
    const conflict = seen.get(key)
    if (conflict) {
      errors.push(`目录「${rule.watchDir}」已被「${conflict}」与「${rule.name}」同时监控`)
      continue
    }
    seen.set(key, rule.name)
  }

  return { ok: errors.length === 0, errors }
}

/** 找出与给定目录（排除自身 id）冲突的启用规则 */
export function findWatchDirConflict(
  rules: WatchRuleLike[],
  candidate: Pick<WatchRuleLike, 'id' | 'watchDir'>
): WatchRuleLike | null {
  const key = normalizePathForCompare(candidate.watchDir)
  if (!key) return null
  return (
    rules.find(
      (r) => r.enabled && r.id !== candidate.id && normalizePathForCompare(r.watchDir) === key
    ) || null
  )
}

/** 统计启用中的规则数量 */
export function countEnabledRules(rules: WatchRuleLike[]): number {
  return rules.filter((r) => r.enabled).length
}

/** 轻量通配符匹配（不区分大小写） */
function matchGlobPattern(fileName: string, patternList: string): boolean {
  const tokens = patternList
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (tokens.length === 0) return false
  return tokens.some((tok) => {
    const escaped = tok
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')
    return new RegExp(`^${escaped}$`, 'i').test(fileName)
  })
}

/**
 * 【FEAT-29】判断热文件夹检测到的文件名是否应该进入处理流水线：
 * 1. 自动忽略 Office/浏览器/下载临时文件（~$*、*.tmp、*.part、*.crdownload、点开头隐藏文件）；
 * 2. 仅接受 .pdf 文件；
 * 3. 若配置了 includePattern，必须至少命中其一；
 * 4. 若配置了 excludePattern，命中则跳过。
 */
export function shouldProcessWatchFile(
  fileName: string,
  rule: Pick<WatchRuleLike, 'includePattern' | 'excludePattern'>
): boolean {
  const name = (fileName || '').trim()
  if (!name) return false
  if (name.startsWith('~$') || name.startsWith('.')) return false
  if (/\.(tmp|part|crdownload|download)$/i.test(name)) return false
  if (!name.toLowerCase().endsWith('.pdf')) return false

  if (rule.includePattern) {
    const hasIncludeTokens = rule.includePattern
      .split(/[,，]/)
      .some((s) => s.trim().length > 0)
    if (hasIncludeTokens && !matchGlobPattern(name, rule.includePattern)) return false
  }
  if (rule.excludePattern && rule.excludePattern.trim()) {
    if (matchGlobPattern(name, rule.excludePattern)) return false
  }
  return true
}
