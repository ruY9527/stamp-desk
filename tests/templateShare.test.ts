import { describe, it, expect } from 'vitest'
import {
  buildSharedTemplatePackage,
  parseSharedTemplatePackage,
  TEMPLATE_SHARE_FORMAT,
} from '../src/core/templateShare'

describe('templateShare (FEAT-44)', () => {
  const tpl = {
    id: 'tpl_1',
    name: '采购合同',
    stamps: [{ stampConfigId: 's1', position: { x: 0.5, y: 0.5 } }],
  }
  const stamps = [
    {
      id: 's1',
      name: '公章',
      imageBase64: 'BASE64DATA',
      defaultWidth: 200,
      defaultHeight: 200,
    },
    {
      id: 's2',
      name: '无关印章',
      imageBase64: 'OTHER',
      defaultWidth: 100,
      defaultHeight: 100,
    },
  ]

  it('exports redacted template package without stamp image data', () => {
    const pkg = buildSharedTemplatePackage(tpl, stamps, { includeStamps: false, now: 123 })
    expect(pkg.format).toBe(TEMPLATE_SHARE_FORMAT)
    expect(pkg.redacted).toBe(true)
    expect(pkg.stamps).toHaveLength(1)
    expect(pkg.stamps[0].imageBase64).toBeUndefined()
  })

  it('exports full package and round-trips through parser', () => {
    const pkg = buildSharedTemplatePackage(tpl, stamps, { includeStamps: true, now: 123 })
    const parsed = parseSharedTemplatePackage(JSON.stringify(pkg))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.data.stamps[0].imageBase64).toBe('BASE64DATA')
    }
  })

  it('rejects malformed or wrong-format payloads', () => {
    expect(parseSharedTemplatePackage('not json').ok).toBe(false)
    expect(parseSharedTemplatePackage(JSON.stringify({ format: 'wrong' })).ok).toBe(false)
  })
})
