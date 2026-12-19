import { describe, it, expect } from 'vitest'
import { hasCliFlag, parseCliArgs } from '../src/core/cliArgs'

describe('cliArgs (FEAT-39)', () => {
  it('detects CLI invocation flags', () => {
    expect(hasCliFlag(['app.exe'])).toBe(false)
    expect(hasCliFlag(['app.exe', 'doc.pdf'])).toBe(false)
    expect(hasCliFlag(['app.exe', '--cli', '--input', 'a.pdf'])).toBe(true)
    expect(hasCliFlag(['app.exe', '--help'])).toBe(true)
    expect(hasCliFlag(['app.exe', '-v'])).toBe(true)
  })

  it('parses full CLI run arguments', () => {
    const res = parseCliArgs([
      'app.exe',
      '--cli',
      '-i', 'in.pdf',
      '-t', '合同章模板',
      '-o', 'out.pdf',
      '--flatten',
      '--dpi', '300',
      '--json',
    ])
    expect(res.mode).toBe('run')
    expect(res.input).toBe('in.pdf')
    expect(res.template).toBe('合同章模板')
    expect(res.output).toBe('out.pdf')
    expect(res.flatten).toBe(true)
    expect(res.dpi).toBe(300)
    expect(res.json).toBe(true)
  })

  it('reports missing required arguments and invalid dpi', () => {
    expect(parseCliArgs(['app.exe', '--cli', '--input', 'a.pdf']).mode).toBe('error')
    expect(
      parseCliArgs(['app.exe', '--cli', '-i', 'a.pdf', '-t', 'tpl', '-o', 'b.pdf', '--dpi', '120']).mode
    ).toBe('error')
  })

  it('handles help and version modes', () => {
    expect(parseCliArgs(['app.exe', '--help']).mode).toBe('help')
    expect(parseCliArgs(['app.exe', '--version']).mode).toBe('version')
  })
})
