import { describe, it, expect } from 'vitest'
import { findLockedStampIds, collectTemplateStampIds } from '../src/core/pinGuard'

describe('pinGuard (FEAT-43)', () => {
  const stamps = [
    { id: 's-open', name: '普通章' },
    { id: 's-pin', name: '公章', pinHash: 'abc', pinSalt: 'def' },
  ]

  it('identifies PIN-protected stamps not unlocked in session', () => {
    expect(findLockedStampIds(['s-open', 's-pin'], stamps, [])).toEqual(['s-pin'])
    expect(findLockedStampIds(['s-open', 's-pin'], stamps, ['s-pin'])).toEqual([])
  })

  it('collects stamp ids from regular, cross-page, and keyword rules', () => {
    const ids = collectTemplateStampIds({
      stamps: [{ stampConfigId: 'a' }],
      crossPageStamps: [{ stampConfigId: 'b' }],
      keywordRules: [{ stampConfigId: 'a' }, { stampConfigId: 'c' }],
    })
    expect(ids.sort()).toEqual(['a', 'b', 'c'])
  })
})
