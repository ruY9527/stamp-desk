import { describe, it, expect } from 'vitest'
import { shouldProcessWatchFile } from '../src/core/watchRules'

describe('shouldProcessWatchFile (FEAT-29)', () => {
  it('自动忽略临时文件、隐藏文件与非 PDF 文件', () => {
    expect(shouldProcessWatchFile('~$合同.pdf', {})).toBe(false)
    expect(shouldProcessWatchFile('.hidden.pdf', {})).toBe(false)
    expect(shouldProcessWatchFile('doc.pdf.tmp', {})).toBe(false)
    expect(shouldProcessWatchFile('doc.pdf.crdownload', {})).toBe(false)
    expect(shouldProcessWatchFile('image.png', {})).toBe(false)
    expect(shouldProcessWatchFile('normal.pdf', {})).toBe(true)
  })

  it('支持 includePattern 与 excludePattern 通配符过滤', () => {
    const rule = {
      includePattern: '*合同*.pdf,*协议*.pdf',
      excludePattern: '*草稿*.pdf,*_盖章.pdf',
    }
    expect(shouldProcessWatchFile('2026采购合同.pdf', rule)).toBe(true)
    expect(shouldProcessWatchFile('保密协议.pdf', rule)).toBe(true)
    expect(shouldProcessWatchFile('2026采购合同_草稿.pdf', rule)).toBe(false)
    expect(shouldProcessWatchFile('2026采购合同_盖章.pdf', rule)).toBe(false)
    expect(shouldProcessWatchFile('报销单.pdf', rule)).toBe(false)
  })
})
