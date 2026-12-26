/**
 * PDF 页面操作纯函数层（FEAT-20）
 *
 * 零依赖：不 import electron / pdf-lib / react，
 * 供主进程（pdf-lib copyPages 重建）、渲染进程（store 内印章迁移）与 Vitest 单测共用。
 *
 * 核心职责：
 * 1. 把「删页 / 上移下移 / 任意重排」抽象为页序变换 `order[]`
 *    （order[i] = 新文档第 i 页对应的旧页码，0 基）；
 * 2. 页序变化后把已放置的 pageStamps 迁移到新页码，被删页的印章自动移除，
 *    避免盖章错页。
 */

/** 删除指定页（0 基） */
export interface DeletePageOp {
  type: 'delete'
  pageIndex: number
}

/** 旋转指定页（delta 为顺时针角度增量，通常 90 / -90 / 180） */
export interface RotatePageOp {
  type: 'rotate'
  pageIndex: number
  delta: number
}

/** 把 from 页移动到 to 位置（0 基，均为操作前的页序） */
export interface MovePageOp {
  type: 'move'
  from: number
  to: number
}

/** 直接给定新页序（order[i] = 旧页码） */
export interface ReorderPageOp {
  type: 'reorder'
  order: number[]
}

/** 页面操作联合类型 */
export type PdfPageOp = DeletePageOp | RotatePageOp | MovePageOp | ReorderPageOp

/** 初始页序 */
export function identityOrder(pageCount: number): number[] {
  return Array.from({ length: Math.max(0, Math.floor(pageCount)) }, (_, i) => i)
}

/** 把索引夹取到 [0, max] */
function clampIndex(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(value)))
}

/**
 * 应用一组页面操作，得到新页序。
 *
 * 语义：
 * - delete：从当前页序中移除该页；
 * - move：在当前页序中把 from 位置上的页移动 to 位置；
 * - reorder：直接替换为给定页序（越界项被丢弃，重复项保留首个）；
 * - rotate：不改变页序（仅记录旋转，由调用方单独处理）。
 */
export function applyPageOps(pageCount: number, ops: PdfPageOp[] = []): number[] {
  let order = identityOrder(pageCount)
  for (const op of ops) {
    switch (op.type) {
      case 'delete': {
        if (order.length <= 1) break // 至少保留一页，由 UI 层先行禁用
        const idx = clampIndex(op.pageIndex, order.length - 1)
        order = order.filter((_, i) => i !== idx)
        break
      }
      case 'move': {
        if (order.length === 0) break
        const from = clampIndex(op.from, order.length - 1)
        const to = clampIndex(op.to, order.length - 1)
        if (from === to) break
        const next = [...order]
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved)
        order = next
        break
      }
      case 'reorder': {
        const seen = new Set<number>()
        const next: number[] = []
        for (const idx of op.order) {
          if (!Number.isFinite(idx)) continue
          const i = Math.round(idx)
          if (i < 0 || i >= order.length || seen.has(i)) continue
          seen.add(i)
          next.push(order[i])
        }
        // 未出现在新页序中的页视为被删除
        if (next.length > 0) order = next
        break
      }
      case 'rotate':
      default:
        break
    }
  }
  return order
}

/**
 * 由旧页序推导「旧页码 → 新页码」映射。
 * 被删除的页在映射中不存在（undefined）。
 */
export function buildPageIndexMap(order: number[]): Map<number, number> {
  const map = new Map<number, number>()
  order.forEach((oldIndex, newIndex) => {
    if (!map.has(oldIndex)) map.set(oldIndex, newIndex)
  })
  return map
}

/** 可被重映射的最小印章结构（PageStamp 结构兼容） */
interface RemappableStamp {
  position: { pageIndex: number }
  pageRule?: { type: string; pageIndex?: number } | undefined
}

