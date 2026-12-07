/**
 * FEAT-16 单测：骑缝章页码区间解析（FEAT-01）
 */
import { describe, it, expect } from 'vitest'
import { resolveCrossPageIndices } from '../src/core/pdfMath'

describe('resolveCrossPageIndices 骑缝章区间', () => {
  it('all：全部页', () => {
    expect(resolveCrossPageIndices(4, { pageRangeMode: 'all' })).toEqual([0, 1, 2, 3])
  })

  it('skipFirst：跳过首页', () => {
    expect(resolveCrossPageIndices(4, { pageRangeMode: 'skipFirst' })).toEqual([1, 2, 3])
  })

  it('skipFirstAndLast：首尾都不盖', () => {
    expect(resolveCrossPageIndices(4, { pageRangeMode: 'skipFirstAndLast' })).toEqual([1, 2])
  })

  it('custom：按自定义闭区间（0 基）', () => {
    expect(resolveCrossPageIndices(6, { pageRangeMode: 'custom', startPage: 1, endPage: 3 })).toEqual([1, 2, 3])
  })

  it('旧数据无 mode 但有 startPage/endPage → 视为 custom', () => {
    expect(resolveCrossPageIndices(6, { startPage: 2, endPage: 4 })).toEqual([2, 3, 4])
  })

  it('无任何配置 → 默认 all', () => {
    expect(resolveCrossPageIndices(3)).toEqual([0, 1, 2])
  })

  it('custom 越界时夹取到合法范围', () => {
    expect(resolveCrossPageIndices(3, { pageRangeMode: 'custom', startPage: -5, endPage: 99 })).toEqual([0, 1, 2])
  })

  it('start > end 返回空数组', () => {
    expect(resolveCrossPageIndices(3, { pageRangeMode: 'custom', startPage: 2, endPage: 1 })).toEqual([])
  })

  it('单页 + skipFirstAndLast 返回空（调用方应跳过）', () => {
    expect(resolveCrossPageIndices(1, { pageRangeMode: 'skipFirstAndLast' })).toEqual([])
  })

  it('0 页返回空', () => {
    expect(resolveCrossPageIndices(0, { pageRangeMode: 'all' })).toEqual([])
  })
})
