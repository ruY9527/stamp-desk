/**
 * 本地签章台账服务（FEAT-23）
 *
 * 存储：<userData>/audit-ledger.jsonl，按行追加 JSON（JSON Lines）。
 * 优点：单条写入轻量，异常退出最多损坏最后一行，不影响历史记录。
 *
 * - 超过 5000 条时按记录时间归档到 audit-archive-YYYY-MM.jsonl 并保留最新记录；
 * - 源文件 SHA-256 用 Node 内置 crypto 异步计算（防抵赖核验）；
 * - 零原生编译依赖。
 */

import { app } from 'electron'
import fs from 'fs/promises'
import fsSync from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import type { AuditRecord, AuditRecordInput, AuditQueryFilter } from '../../types'
import { filterAuditRecords, isValidAuditRecord } from '../../core/auditExport'
import { computeAuditEntryHash, GENESIS_PREV_HASH } from '../../core/auditChain'

/** 单文件最大条数，超过后滚动归档 */
const MAX_RECORDS = 5000
/** 归档后保留的最新条数 */
const KEEP_AFTER_ARCHIVE = 2500

/** 模块级串行写队列，防止并发滚动归档丢记录/重复归档 */
let auditWriteQueue: Promise<unknown> = Promise.resolve()

function enqueueAuditWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = auditWriteQueue.catch(() => {}).then(task)
  auditWriteQueue = next
  return next
}

/** 台账文件路径 */
export function getLedgerPath(): string {
  return path.join(app.getPath('userData'), 'audit-ledger.jsonl')
}

