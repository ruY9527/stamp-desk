/**
 * 【FEAT-72】全量备份包 AES-256-GCM 加密与解密模块
 *
 * 零原生依赖：完全基于 Node 内置 crypto（PBKDF2-SHA256 + AES-256-GCM + 随机 salt/IV + authTag）。
 * 输出自描述 JSON 信封（.sdbundle.enc），同时 100% 兼容旧版明文 JSON 备份导入。
 */
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'crypto'

export const ENCRYPTED_BUNDLE_FORMAT = 'stampdesk-bundle-enc'
export const ENCRYPTED_BUNDLE_VERSION = 1
const PBKDF2_ITERATIONS = 120_000
const KEY_LEN = 32

export interface EncryptedBundleEnvelope {
  format: typeof ENCRYPTED_BUNDLE_FORMAT
  version: number
  kdf: 'pbkdf2-sha256'
  iterations: number
  salt: string
  iv: string
  tag: string
  ciphertext: string
}

/** 判断文本是否为加密备份包信封 */
export function isEncryptedBundleText(rawText: string): boolean {
  try {
    const obj = JSON.parse(rawText) as Partial<EncryptedBundleEnvelope>
    return (
      !!obj &&
      typeof obj === 'object' &&
      obj.format === ENCRYPTED_BUNDLE_FORMAT &&
      typeof obj.ciphertext === 'string' &&
      typeof obj.salt === 'string' &&
      typeof obj.iv === 'string' &&
      typeof obj.tag === 'string'
    )
  } catch {
    return false
  }
}

/** 使用口令将 JSON 文本加密为 AES-256-GCM 备份信封 */
export function encryptBundleJson(plainJson: string, password: string): EncryptedBundleEnvelope {
  if (!password || password.length < 4) {
    throw new Error('备份加密口令至少需要 4 位字符')
  }
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LEN, 'sha256')
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plainJson, 'utf-8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return {
    format: ENCRYPTED_BUNDLE_FORMAT,
    version: ENCRYPTED_BUNDLE_VERSION,
    kdf: 'pbkdf2-sha256',
    iterations: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  }
}

/** 解密 AES-256-GCM 备份信封为原始 JSON 文本 */
export function decryptBundleJson(envelope: EncryptedBundleEnvelope, password: string): string {
  if (envelope.format !== ENCRYPTED_BUNDLE_FORMAT) {
    throw new Error('无效的加密备份文件格式')
  }
  if (!password) {
    throw new Error('请输入备份文件解密口令')
  }
  const iterations =
    Number.isInteger(envelope.iterations) && envelope.iterations >= 10_000 && envelope.iterations <= 1_000_000
      ? envelope.iterations
      : PBKDF2_ITERATIONS
  const salt = Buffer.from(envelope.salt, 'base64')
  const iv = Buffer.from(envelope.iv, 'base64')
  const tag = Buffer.from(envelope.tag, 'base64')
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64')

  try {
    const key = pbkdf2Sync(password, salt, iterations, KEY_LEN, 'sha256')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return plain.toString('utf-8')
  } catch {
    throw new Error('备份解密失败：口令不正确或文件已损坏')
  }
}
