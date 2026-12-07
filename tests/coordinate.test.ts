/**
 * FEAT-16 单测：坐标转换系统
 * 覆盖屏幕↔归一化、归一化→PDF、印章画布矩形、clamp 约束。
 */
import { describe, it, expect } from 'vitest'
import {
  screenToNormalized,
  normalizedToScreen,
  normalizedToPdf,
  getStampCanvasRect,
  clamp,
} from '../src/renderer/src/utils/coordinate'

describe('坐标转换', () => {
  it('屏幕坐标 → 归一化坐标', () => {
    expect(screenToNormalized(200, 150, 800, 600)).toEqual({ x: 0.25, y: 0.25 })
  })

  it('归一化坐标 → 屏幕坐标（与正向互逆）', () => {
    expect(normalizedToScreen(0.25, 0.5, 800, 600)).toEqual({ x: 200, y: 300 })
  })

  it('正反向转换互逆', () => {
    const norm = screenToNormalized(123, 456, 1000, 1000)
    const back = normalizedToScreen(norm.x, norm.y, 1000, 1000)
    expect(back.x).toBeCloseTo(123, 6)
    expect(back.y).toBeCloseTo(456, 6)
  })

  it('归一化坐标 → PDF 坐标（左下角原点、Y 轴向上）', () => {
    // A4: 595.28 × 841.89 pt；印章高 50pt
    const pt = normalizedToPdf(0.5, 0.2, 595.28, 841.89, 50)
    expect(pt.x).toBeCloseTo(297.64, 2)
    expect(pt.y).toBeCloseTo(841.89 - 0.2 * 841.89 - 50, 2)
  })

  it('getStampCanvasRect 计算印章显示矩形', () => {
    expect(getStampCanvasRect(0.1, 0.2, 0.3, 0.4, 1000, 800)).toEqual({
      x: 100,
      y: 160,
      width: 300,
      height: 320,
    })
  })

  it('clamp 把值约束在 [min,max]', () => {
    expect(clamp(-0.5)).toBe(0)
    expect(clamp(1.5)).toBe(1)
    expect(clamp(0.3)).toBe(0.3)
    expect(clamp(5, 0, 3)).toBe(3)
  })
})
