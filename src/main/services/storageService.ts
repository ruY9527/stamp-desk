/**
 * 存储服务模块
 * 【BUG-14 主进程模块化拆分】负责印章库与模板的安全读写持久化
 *
 * 【BUG-13 安全加固】：
 * - templateId 严格白名单校验，仅允许 /^[a-zA-Z0-9_-]+$/
 * - path.resolve 后校验目标文件必须位于 templatesDir 之内，杜绝 ../ 路径穿越
 */

import { app } from 'electron'
import fs from 'fs/promises'
import path from 'path'
import type { StampConfig, StampTemplate, StampBundle, WatchConfig, WatchRule, AppPrefs } from '../../types'

/** templateId 白名单：仅字母、数字、下划线、连字符 */
const TEMPLATE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/

/** 按目标路径串行化写入队列，避免并发覆写与读改写竞态 */
const writeQueues = new Map<string, Promise<unknown>>()

function enqueuePathWrite<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(filePath).toLowerCase()
  const prev = writeQueues.get(key) || Promise.resolve()
  const next = prev.catch(() => {}).then(task)
  writeQueues.set(key, next)
  void next.finally(() => {
    if (writeQueues.get(key) === next) writeQueues.delete(key)
  })
  return next
}

/** 原子写 JSON 文件（先建目录 → 写临时文件 → rename 替换，失败清理临时文件） */
async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    await fs.writeFile(tmpPath, content, 'utf-8')
    await fs.rename(tmpPath, filePath)
  } catch (err) {
    try {
      await fs.unlink(tmpPath)
    } catch {
      // 忽略临时文件清理失败
    }
    throw err
  }
}

/** 获取模板存储目录 */
function getTemplatesDir(): string {
  return path.join(app.getPath('userData'), 'templates')
}

/** 获取印章库文件路径 */
function getStampsPath(): string {
  return path.join(app.getPath('userData'), 'stamps.json')
}

/**
 * 【BUG-13】解析并校验模板文件路径，防止路径穿越
 * @param templateId 模板 ID
 * @returns 安全的绝对路径；非法时抛出中文错误
 */
function resolveTemplatePath(templateId: string): string {
  if (typeof templateId !== 'string' || !TEMPLATE_ID_PATTERN.test(templateId)) {
    throw new Error('非法的模板 ID')
  }
  const templatesDir = getTemplatesDir()
  const filePath = path.resolve(templatesDir, `${templateId}.json`)
  // path.resolve 后必须仍位于 templatesDir 内
  if (path.dirname(filePath) !== path.resolve(templatesDir)) {
    throw new Error('非法的模板路径')
  }
  return filePath
}

/** 保存模板到本地文件 */
export async function saveTemplate(template: StampTemplate): Promise<boolean> {
  try {
    const filePath = resolveTemplatePath(template.id)
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(template, null, 2)))
    return true
  } catch {
    return false
  }
}

/** 加载指定模板 */
export async function loadTemplate(templateId: string): Promise<StampTemplate | null> {
  try {
    const filePath = resolveTemplatePath(templateId)
    const content = await fs.readFile(filePath, 'utf-8')
    return JSON.parse(content) as StampTemplate
  } catch {
    return null
  }
}

/** 删除指定模板 */
export async function deleteTemplate(templateId: string): Promise<boolean> {
  try {
    const filePath = resolveTemplatePath(templateId)
    await fs.unlink(filePath)
    return true
  } catch {
    return false
  }
}

/** 获取所有模板列表 */
export async function listTemplates(): Promise<StampTemplate[]> {
  try {
    const templatesDir = getTemplatesDir()
    await fs.mkdir(templatesDir, { recursive: true })
    const files = await fs.readdir(templatesDir)
    const templates: StampTemplate[] = []
    for (const file of files) {
      if (file.endsWith('.json')) {
        try {
          const content = await fs.readFile(path.join(templatesDir, file), 'utf-8')
          templates.push(JSON.parse(content) as StampTemplate)
        } catch {
          // 单个模板解析失败不影响整体列表
        }
      }
    }
    return templates
  } catch {
    return []
  }
}

