import { describe, it, expect } from 'vitest'
import { formatPageNumberText, resolvePageNumberX } from '../src/core/pageNumberStamp'

describe('pageNumberStamp (FEAT-45)', () => {
  it('formats page numbers with offset and skipFirst', () => {
    expect(formatPageNumberText({ pattern: '第 {page} 页 / 共 {total} 页', pageIndex: 0, totalPages: 5 })).toBe(
      '第 1 页 / 共 5 页'
    )
    expect(
      formatPageNumberText({ pattern: '{page}/{total}', pageIndex: 0, totalPages: 5, skipFirst: true })
    ).toBe('')
    expect(
      formatPageNumberText({ pattern: '{page}/{total}', pageIndex: 2, totalPages: 5, startAt: 10 })
    ).toBe('12/14')
  })

  it('computes normalized horizontal position by alignment', () => {
    expect(resolvePageNumberX('left', 0.2, 0.05)).toBeCloseTo(0.05)
    expect(resolvePageNumberX('center', 0.2)).toBeCloseTo(0.4)
    expect(resolvePageNumberX('right', 0.2, 0.05)).toBeCloseTo(0.75)
  })
})