/**
 * 页面操作后迁移已放置的印章（FEAT-20 核心）。
 *
 * - 被删除页上的印章直接丢弃；
 * - 其余页的印章 pageIndex 更新为新页序位置；
 * - 带 `exact` 页码规则的印章同步迁移其规则页码；规则页被删则该印章丢弃；
 * - 其他规则（all / last / odd / even / range）保持规则不变，由导出时重新求值。
 *
 * @param pageStamps 以旧页码为 key 的印章表（运行时结构：Record<number, PageStamp[]>）
 * @param ops 已执行的页面操作
 * @param pageCount 操作前的总页数
 * @returns 以新页码为 key 的印章表（保持字段与元素类型不变）
 */
export function remapStampsAfterPageOps<T extends RemappableStamp>(
  pageStamps: Record<number, T[]>,
  ops: PdfPageOp[],
  pageCount: number
): Record<number, T[]> {
  const order = applyPageOps(pageCount, ops)
  const indexMap = buildPageIndexMap(order)
  const result: Record<number, T[]> = {}

  for (const key of Object.keys(pageStamps)) {
    const oldIndex = Number(key)
    const list = pageStamps[oldIndex]
    if (!Array.isArray(list) || list.length === 0) continue

    for (const stamp of list) {
      const rule = stamp.pageRule
      if (rule && rule.type === 'exact' && typeof rule.pageIndex === 'number') {
        const newIndex = indexMap.get(rule.pageIndex)
        if (newIndex === undefined) continue
        const migrated: T = {
          ...stamp,
          position: { ...stamp.position, pageIndex: newIndex },
          pageRule: { ...rule, pageIndex: newIndex },
        }
        result[newIndex] = [...(result[newIndex] || []), migrated]
      } else if (rule) {
        // 非 exact 全局规则（all/last/odd/even/range）：优先随锚点页迁移，锚点页被删时回退挂到第 0 页保留规则
        const mapped = indexMap.get(oldIndex)
        const targetIndex = mapped !== undefined ? mapped : order.length > 0 ? 0 : undefined
        if (targetIndex === undefined) continue
        const migrated: T = {
          ...stamp,
          position: { ...stamp.position, pageIndex: targetIndex },
          pageRule: { ...rule },
        }
        result[targetIndex] = [...(result[targetIndex] || []), migrated]
      } else {
        const newIndex = indexMap.get(oldIndex)
        if (newIndex === undefined) continue
        const migrated: T = {
          ...stamp,
          position: { ...stamp.position, pageIndex: newIndex },
        }
        result[newIndex] = [...(result[newIndex] || []), migrated]
      }
    }
  }

  return result
}

/**
 * 页序变化后重映射骑缝章的起止页（0 基闭区间）。
 * 页数减少时把越界值夹取回合法范围；start > end 时收敛为单页。
 */
export function remapPageRange(
  startPage: number | undefined,
  endPage: number | undefined,
  oldPageCount: number,
  newPageCount: number
): { startPage: number | undefined; endPage: number | undefined } {
  if (newPageCount <= 0) return { startPage: undefined, endPage: undefined }
  const last = newPageCount - 1
  const clampTo = (v: number | undefined): number | undefined =>
    v == null ? undefined : clampIndex(v, Math.min(last, Math.max(0, oldPageCount - 1)))
  const start = clampTo(startPage)
  const end = clampTo(endPage)
  if (start != null && end != null && start > end) {
    return { startPage: Math.min(start, last), endPage: Math.min(start, last) }
  }
  return { startPage: start, endPage: end }
}

/** 将旋转角度归一化到 [0, 360) */
export function normalizeRotation(angle: number): number {
  const a = Math.round(Number.isFinite(angle) ? angle : 0) % 360
  return a < 0 ? a + 360 : a
}

/** 单页旋转后的新角度：orig + delta，归一化到 [0,360) */
export function rotatePageAngle(original: number, delta: number): number {
  return normalizeRotation((Number.isFinite(original) ? original : 0) + delta)
}
