import { describe, it, expect } from 'vitest'
import {
  parsePageSelection,
  buildSplitChunks,
  estimateFlattenedSizeKb,
} from '../src/core/pdfSplit'

describe('pdfSplit (FEAT-30)', () => {
  it('解析混合页码选择表达式并去重升序', () => {
    expect(parsePageSelection('1, 3, 5-7, last, 3', 10)).toEqual([0, 2, 4, 5, 6, 9])
    expect(parsePageSelection('8-6', 10)).toEqual([5, 6, 7])
    expect(parsePageSelection('0, 99', 5)).toEqual([])
  })

  it('按 everyN / range / selected 生成拆分块', () => {
    expect(buildSplitChunks('everyN', { everyN: 2 }, 5)).toEqual([[0, 1], [2, 3], [4]])
    expect(buildSplitChunks('range', { expr: '2-4' }, 5)).toEqual([[1, 2, 3]])
    expect(buildSplitChunks('selected', { selected: [4, 1, 1, 99] }, 5)).toEqual([[1, 4]])
  })

  it('扁平化体积预估随 DPI 和质量单调递增', () => {
    const low = estimateFlattenedSizeKb(10, 150, 0.72)
    const mid = estimateFlattenedSizeKb(10, 200, 0.85)
    const high = estimateFlattenedSizeKb(10, 300, 0.92)
    expect(low).toBeGreaterThan(0)
    expect(mid).toBeGreaterThan(low)
    expect(high).toBeGreaterThan(mid)
  })
})
