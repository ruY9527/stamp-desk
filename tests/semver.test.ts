import { describe, it, expect } from 'vitest'
import { compareSemver, isNewerVersion, parseSemver } from '../src/core/semver'

describe('semver (FEAT-33)', () => {
  it('解析标准版本号与带 v 前缀、预发布标签版本号', () => {
    expect(parseSemver('v1.3.0')).toEqual({ major: 1, minor: 3, patch: 0, prerelease: '' })
    expect(parseSemver('1.3.0-beta.1')).toEqual({ major: 1, minor: 3, patch: 0, prerelease: 'beta.1' })
    expect(parseSemver('invalid')).toBeNull()
  })

  it('正确比较主/次/修订号与预发布优先级', () => {
    expect(compareSemver('1.3.0', '1.2.9')).toBe(1)
    expect(compareSemver('1.2.0', '1.3.0')).toBe(-1)
    expect(compareSemver('v1.3.0', '1.3.0')).toBe(0)
    expect(compareSemver('1.3.0', '1.3.0-rc.1')).toBe(1)
    expect(isNewerVersion('v1.4.0', '1.3.0')).toBe(true)
    expect(isNewerVersion('1.3.0-beta.1', '1.3.0')).toBe(false)
  })
})
