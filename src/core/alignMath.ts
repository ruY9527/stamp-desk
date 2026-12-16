/**
 * 多选印章对齐与等距分布纯函数（FEAT-25）
 *
 * 零依赖：不 import react / electron / pdf-lib，供渲染进程与 Vitest 单测共用。
 * 所有坐标均为归一化值域 [0, 1]；锁定（locked=true）的元素可作为参考或被跳过移动。
 */

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
export type DistributeAxis = 'horizontal' | 'vertical'

export interface AlignBox {
  id: string
  x: number
  y: number
  width: number
  height: number
  locked?: boolean
}

function clamp01(v: number, size: number): number {
  const max = Math.max(0, 1 - size)
  return Math.max(0, Math.min(max, v))
}

/**
 * 计算多选印章对齐后的新坐标映射（仅返回发生移动且未锁定的元素）
 * 选中数 < 2 时返回空对象。
 */
export function alignStamps(
  items: AlignBox[],
  mode: AlignMode
): Record<string, { x: number; y: number }> {
  if (items.length < 2) return {}

  const minX = Math.min(...items.map((i) => i.x))
  const maxRight = Math.max(...items.map((i) => i.x + i.width))
  const midX = (minX + maxRight) / 2

  const minY = Math.min(...items.map((i) => i.y))
  const maxBottom = Math.max(...items.map((i) => i.y + i.height))
  const midY = (minY + maxBottom) / 2

  const result: Record<string, { x: number; y: number }> = {}

  for (const item of items) {
    if (item.locked) continue
    let nx = item.x
    let ny = item.y
    switch (mode) {
      case 'left':
        nx = minX
        break
      case 'centerX':
        nx = midX - item.width / 2
        break
      case 'right':
        nx = maxRight - item.width
        break
      case 'top':
        ny = minY
        break
      case 'centerY':
        ny = midY - item.height / 2
        break
      case 'bottom':
        ny = maxBottom - item.height
        break
    }
    result[item.id] = {
      x: clamp01(nx, item.width),
      y: clamp01(ny, item.height),
    }
  }
  return result
}

/**
 * 计算多选印章等距分布后的新坐标映射（首尾不动，中间元素等间距排列）
 * 选中数 < 3 时返回空对象；锁定的元素不移动。
 */
export function distributeStamps(
  items: AlignBox[],
  axis: DistributeAxis
): Record<string, { x: number; y: number }> {
  if (items.length < 3) return {}

  const sorted = [...items].sort((a, b) =>
    axis === 'horizontal' ? a.x - b.x : a.y - b.y
  )
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const result: Record<string, { x: number; y: number }> = {}

  if (axis === 'horizontal') {
    const totalSpan = last.x + last.width - first.x
    const sumWidth = sorted.reduce((acc, i) => acc + i.width, 0)
    const gap = (totalSpan - sumWidth) / (sorted.length - 1)
    let cursor = first.x + first.width + gap
    for (let idx = 1; idx < sorted.length - 1; idx++) {
      const item = sorted[idx]
      if (!item.locked) {
        result[item.id] = { x: clamp01(cursor, item.width), y: item.y }
      }
      cursor += item.width + gap
    }
  } else {
    const totalSpan = last.y + last.height - first.y
    const sumHeight = sorted.reduce((acc, i) => acc + i.height, 0)
    const gap = (totalSpan - sumHeight) / (sorted.length - 1)
    let cursor = first.y + first.height + gap
    for (let idx = 1; idx < sorted.length - 1; idx++) {
      const item = sorted[idx]
      if (!item.locked) {
        result[item.id] = { x: item.x, y: clamp01(cursor, item.height) }
      }
      cursor += item.height + gap
    }
  }

  return result
}
