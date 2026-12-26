/**
 * 【FEAT-61】印章组合预设（落款套件）纯函数层
 *
 * 零依赖：将多枚已放置印章归一化为相对包围盒的组合模板，
 * 支持一键整组落位到任意页面并自动钳制在页面合法范围内。
 */
import type { StampBlendMode } from '../types'

export interface StampGroupItem {
  stampConfigId: string
  /** 相对组合左上角的归一化 X 偏移（以页面宽为基准） */
  offsetX: number
  /** 相对组合左上角的归一化 Y 偏移（以页面高为基准） */
  offsetY: number
  /** 归一化宽度 (0-1) */
  width: number
  /** 归一化高度 (0-1) */
  height: number
  /** 旋转角度（度，顺时针） */
  rotation: number
  /** 透明度 (0-1) */
  opacity?: number
  /** 混合模式 */
  blendMode?: StampBlendMode
}

export interface StampGroup {
  id: string
  name: string
  items: StampGroupItem[]
  createdAt: number
}

export interface GroupSourceStamp {
  stampConfigId: string
  position: {
    x: number
    y: number
    width: number
    height: number
    rotation: number
    opacity?: number
    blendMode?: StampBlendMode
  }
}

/** 从当前选中的多枚印章构建印章组合（以最小包围盒左上角为原点） */
export function buildStampGroupFromSelection(
  id: string,
  name: string,
  selected: GroupSourceStamp[],
  createdAt = Date.now()
): StampGroup | null {
  if (!selected || selected.length < 2) return null
  const minX = Math.min(...selected.map((s) => s.position.x))
  const minY = Math.min(...selected.map((s) => s.position.y))

  const items: StampGroupItem[] = selected.map((s) => ({
    stampConfigId: s.stampConfigId,
    offsetX: Math.max(0, s.position.x - minX),
    offsetY: Math.max(0, s.position.y - minY),
    width: Math.max(0.01, Math.min(1, s.position.width)),
    height: Math.max(0.01, Math.min(1, s.position.height)),
    rotation: Number.isFinite(s.position.rotation) ? s.position.rotation : 0,
    opacity: s.position.opacity ?? 1,
    ...(s.position.blendMode ? { blendMode: s.position.blendMode } : {}),
  }))

  return {
    id,
    name: name.trim() || '未命名印章组合',
    items,
    createdAt,
  }
}

/** 计算组合整体包围盒尺寸（归一化比例） */
export function getStampGroupBounds(group: StampGroup): { width: number; height: number } {
  if (!group.items.length) return { width: 0, height: 0 }
  const maxRight = Math.max(...group.items.map((i) => i.offsetX + i.width))
  const maxBottom = Math.max(...group.items.map((i) => i.offsetY + i.height))
  return {
    width: Math.min(1, Math.max(0.01, maxRight)),
    height: Math.min(1, Math.max(0.01, maxBottom)),
  }
}

/**
 * 将印章组合展开为目标页上的具体印章位置数组；
 * 若组合锚点靠近右/下边缘，整体平移回页面范围内以保持成员相对几何不变。
 */
export function expandStampGroupToPage(
  group: StampGroup,
  pageIndex: number,
  anchor?: { x: number; y: number }
): Array<{
  stampConfigId: string
  position: {
    x: number
    y: number
    width: number
    height: number
    rotation: number
    pageIndex: number
    opacity: number
    blendMode?: StampBlendMode
  }
}> {
  if (!group.items.length) return []
  const bounds = getStampGroupBounds(group)
  const rawX = anchor?.x ?? Math.max(0.04, 1 - bounds.width - 0.06)
  const rawY = anchor?.y ?? Math.max(0.04, 1 - bounds.height - 0.08)
  const originX = Math.max(0, Math.min(1 - bounds.width, rawX))
  const originY = Math.max(0, Math.min(1 - bounds.height, rawY))

  return group.items.map((item) => ({
    stampConfigId: item.stampConfigId,
    position: {
      x: Math.max(0, Math.min(1 - item.width, originX + item.offsetX)),
      y: Math.max(0, Math.min(1 - item.height, originY + item.offsetY)),
      width: item.width,
      height: item.height,
      rotation: item.rotation,
      pageIndex,
      opacity: item.opacity ?? 1,
      ...(item.blendMode ? { blendMode: item.blendMode } : {}),
    },
  }))
}
