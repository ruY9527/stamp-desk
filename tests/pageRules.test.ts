/**
 * FEAT-16 单测：页码定位规则 + 关键字匹配策略
 */
import { describe, it, expect } from 'vitest'
import { resolvePageRule, selectKeywordMatches } from '../src/core/pageRules'

describe('resolvePageRule 页码规则', () => {
  it('exact 返回指定页（0 基，越界夹取）', () => {
    expect(resolvePageRule({ type: 'exact', pageIndex: 1 }, 5)).toEqual([1])
    expect(resolvePageRule({ type: 'exact', pageIndex: 99 }, 5)).toEqual([4])
  })

  it('last 返回最后一页', () => {
    expect(resolvePageRule({ type: 'last' }, 5)).toEqual([4])
  })

  it('lastOffset：offset=1 为倒数第 2 页', () => {
    expect(resolvePageRule({ type: 'lastOffset', offset: 1 }, 5)).toEqual([3])
    expect(resolvePageRule({ type: 'lastOffset', offset: 0 }, 5)).toEqual([4])
  })

  it('all 返回全部页', () => {
    expect(resolvePageRule({ type: 'all' }, 3)).toEqual([0, 1, 2])
  })

  it('odd 为第 1/3/5 页（0 基偶数索引）', () => {
    expect(resolvePageRule({ type: 'odd' }, 5)).toEqual([0, 2, 4])
  })

  it('even 为第 2/4 页（0 基奇数索引）', () => {
    expect(resolvePageRule({ type: 'even' }, 5)).toEqual([1, 3])
  })

  it('range 为 1-based 闭区间', () => {
    expect(resolvePageRule({ type: 'range', start: 2, end: 4 }, 5)).toEqual([1, 2, 3])
  })

  it('未传规则时退化为第 0 页（旧模板兼容）', () => {
    expect(resolvePageRule(undefined, 5)).toEqual([0])
  })

  it('空文档返回空数组', () => {
    expect(resolvePageRule({ type: 'all' }, 0)).toEqual([])
  })
})

describe('selectKeywordMatches 关键字匹配策略', () => {
  const matches = ['a', 'b', 'c']
  it('all 返回全部', () => expect(selectKeywordMatches(matches, 'all')).toEqual(matches))
  it('first 只取首个', () => expect(selectKeywordMatches(matches, 'first')).toEqual(['a']))
  it('last 只取末尾', () => expect(selectKeywordMatches(matches, 'last')).toEqual(['c']))
  it('空候选返回空', () => expect(selectKeywordMatches([], 'all')).toEqual([]))
})