/** 生成记录 ID */
function makeId(ts: number): string {
  return `aud_${ts}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 计算文件 SHA-256（完整 64 位十六进制）。
 * 读取失败返回 undefined（例如虚拟文档路径 / 文件已被移走）。
 */
export async function hashFile(filePath: string): Promise<string | undefined> {
  if (!filePath) return undefined
  try {
    const buffer = await fs.readFile(filePath)
    return createHash('sha256').update(buffer).digest('hex')
  } catch {
    return undefined
  }
}

/** 解析单个 JSONL 文件中的有效台账记录 */
async function readJsonlFile(filePath: string): Promise<AuditRecord[]> {
  try {
    const content = await fs.readFile(filePath, 'utf-8')
    const out: AuditRecord[] = []
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed)
        if (isValidAuditRecord(parsed)) out.push(parsed)
      } catch {
        // 坏行跳过，保证后续记录可读
      }
    }
    return out
  } catch {
    return []
  }
}

/** 读取主台账与全部历史归档文件（按 id 去重） */
async function readAll(includeArchives = false): Promise<AuditRecord[]> {
  const ledgerPath = getLedgerPath()
  const records = await readJsonlFile(ledgerPath)
  if (!includeArchives) return records

  const seen = new Set(records.map((r) => r.id))
  try {
    const dir = path.dirname(ledgerPath)
    const files = await fs.readdir(dir)
    const archives = files
      .filter((f) => /^audit-archive-\d{4}-\d{2}\.jsonl$/.test(f))
      .sort()
      .reverse()
    for (const file of archives) {
      const archived = await readJsonlFile(path.join(dir, file))
      for (const rec of archived) {
        if (!seen.has(rec.id)) {
          seen.add(rec.id)
          records.push(rec)
        }
      }
    }
  } catch {
    // 忽略归档目录读取失败
  }
  return records
}

/**
 * 滚动归档：有效记录数超过阈值时，把较早的记录按「年-月」写入归档文件，
 * 台账主文件用临时文件原子替换只保留最新 KEEP_AFTER_ARCHIVE 条。
 * 必须在 auditWriteQueue 串行锁内调用。
 */
async function rollIfNeeded(): Promise<void> {
  const ledgerPath = getLedgerPath()
  const records = await readJsonlFile(ledgerPath)
  if (records.length <= MAX_RECORDS) return

  // 按时间升序，切分出需要归档的旧记录
  const sorted = [...records].sort((a, b) => a.timestamp - b.timestamp)
  const cutIndex = Math.max(0, sorted.length - KEEP_AFTER_ARCHIVE)
  const archivePart = sorted.slice(0, cutIndex)
  const keepPart = sorted.slice(cutIndex)

  const groups = new Map<string, AuditRecord[]>()
  for (const r of archivePart) {
    const d = new Date(r.timestamp)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const list = groups.get(key) || []
    list.push(r)
    groups.set(key, list)
  }

  const dir = path.dirname(ledgerPath)
  for (const [key, list] of groups) {
    const archivePath = path.join(dir, `audit-archive-${key}.jsonl`)
    const payload = list.map((r) => JSON.stringify(r)).join('\n') + '\n'
    await fs.appendFile(archivePath, payload, 'utf-8')
  }

  const tmpPath = `${ledgerPath}.${process.pid}.${Date.now()}.tmp`
  const keepPayload = keepPart.map((r) => JSON.stringify(r)).join('\n') + (keepPart.length > 0 ? '\n' : '')
  await fs.writeFile(tmpPath, keepPayload, 'utf-8')
  await fs.rename(tmpPath, ledgerPath)
}

/**
 * 追加一条台账记录（自动补 id 与时间戳，在模块级串行队列中安全写盘与归档）。
 * @returns 是否写入成功
 */
export async function appendAuditRecord(input: AuditRecordInput): Promise<boolean> {
  return enqueueAuditWrite(async () => {
    try {
      const ts = typeof input.timestamp === 'number' && Number.isFinite(input.timestamp) ? input.timestamp : Date.now()
      // 【FEAT-32】落盘前补算输出文件 SHA-256，支持后续直接拖入已盖章 PDF 溯源核验
      let outputSha256 = input.outputSha256
      if (!outputSha256 && input.status === 'success' && input.outputPath) {
        outputSha256 = await hashFile(input.outputPath)
      }
      const existing = await readJsonlFile(getLedgerPath())
      const lastChained = [...existing].reverse().find((r) => typeof r.entryHash === 'string' && r.entryHash)
      const prevHash = lastChained?.entryHash || GENESIS_PREV_HASH

      const baseRecord: AuditRecord = {
        ...input,
        outputSha256,
        id: input.id || makeId(ts),
        timestamp: ts,
        stampNames: Array.from(new Set((input.stampNames || []).filter(Boolean))),
        prevHash,
      }
      const record: AuditRecord = {
        ...baseRecord,
        entryHash: computeAuditEntryHash(baseRecord, prevHash),
      }
      const dir = path.dirname(getLedgerPath())
      await fs.mkdir(dir, { recursive: true })
      await fs.appendFile(getLedgerPath(), JSON.stringify(record) + '\n', 'utf-8')
      await rollIfNeeded()
      return true
    } catch {
      return false
    }
  })
}

/**
 * 便捷入口：对源文件做 SHA-256 后写入台账（允许传入预计算的 sourceSha256 避免文件移动/覆写后哈希丢失）。
 * 单文件 / 批量 / 热文件夹 / CLI 四条链路共用。
 */
export async function appendAuditRecordFromFile(
  params: Omit<
    AuditRecordInput,
    'id' | 'timestamp' | 'sourceSha256' | 'sourceFileName' | 'sourceFilePath'
  > & {
    sourceFilePath: string
    sourceSha256?: string
  }
): Promise<void> {
  const sha = params.sourceSha256 ?? (await hashFile(params.sourceFilePath))
  await appendAuditRecord({
    ...params,
    timestamp: Date.now(),
    sourceFileName: path.basename(params.sourceFilePath || ''),
    sourceSha256: sha,
  })
}

/** 按条件查询台账（有关键字或时间范围筛选时同步检索归档文件，默认最多返回最新 2000 条） */
export async function queryAuditRecords(filter: AuditQueryFilter = {}): Promise<AuditRecord[]> {
  const includeArchives = Boolean(filter.keyword || filter.from != null || filter.to != null)
  const all = await readAll(includeArchives)
  return filterAuditRecords(all, { limit: 2000, ...filter })
}

/** 清空台账（串行队列内清空主台账，保留文件本身避免句柄失效） */
export async function clearAuditRecords(): Promise<boolean> {
  return enqueueAuditWrite(async () => {
    try {
      const ledgerPath = getLedgerPath()
      await fs.mkdir(path.dirname(ledgerPath), { recursive: true })
      await fs.writeFile(ledgerPath, '', 'utf-8')
      return true
    } catch {
      return false
    }
  })
}

/** 【FEAT-32】按 SHA-256 精确查找本地签章台账（覆盖主台账及全部历史归档文件） */
export async function findAuditBySha256(sha256: string): Promise<AuditRecord[]> {
  if (!sha256) return []
  const target = sha256.toLowerCase()
  const all = await readAll(true)
  return all
    .filter(
      (r) =>
        r.outputSha256?.toLowerCase() === target || r.sourceSha256?.toLowerCase() === target
    )
    .sort((a, b) => b.timestamp - a.timestamp)
}

/** 台账文件是否存在（供 UI 判断是否已有记录） */
export function ledgerExists(): boolean {
  try {
    return fsSync.existsSync(getLedgerPath())
  } catch {
    return false
  }
}
