/**
 * 【FEAT-64】防篡改链式审计台账与用印统计纯函数层
 *
 * 零依赖：内建标准 FIPS 180-4 纯 JS SHA-256，支持主进程、渲染进程与 Vitest 同步调用，
 * 无需异步 WebCrypto 或 Node crypto 差异适配。
 */
import type { AuditRecord, AuditSource } from './auditExport'

export const GENESIS_PREV_HASH = '0'.repeat(64)

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function utf8ToBytes(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str)
  }
  const bytes: number[] = []
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i)
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff))
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      )
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return new Uint8Array(bytes)
}

/** 同步纯 JS SHA-256（返回 64 位小写 hex） */
export function sha256Hex(input: string): string {
  const bytes = utf8ToBytes(input)
  const bitLen = bytes.length * 8
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6)
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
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

    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('')
}

/** 计算单条台账记录的规范化摘要（包含 prevHash 形成防篡改哈希链） */
export function computeAuditEntryHash(record: AuditRecord, prevHash: string): string {
  const payload = JSON.stringify({
    prevHash,
    id: record.id,
    timestamp: record.timestamp,
    source: record.source,
    sourceFileName: record.sourceFileName,
    sourceFilePath: record.sourceFilePath,
    sourceSha256: record.sourceSha256 || '',
    outputPath: record.outputPath,
    outputSha256: record.outputSha256 || '',
    pageCount: record.pageCount,
    stampNames: Array.isArray(record.stampNames) ? record.stampNames : [],
    templateName: record.templateName || '',
    flattened: Boolean(record.flattened),
    signed: Boolean(record.signed),
    watermarked: Boolean(record.watermarked),
    status: record.status,
    error: record.error || '',
  })
  return sha256Hex(payload)
}

export interface AuditChainVerifyResult {
  /** 是否通过链式完整性校验 */
  intact: boolean
  /** 带链式哈希并参与校验的记录数 */
  checkedCount: number
  /** 历史旧版无哈希记录数（向后兼容，不视为篡改） */
  legacyCount: number
  /** 检测到哈希不匹配或断链的记录 ID 列表 */
  brokenIds: string[]
}

/**
 * 校验台账记录的防篡改哈希链（自动按时间升序排列，兼容历史无哈希记录）
 */
export function verifyAuditChain(records: AuditRecord[]): AuditChainVerifyResult {
  const ordered = [...records].sort((a, b) => a.timestamp - b.timestamp)
  let checkedCount = 0
  let legacyCount = 0
  const brokenIds: string[] = []
  let lastChainedHash: string | null = null

  for (const rec of ordered) {
    if (!rec.entryHash) {
      legacyCount++
      continue
    }
    checkedCount++
    const prevHash = rec.prevHash || GENESIS_PREV_HASH
    const expected = computeAuditEntryHash(rec, prevHash)
    const hashMatches = expected === rec.entryHash
    const linkMatches = lastChainedHash === null ? true : prevHash === lastChainedHash
    if (!hashMatches || !linkMatches) {
      brokenIds.push(rec.id)
    }
    lastChainedHash = rec.entryHash
  }

  return {
    intact: brokenIds.length === 0,
    checkedCount,
    legacyCount,
    brokenIds,
  }
}

export interface AuditSummaryStats {
  total: number
  successCount: number
  failedCount: number
  successRate: number
  bySource: Record<AuditSource, number>
  topStamps: Array<{ name: string; count: number }>
}

/** 聚合最近 N 天的用印统计数据（days <= 0 表示统计全部） */
export function summarizeAuditRecords(
  records: AuditRecord[],
  days = 30,
  now = Date.now()
): AuditSummaryStats {
  const cutoff = days > 0 ? now - days * 86_400_000 : 0
  const scoped = cutoff > 0 ? records.filter((r) => r.timestamp >= cutoff) : records
  const bySource: Record<AuditSource, number> = {
    single: 0,
    batch: 0,
    watch: 0,
    cli: 0,
  }
  const stampCounts = new Map<string, number>()
  let successCount = 0
  let failedCount = 0

  for (const r of scoped) {
    if (r.status === 'success') successCount++
    else failedCount++
    if (r.source in bySource) {
      bySource[r.source]++
    }
    for (const name of Array.isArray(r.stampNames) ? r.stampNames : []) {
      const clean = (name || '').trim()
      if (!clean) continue
      stampCounts.set(clean, (stampCounts.get(clean) || 0) + 1)
    }
  }

  const topStamps = Array.from(stampCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)

  const total = scoped.length
  return {
    total,
    successCount,
    failedCount,
    successRate: total > 0 ? Math.round((successCount / total) * 100) : 100,
    bySource,
    topStamps,
  }
}
