import { describe, it, expect } from 'vitest'
import {
  isValidPinFormat,
  generatePinSalt,
  hashPin,
  verifyPin,
  isStampPinProtected,
  sha256Hex,
  timingSafeEqualStr,
} from '../src/core/stampPin'

describe('stampPin (FEAT-35)', () => {
  it('validates 4-8 digit PIN format', () => {
    expect(isValidPinFormat('1234')).toBe(true)
    expect(isValidPinFormat('12345678')).toBe(true)
    expect(isValidPinFormat('123')).toBe(false)
    expect(isValidPinFormat('123456789')).toBe(false)
    expect(isValidPinFormat('12ab')).toBe(false)
  })

  it('computes standard SHA-256 hex digest', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  it('hashes and verifies salted PIN accurately', () => {
    const salt = generatePinSalt(16)
    expect(salt.length).toBe(32)
    const hash = hashPin('246810', salt)
    expect(verifyPin('246810', hash, salt)).toBe(true)
    expect(verifyPin('246811', hash, salt)).toBe(false)
    expect(verifyPin('', hash, salt)).toBe(false)
  })

  it('treats stamps without pinHash/pinSalt as unprotected', () => {
    expect(isStampPinProtected({})).toBe(false)
    expect(isStampPinProtected({ pinHash: 'a', pinSalt: 'b' })).toBe(true)
    expect(verifyPin('anything', undefined, undefined)).toBe(true)
  })

  it('compares strings safely', () => {
    expect(timingSafeEqualStr('abc', 'abc')).toBe(true)
    expect(timingSafeEqualStr('abc', 'abd')).toBe(false)
    expect(timingSafeEqualStr('abc', 'abcd')).toBe(false)
  })
})
