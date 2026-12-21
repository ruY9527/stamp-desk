import { describe, it, expect } from 'vitest'
import { getMessageKeys, normalizeLocale, toggleLocale, translate } from '../src/core/i18n'

describe('i18n (FEAT-40 / FEAT-42)', () => {
  it('keeps zh-CN and en-US key sets in strict parity', () => {
    expect(getMessageKeys('en-US')).toEqual(getMessageKeys('zh-CN'))
  })

  it('normalizes browser locale strings', () => {
    expect(normalizeLocale('en-US')).toBe('en-US')
    expect(normalizeLocale('en-GB')).toBe('en-US')
    expect(normalizeLocale('zh-CN')).toBe('zh-CN')
    expect(normalizeLocale(undefined)).toBe('zh-CN')
  })

  it('translates known keys with interpolation and falls back gracefully', () => {
    expect(translate('zh-CN', 'toolbar.openPdf')).toBe('打开 PDF')
    expect(translate('en-US', 'toolbar.openPdf')).toBe('Open PDF')
    expect(translate('en-US', 'batch.pinLockedWarning', { count: 2 })).toContain('2')
    expect(translate('en-US', 'missing.key')).toBe('missing.key')
  })

  it('toggles between zh-CN and en-US', () => {
    expect(toggleLocale('zh-CN')).toBe('en-US')
    expect(toggleLocale('en-US')).toBe('zh-CN')
  })
})
