import { describe, it, expect } from 'vitest'
import { findTabByPath, nextActiveTabId, tabDisplayName, cloneStampForPaste } from '../src/core/docTabs'

describe('docTabs (FEAT-37 / FEAT-38)', () => {
  const tabs = [
    { id: 't1', filePath: 'D:\\Docs\\A.pdf', fileName: 'A.pdf' },
    { id: 't2', filePath: 'D:\\Docs\\B.pdf', fileName: 'B.pdf' },
    { id: 't3', filePath: 'D:\\Docs\\C.pdf', fileName: 'C.pdf' },
  ]

  it('finds tab case-insensitively by file path', () => {
    expect(findTabByPath(tabs, 'd:\\docs\\b.pdf')?.id).toBe('t2')
    expect(findTabByPath(tabs, 'd:\\docs\\missing.pdf')).toBeUndefined()
  })

  it('selects next active tab when closing', () => {
    expect(nextActiveTabId(tabs, 't1', 't1')).toBe('t2')
    expect(nextActiveTabId(tabs, 't3', 't3')).toBe('t2')
    expect(nextActiveTabId(tabs, 't2', 't1')).toBe('t1')
    expect(nextActiveTabId([tabs[0]], 't1', 't1')).toBeNull()
  })

  it('extracts display name from unix or windows path', () => {
    expect(tabDisplayName('C:\\foo\\bar\\contract.pdf')).toBe('contract.pdf')
    expect(tabDisplayName('/tmp/demo.pdf')).toBe('demo.pdf')
    expect(tabDisplayName(undefined, 'Untitled')).toBe('Untitled')
  })

  it('clones stamp layout item with new id and target page', () => {
    const src = { id: 's1', stampConfigId: 'c1', position: { x: 0.1, y: 0.2, width: 0.2, height: 0.2, rotation: 0, pageIndex: 3 } }
    const copy = cloneStampForPaste(src, 0, () => 's-new')
    expect(copy.id).toBe('s-new')
    expect(copy.position.pageIndex).toBe(0)
    expect(src.position.pageIndex).toBe(3)
  })
})