/** 保存印章库（串行 + 原子写，防止大图并发截断损毁） */
export async function saveStamps(stamps: StampConfig[]): Promise<boolean> {
  try {
    const filePath = getStampsPath()
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(stamps, null, 2)))
    return true
  } catch {
    return false
  }
}

/**
 * 原子更新印章库（在同一路径队列内读-改-写，供热文件夹推进编号章起始号而不覆写 GUI 新改动）
 */
export async function updateStampsAtomic(
  updater: (current: StampConfig[]) => StampConfig[] | null
): Promise<boolean> {
  const filePath = getStampsPath()
  try {
    return await enqueuePathWrite(filePath, async () => {
      const current = await loadStamps()
      const next = updater(current)
      if (!next) return false
      await atomicWriteFile(filePath, JSON.stringify(next, null, 2))
      return true
    })
  } catch {
    return false
  }
}

/** 加载印章库；文件不存在或解析失败返回空数组 */
export async function loadStamps(): Promise<StampConfig[]> {
  try {
    const content = await fs.readFile(getStampsPath(), 'utf-8')
    const parsed = JSON.parse(content)
    return Array.isArray(parsed) ? (parsed as StampConfig[]) : []
  } catch {
    return []
  }
}

/**
 * 【FEAT-07】合并导入备份：按 ID 去重（已存在则跳过），写回本地库。
 * @returns 实际新增的印章与模板数量
 */
export async function importBundle(
  bundle: StampBundle
): Promise<{ stamps: number; templates: number }> {
  // 校验结构
  if (!bundle || !Array.isArray(bundle.stamps) || !Array.isArray(bundle.templates)) {
    throw new Error('备份文件格式不正确')
  }
  // 合并印章：按 id 去重
  const currentStamps = await loadStamps()
  const stampIds = new Set(currentStamps.map((s) => s.id))
  let addedStamps = 0
  for (const s of bundle.stamps) {
    if (!s || typeof s.id !== 'string' || stampIds.has(s.id)) continue
    currentStamps.push(s)
    stampIds.add(s.id)
    addedStamps++
  }
  if (addedStamps > 0) await saveStamps(currentStamps)

  // 合并模板：按 id 去重，逐个写文件（复用路径安全校验）
  let addedTemplates = 0
  for (const t of bundle.templates) {
    if (!t || typeof t.id !== 'string' || !TEMPLATE_ID_PATTERN.test(t.id)) continue
    try {
      await fs.access(resolveTemplatePath(t.id))
      // 已存在则跳过
      continue
    } catch {
      // 不存在，写入
    }
    if (await saveTemplate(t)) addedTemplates++
  }
  return { stamps: addedStamps, templates: addedTemplates }
}

/** 【FEAT-10】热文件夹配置持久化路径 */
function getWatchConfigPath(): string {
  return path.join(app.getPath('userData'), 'watch-config.json')
}

/** 【FEAT-10】保存热文件夹配置 */
export async function saveWatchConfig(config: WatchConfig): Promise<boolean> {
  try {
    const filePath = getWatchConfigPath()
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(config, null, 2)))
    return true
  } catch {
    return false
  }
}

/** 【FEAT-10】读取热文件夹配置；不存在返回 null */
export async function loadWatchConfig(): Promise<WatchConfig | null> {
  try {
    const content = await fs.readFile(getWatchConfigPath(), 'utf-8')
    return JSON.parse(content) as WatchConfig
  } catch {
    return null
  }
}

/** 【FEAT-10】清除热文件夹配置 */
export async function clearWatchConfig(): Promise<void> {
  try {
    await fs.unlink(getWatchConfigPath())
  } catch {
    // 文件不存在时忽略
  }
}

/** 【FEAT-22】多规则配置文件路径 */
function getWatchRulesPath(): string {
  return path.join(app.getPath('userData'), 'watch-rules.json')
}

