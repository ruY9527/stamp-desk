/**
 * 多标签页与跨文档布局复制纯函数层（FEAT-37 / FEAT-38）
 *
 * 零依赖：不 import electron / react，供 Store 与 Vitest 单测共用。
 */

export interface TabSummaryLike {
  id: string
  filePath?: string
  fileName: string
  dirty?: boolean
}

/** 根据文件路径查找已打开标签（忽略大小写，兼容 Windows 盘符） */
export function findTabByPath<T extends TabSummaryLike>(tabs: T[], filePath: string): T | undefined {
  const target = filePath.trim().toLowerCase()
  return tabs.find((t) => t.filePath && t.filePath.trim().toLowerCase() === target)
}

/** 计算关闭某标签后应激活的新标签 ID */
export function nextActiveTabId<T extends TabSummaryLike>(
  tabs: T[],
  closingId: string,
  currentActiveId: string | null
): string | null {
  const idx = tabs.findIndex((t) => t.id === closingId)
  if (idx === -1) return currentActiveId
  const remaining = tabs.filter((t) => t.id !== closingId)
  if (remaining.length === 0) return null
  if (currentActiveId !== closingId) return currentActiveId
  // 优先激活右侧标签，否则激活左侧
  return remaining[Math.min(idx, remaining.length - 1)].id
}

/** 从路径提取简洁文件名 */
export function tabDisplayName(filePath: string | undefined, fallback = '未命名文档'): string {
  if (!filePath) return fallback
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] || fallback
}

/** 生成不重复的布局副本 ID（供跨文档粘贴时重生成 ID） */
export function cloneStampForPaste<T extends { id: string; position: { pageIndex: number } }>(
  stamp: T,
  targetPageIndex: number,
  makeId: () => string
): T {
  return {
    ...stamp,
    id: makeId(),
    position: {
      ...stamp.position,
      pageIndex: targetPageIndex,
    },
  }
}
