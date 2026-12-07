/**
 * FEAT-16 单测：物理尺寸 mm ↔ pt ↔ 归一化换算 + 旋转补偿
 */
import { describe, it, expect } from 'vitest'
import {
  PT_PER_MM,
  mmToPt,
  ptToMm,
  mmToNormalized,
  normalizedToMm,
  mmSizeToNormalized,
  normalizedSizeToMm,
  STAMP_SIZE_PRESETS,
  computeDrawImageParams,
} from '../src/core/pdfMath'

describe('物理尺寸换算', () => {
  it('1mm = 72/25.4 pt', () => {
    expect(PT_PER_MM).toBeCloseTo(2.83464567, 7)
    expect(mmToPt(1)).toBeCloseTo(2.83464567, 7)
  })

  it('mm ↔ pt 互逆', () => {
    expect(ptToMm(mmToPt(42))).toBeCloseTo(42, 9)
  })

  it('12mm 公章在 A4 宽度上的归一化尺寸', () => {
    const pageW = mmToPt(210) // A4 宽 210mm
    const norm = mmToNormalized(40, pageW)
    expect(normalizedToMm(norm, pageW)).toBeCloseTo(40, 9)
  })

  it('mmSizeToNormalized 与 normalizedSizeToMm 互逆', () => {
    const pageW = mmToPt(210)
    const pageH = mmToPt(297)
    const norm = mmSizeToNormalized(40, 30, pageW, pageH)
    expect(norm.width).toBeCloseTo(40 / 210, 9)
    expect(norm.height).toBeCloseTo(30 / 297, 9)
    const back = normalizedSizeToMm(norm.width, norm.height, pageW, pageH)
    expect(back.widthMm).toBeCloseTo(40, 9)
    expect(back.heightMm).toBeCloseTo(30, 9)
  })

  it('内置 5 个物理尺寸预设', () => {
    expect(STAMP_SIZE_PRESETS).toHaveLength(5)
    expect(STAMP_SIZE_PRESETS[0]).toEqual({ label: '大型企业公章', widthMm: 42, heightMm: 42 })
    expect(STAMP_SIZE_PRESETS.find((p) => p.heightMm === 30)?.widthMm).toBe(40)
  })
})

describe('旋转补偿数学（BUG-02）', () => {
  it('不旋转时绘制原点 = 未旋转左下角，角度为 0', () => {
    const r = computeDrawImageParams({ x: 0.5, y: 0.5, width: 0.1, height: 0.1, rotation: 0 }, 600, 800)
    // baseX = 0.5*600 = 300; baseY = 800 - 0.5*800 - 0.1*800 = 320
    expect(r.x).toBeCloseTo(300, 6)
    expect(r.y).toBeCloseTo(320, 6)
    expect(r.pdfAngleDeg).toBeCloseTo(0, 9) // -rotation(0) 得到 -0，用 toBeCloseTo 规避 Object.is(-0,0)
  })

  it('CSS 顺时针 90° → pdf-lib 逆时针 -90°', () => {
    const r = computeDrawImageParams({ x: 0.5, y: 0.5, width: 0.2, height: 0.1, rotation: 90 }, 1000, 1000)
    expect(r.pdfAngleDeg).toBe(-90)
  })

  it('旋转后中心点保持不变', () => {
    const pos = { x: 0.3, y: 0.4, width: 0.2, height: 0.1, rotation: 37 }
    const pageW = 700
    const pageH = 1000
    const r = computeDrawImageParams(pos, pageW, pageH)
    // 未旋转中心
    const baseX = pos.x * pageW
    const baseY = pageH - pos.y * pageH - pos.height * pageH
    const cx = baseX + (pos.width * pageW) / 2
    const cy = baseY + (pos.height * pageH) / 2
    // 以 pdf 角度绕绘制原点旋转后的中心：原点 + R(θ)·(w/2,h/2)
    const rad = (r.pdfAngleDeg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const rotatedCx = r.x + (r.width / 2) * cos - (r.height / 2) * sin
    const rotatedCy = r.y + (r.width / 2) * sin + (r.height / 2) * cos
    expect(rotatedCx).toBeCloseTo(cx, 6)
    expect(rotatedCy).toBeCloseTo(cy, 6)
  })
})