/**
 * 【FEAT-22】读取热文件夹规则数组。
 * 文件不存在 / 解析失败返回空数组，由调用方决定是否从旧配置迁移。
 */
export async function loadWatchRules(): Promise<WatchRule[]> {
  try {
    const content = await fs.readFile(getWatchRulesPath(), 'utf-8')
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (r): r is WatchRule =>
        !!r && typeof r.id === 'string' && typeof r.watchDir === 'string' && typeof r.templateId === 'string'
    )
  } catch {
    return []
  }
}

/** 【FEAT-22】保存热文件夹规则数组 */
export async function saveWatchRules(rules: WatchRule[]): Promise<boolean> {
  try {
    const filePath = getWatchRulesPath()
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(rules, null, 2)))
    return true
  } catch {
    return false
  }
}

/** 【FEAT-22】应用偏好文件路径（托盘常驻等） */
function getAppPrefsPath(): string {
  return path.join(app.getPath('userData'), 'app-prefs.json')
}

function normalizePrefLocale(raw: unknown): AppPrefs['locale'] {
  if (raw === 'zh-CN' || raw === 'en-US') return raw
  return undefined
}

function normalizeAfterExportAction(raw: unknown): AppPrefs['afterExportAction'] {
  if (raw === 'none' || raw === 'reveal' || raw === 'open') return raw
  return undefined
}

/** 【FEAT-22】读取应用偏好，缺失字段用默认值兜底（向后兼容旧版本无此文件） */
export async function loadAppPrefs(): Promise<AppPrefs> {
  const fallback: AppPrefs = { minimizeToTray: false, trayPrompted: false, openAtLogin: false }
  try {
    const content = await fs.readFile(getAppPrefsPath(), 'utf-8')
    const parsed = JSON.parse(content) as Partial<AppPrefs>
    const locale = normalizePrefLocale(parsed.locale)
    const afterExportAction = normalizeAfterExportAction(parsed.afterExportAction)
    return {
      minimizeToTray: parsed.minimizeToTray === true,
      trayPrompted: parsed.trayPrompted === true,
      openAtLogin: parsed.openAtLogin === true,
      ...(locale ? { locale } : {}),
      ...(afterExportAction ? { afterExportAction } : {}),
    }
  } catch {
    return fallback
  }
}

/** 【FEAT-22/33/40/75】保存应用偏好（串行队列内读-改-写，保留 locale 与 afterExportAction） */
export async function saveAppPrefs(patch: Partial<AppPrefs>): Promise<AppPrefs> {
  const filePath = getAppPrefsPath()
  return enqueuePathWrite(filePath, async () => {
    const current = await loadAppPrefs()
    const nextLocale =
      patch.locale !== undefined ? normalizePrefLocale(patch.locale) : current.locale
    const nextAfterExport =
      patch.afterExportAction !== undefined
        ? normalizeAfterExportAction(patch.afterExportAction)
        : current.afterExportAction
    const next: AppPrefs = {
      minimizeToTray: patch.minimizeToTray ?? current.minimizeToTray,
      trayPrompted: patch.trayPrompted ?? current.trayPrompted,
      openAtLogin: patch.openAtLogin ?? current.openAtLogin,
      ...(nextLocale ? { locale: nextLocale } : {}),
      ...(nextAfterExport ? { afterExportAction: nextAfterExport } : {}),
    }
    try {
      await atomicWriteFile(filePath, JSON.stringify(next, null, 2))
    } catch {
      // 写失败仍返回内存态，避免阻断 UI
    }
    return next
  })
}

/** 【FEAT-28】批量文件名自动路由规则路径 */
function getRoutingRulesPath(): string {
  return path.join(app.getPath('userData'), 'batch-routing-rules.json')
}

