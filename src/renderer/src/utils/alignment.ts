/**
 * 【FEAT-04】拖拽对齐参考线计算（纯函数，便于单测）
 * 计算当前印章中心/边缘与画布中线、同页其他印章边缘的距离，
 * 若 < 阈值（默认 6px）则自动吸附并返回参考线用于绘制。
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface SnapLine {
  /** 方向 */
  axis: 'v' | 'h'
  /** 线所在像素坐标 */
  position: number
}

/** 吸附结果 */
export interface SnapResult {
  x: number
  y: number
  lines: SnapLine[]
}

const THRESHOLD = 6

/**
 * 计算吸附后的坐标与参考线。
 * 参考对象：画布中线（宽/2、高/2）+ 其他印章的左/右/上/下边缘与中心。
 */
export function resolveSnap(
  current: Rect,
  others: Rect[],
  canvasWidth: number,
  canvasHeight: number
): SnapResult {
  let x = current.x
  let y = current.y
  const lines: SnapLine[] = []

  // 当前印章的关键 X 坐标：左边缘、中心、右边缘
  const currentXs = [current.x, current.x + current.width / 2, current.x + current.width]
  // 目标 X 候选：画布中线 + 其他印章左/中/右
  const targetXs = [canvasWidth / 2]
  for (const o of others) targetXs.push(o.x, o.x + o.width / 2, o.x + o.width)

  let bestDx = 0
  let bestDist = THRESHOLD + 1
  for (const cx of currentXs) {
    for (const tx of targetXs) {
      const dist = Math.abs(cx - tx)
      if (dist < bestDist) {
        bestDist = dist
        bestDx = tx - cx
      }
    }
  }
  if (bestDist <= THRESHOLD) {
    x += bestDx
    lines.push({ axis: 'v', position: targetXs.find((tx) => Math.abs(tx - (current.x + bestDx + current.width / 2)) < 1) ?? current.x + bestDx })
  }

  // Y 轴同理
  const currentYs = [current.y, current.y + current.height / 2, current.y + current.height]
  const targetYs = [canvasHeight / 2]
  for (const o of others) targetYs.push(o.y, o.y + o.height / 2, o.y + o.height)

  let bestDy = 0
  let bestDistY = THRESHOLD + 1
  for (const cy of currentYs) {
    for (const ty of targetYs) {
      const dist = Math.abs(cy - ty)
      if (dist < bestDistY) {
        bestDistY = dist
        bestDy = ty - cy
      }
    }
  }
  if (bestDistY <= THRESHOLD) {
    y += bestDy
    lines.push({ axis: 'h', position: current.y + bestDy + current.height / 2 })
  }

  return { x, y, lines }
}
