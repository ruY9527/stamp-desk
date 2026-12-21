/**
 * 批量/导出 PIN 锁守卫纯函数层（FEAT-43）
 *
 * 零依赖：检查待使用的印章 ID 中哪些启用了 PIN 保护且尚未在当前会话解锁。
 */
import { isStampPinProtected } from './stampPin'

export interface PinGuardStampLike {
  id: string
  name?: string
  pinHash?: string
  pinSalt?: string
}

/** 返回引用了但仍处于锁定状态的印章 ID 列表（去重） */
export function findLockedStampIds(
  referencedIds: Iterable<string>,
  stampConfigs: PinGuardStampLike[],
  unlockedStampIds: string[]
): string[] {
  const unlockedSet = new Set(unlockedStampIds)
  const byId = new Map(stampConfigs.map((c) => [c.id, c]))
  const locked = new Set<string>()
  for (const id of referencedIds) {
    const cfg = byId.get(id)
    if (!cfg) continue
    if (isStampPinProtected(cfg) && !unlockedSet.has(id)) {
      locked.add(id)
    }
  }
  return Array.from(locked)
}

/** 从一组模板对象与当前布局中收集所有引用的印章 ID */
export function collectTemplateStampIds(
  template: {
    stamps?: Array<{ stampConfigId: string }>
    crossPageStamps?: Array<{ stampConfigId: string }>
    keywordRules?: Array<{ stampConfigId: string }>
  } | null | undefined
): string[] {
  if (!template) return []
  const ids = new Set<string>()
  for (const s of template.stamps || []) ids.add(s.stampConfigId)
  for (const c of template.crossPageStamps || []) ids.add(c.stampConfigId)
  for (const k of template.keywordRules || []) ids.add(k.stampConfigId)
  return Array.from(ids)
}