/** 【FEAT-28】读取批量路由规则 */
export async function loadRoutingRules(): Promise<import('../../core/batchRouter').BatchRoutingRule[]> {
  try {
    const content = await fs.readFile(getRoutingRulesPath(), 'utf-8')
    const parsed = JSON.parse(content)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** 【FEAT-28】保存批量路由规则 */
export async function saveRoutingRules(
  rules: import('../../core/batchRouter').BatchRoutingRule[]
): Promise<boolean> {
  try {
    const filePath = getRoutingRulesPath()
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(rules, null, 2)))
    return true
  } catch {
    return false
  }
}

/** 【FEAT-55】本机受信任证书白名单存储路径（仅存公钥指纹，不含私钥） */
function getTrustedCertsPath(): string {
  return path.join(app.getPath('userData'), 'trusted-certs.json')
}

/** 【FEAT-55】读取本机受信任证书白名单 */
export async function loadTrustedCerts(): Promise<import('../../core/verifyStatus').TrustedCertEntry[]> {
  try {
    const content = await fs.readFile(getTrustedCertsPath(), 'utf-8')
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is import('../../core/verifyStatus').TrustedCertEntry =>
        !!item &&
        typeof item.fingerprintSha256 === 'string' &&
        item.fingerprintSha256.length > 0 &&
        typeof item.subjectCN === 'string'
    )
  } catch {
    return []
  }
}

/** 【FEAT-55】添加受信任证书指纹（按指纹去重并更新备注） */
export async function addTrustedCert(
  entry: Omit<import('../../core/verifyStatus').TrustedCertEntry, 'addedAt'>
): Promise<import('../../core/verifyStatus').TrustedCertEntry[]> {
  const filePath = getTrustedCertsPath()
  return enqueuePathWrite(filePath, async () => {
    const list = await loadTrustedCerts()
    const fp = entry.fingerprintSha256.trim().toLowerCase()
    if (!fp) return list
    const nextItem: import('../../core/verifyStatus').TrustedCertEntry = {
      fingerprintSha256: fp,
      subjectCN: entry.subjectCN || '未知主体',
      issuerCN: entry.issuerCN || '未知颁发机构',
      ...(entry.note?.trim() ? { note: entry.note.trim() } : {}),
      addedAt: Date.now(),
    }
    const next = [nextItem, ...list.filter((c) => c.fingerprintSha256.toLowerCase() !== fp)]
    await atomicWriteFile(filePath, JSON.stringify(next, null, 2))
    return next
  })
}

/** 【FEAT-55】移除受信任证书指纹 */
export async function removeTrustedCert(
  fingerprintSha256: string
): Promise<import('../../core/verifyStatus').TrustedCertEntry[]> {
  const filePath = getTrustedCertsPath()
  return enqueuePathWrite(filePath, async () => {
    const list = await loadTrustedCerts()
    const fp = fingerprintSha256.trim().toLowerCase()
    const next = list.filter((c) => c.fingerprintSha256.toLowerCase() !== fp)
    await atomicWriteFile(filePath, JSON.stringify(next, null, 2))
    return next
  })
}

/** 【FEAT-61】印章组合预设存储路径 */
function getStampGroupsPath(): string {
  return path.join(app.getPath('userData'), 'stamp-groups.json')
}

/** 【FEAT-61】读取印章组合预设 */
export async function loadStampGroups(): Promise<import('../../core/stampGroup').StampGroup[]> {
  try {
    const content = await fs.readFile(getStampGroupsPath(), 'utf-8')
    const parsed = JSON.parse(content)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (g): g is import('../../core/stampGroup').StampGroup =>
        !!g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.items)
    )
  } catch {
    return []
  }
}

/** 【FEAT-61】保存印章组合预设 */
export async function saveStampGroups(
  groups: import('../../core/stampGroup').StampGroup[]
): Promise<boolean> {
  try {
    const filePath = getStampGroupsPath()
    await enqueuePathWrite(filePath, () => atomicWriteFile(filePath, JSON.stringify(groups, null, 2)))
    return true
  } catch {
    return false
  }
}
