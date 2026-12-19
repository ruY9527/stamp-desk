/**
 * 印章使用权限 PIN 锁纯函数层（FEAT-35）
 *
 * 零依赖：不 import node:crypto / electron / react，
 * 供主进程、渲染进程与 Vitest 单测共用。
 *
 * 设计：
 * - PIN 明文仅在内存中短暂用于计算哈希，严禁落盘或写日志；
 * - 使用纯 JS SHA-256（加随机盐 + 多轮迭代）存储摘要，避免引入原生依赖；
 * - 恒定时间字符串比对，降低时序侧信道风险。
 */

/** PIN 码合法性规则：4~8 位数字 */
const PIN_REGEX = /^\d{4,8}$/

/** 迭代次数：本地防暴力与快速校验的平衡 */
const HASH_ROUNDS = 1024

export function isValidPinFormat(pin: string): boolean {
  return PIN_REGEX.test(pin.trim())
}

/** 生成随机十六进制盐值 */
export function generatePinSalt(length = 16): string {
  const bytes = new Uint8Array(length)
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** 纯 JS SHA-256 实现（UTF-8 字符串 → 64 位小写十六进制） */
export function sha256Hex(input: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]

  const utf8 = new TextEncoder().encode(input)
  const bitLen = utf8.length * 8
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64
  const msg = new Uint8Array(paddedLen)
  msg.set(utf8)
  msg[utf8.length] = 0x80
  const view = new DataView(msg.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  const w = new Uint32Array(64)
  const rrot = (x: number, n: number) => (x >>> n) | (x << (32 - n))

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rrot(w[i - 15], 7) ^ rrot(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rrot(w[i - 2], 17) ^ rrot(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let [a, b, c, d, e, f, g, h] = H
    for (let i = 0; i < 64; i++) {
      const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    H[0] = (H[0] + a) >>> 0
    H[1] = (H[1] + b) >>> 0
    H[2] = (H[2] + c) >>> 0
    H[3] = (H[3] + d) >>> 0
    H[4] = (H[4] + e) >>> 0
    H[5] = (H[5] + f) >>> 0
    H[6] = (H[6] + g) >>> 0
    H[7] = (H[7] + h) >>> 0
  }

  return H.map((v) => v.toString(16).padStart(8, '0')).join('')
}

/** 计算加盐多轮 SHA-256 哈希 */
export function hashPin(pin: string, salt: string): string {
  const normalized = pin.trim()
  let digest = `${salt}:${normalized}`
  for (let i = 0; i < HASH_ROUNDS; i++) {
    digest = sha256Hex(`${salt}:${i}:${digest}`)
  }
  return digest
}

/** 恒定时间字符串比较 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

/** 校验用户输入的 PIN 是否与已保存的盐值哈希匹配 */
export function verifyPin(pin: string, expectedHash: string | undefined, salt: string | undefined): boolean {
  if (!expectedHash || !salt) return true
  if (!pin) return false
  const actual = hashPin(pin, salt)
  return timingSafeEqualStr(actual, expectedHash)
}

/** 判断印章是否启用了 PIN 保护 */
export function isStampPinProtected(stamp: { pinHash?: string; pinSalt?: string } | null | undefined): boolean {
  return Boolean(stamp?.pinHash && stamp?.pinSalt)
}
