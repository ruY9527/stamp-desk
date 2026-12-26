/**
 * 热文件夹监控服务（FEAT-10 / FEAT-22 多规则升级）
 *
 * 使用 Node 原生 fs.watch 监控目录，500ms 防抖 + 文件写入完成检测，
 * 检测到新 PDF 后自动套用该规则绑定的模板盖章并按规则输出。
 *
 * 【FEAT-22】由「单条监控」重构为「多规则引擎」：
 * - 每条规则独立持有 fs.FSWatcher、防抖定时器、已处理集合（互不干扰）；
 * - 启动时自动把 v1.1 的 watch-config.json 迁移为 1 条默认规则；
 * - 禁止同一目录被两条启用规则同时监控（防止竞争写入）；
 * - 支持整体暂停 / 恢复（供系统托盘菜单使用）。
 *
 * 零原生编译依赖，全部使用 Node 内置 fs/path。
 */

import fs from 'fs'
import path from 'path'
import { Notification, safeStorage } from 'electron'
import type {
  WatchConfig,
  WatchLogEntry,
  WatchStatusSummary,
  WatchRule,
  StampTemplate,
  StampConfig,
} from '../../types'
import { buildOutputPath, resolveConflictPath } from '../../core/batchOutput'
import { resolvePageRule } from '../../core/pageRules'
import {
  validateWatchRules,
  normalizeWatchRule,
  migrateLegacyWatchConfig,
  findWatchDirConflict,
  shouldProcessWatchFile,
  normalizePathForCompare,
  DEFAULT_WATCH_NAME_PATTERN,
  DEFAULT_WATCH_CONFLICT_STRATEGY,
} from '../../core/watchRules'
import { nextSerialStartNumber } from '../../core/dynamicStamp'
import * as storageService from './storageService'
import * as signatureService from './signatureService'
import * as pdfService from './pdfService'
import { appendAuditRecordFromFile, hashFile } from './auditService'
import {
  renderDynamicStampsHeadless,
  searchKeywordsHeadless,
  rasterizePdfHeadless,
} from '../headlessWorker'
import type { StampDrawItem, CrossPageDrawItem } from './pdfService'

/** 防抖时长（ms） */
const DEBOUNCE_MS = 500
/** 文件写入完成检测间隔（ms） */
const SETTLE_INTERVAL_MS = 200
/** 最多等待写入完成的检测次数（200ms × 10 = 2s） */
const SETTLE_MAX_TRIES = 10

/** 日志发射器：由 IPC 层注入 webContents.send(IpcChannels.WATCH_LOG, entry) */
type LogEmitter = (entry: WatchLogEntry) => void
let logEmitter: LogEmitter | null = null

export function setLogEmitter(emitter: LogEmitter | null): void {
  logEmitter = emitter
}

/** 单条规则的运行时状态 */
interface WatchRuleRuntime {
  rule: WatchRule
  watcher: fs.FSWatcher | null
  /** filePath -> timer */
  debounceTimers: Map<string, NodeJS.Timeout>
  /** 已处理文件（归一化路径，不移动原文件时防止重复触发） */
  processedFiles: Set<string>
  /** 本服务生成的输出（归一化路径，防止 outputDir === watchDir 时死循环） */
  generatedOutputs: Set<string>
  /** 正在处理中的文件（归一化路径） */
  inProgress: Set<string>
  /** 规则内串行处理队列，避免并发出重号与覆盖 stamps.json */
  queue: Promise<void>
}

/** 规则 ID → 运行时 */
const runtimes = new Map<string, WatchRuleRuntime>()
/** 当前规则列表（与磁盘 watch-rules.json 同步） */
let rules: WatchRule[] = []
/** 单例加载 Promise，防止启动恢复与 IPC 并发竞态 */
let loadPromise: Promise<void> | null = null
/** 全局暂停标记（托盘「暂停全部监控」） */
let allPaused = false

/** 归一化路径键（兼容 Windows 盘符与大小写） */
function watchPathKey(p: string): string {
  return normalizePathForCompare(path.resolve(p))
}

/** 防止热文件夹输出直接覆盖源文件 */
function ensureWatchNonSourcePath(outputPath: string, sourcePath: string): string {
  if (watchPathKey(outputPath) === watchPathKey(sourcePath)) {
    const dir = path.dirname(outputPath)
    const ext = path.extname(outputPath) || '.pdf'
    const base = path.basename(outputPath, ext)
    return path.join(dir, `${base}_盖章_${Date.now()}${ext}`)
  }
  return outputPath
}

/** 判断目标文件路径是否位于目录（或其子目录）内 */
function isInsideDir(filePath: string, dirPath: string): boolean {
  const f = watchPathKey(filePath)
  const d = watchPathKey(dirPath)
  if (!f || !d) return false
  return f === d || f.startsWith(`${d}/`)
}

/** 【FEAT-29】桌面通知 3 秒聚合缓冲区，避免大批量投递弹窗轰炸 */
let notifyTimer: NodeJS.Timeout | null = null
let notifyOkCount = 0
let notifyFailCount = 0
let notifyLastRuleName = ''

function queueWatchNotification(rule: WatchRule, status: 'success' | 'failed'): void {
  if (rule.notify === false) return
  if (!Notification.isSupported()) return
  if (status === 'success') notifyOkCount++
  else notifyFailCount++
  notifyLastRuleName = rule.name
  if (notifyTimer) return
  notifyTimer = setTimeout(() => {
    const ok = notifyOkCount
    const fail = notifyFailCount
    const title = notifyLastRuleName ? `StampDesk · ${notifyLastRuleName}` : 'StampDesk 热文件夹'
    notifyOkCount = 0
    notifyFailCount = 0
    notifyTimer = null
    const parts: string[] = []
    if (ok > 0) parts.push(`成功自动盖章 ${ok} 份`)
    if (fail > 0) parts.push(`失败 ${fail} 份`)
    if (parts.length > 0) {
      try {
        new Notification({ title, body: parts.join('，') }).show()
      } catch {
        // 忽略系统通知权限异常
      }
    }
  }, 3000)
}

/** 写一条监控日志（带规则来源） */
function emitLog(
  rule: { id: string; name: string } | null,
  fileName: string,
  status: 'success' | 'failed',
  message: string
): void {
  const entry: WatchLogEntry = {
    time: Date.now(),
    fileName,
    status,
    message,
    ruleId: rule?.id,
    ruleName: rule?.name,
  }
  console.log(`[watch] ${status === 'success' ? 'OK' : 'ERR'} ${fileName}: ${message}`)
  logEmitter?.(entry)
}

/** 查询监控状态汇总 */
export function getWatchStatus(): WatchStatusSummary {
  const enabledRules = rules.filter((r) => r.enabled)
  const runningCount = Array.from(runtimes.values()).filter((rt) => rt.watcher !== null).length
  return {
    running: runningCount > 0,
    runningCount,
    rules: enabledRules,
  }
}

/** 当前规则列表（只读快照） */
export function getRules(): WatchRule[] {
  return rules.map((r) => ({ ...r }))
}

/**
 * 等待文件写入完成：连续两次 stat.size 相同即认为外部程序写完。
 */
async function waitUntilSettled(filePath: string): Promise<boolean> {
  let lastSize = -1
  for (let i = 0; i < SETTLE_MAX_TRIES; i++) {
    try {
      const stat = await fs.promises.stat(filePath)
      if (stat.size === lastSize && stat.size > 0) return true
      lastSize = stat.size
    } catch {
      return false
    }
    await new Promise((r) => setTimeout(r, SETTLE_INTERVAL_MS))
  }
  return false
}

/**
 * 将模板中的 PageStamp / CrossPageStampConfig 解析为 pdfService 可直接使用的绘制项。
 */
function resolveTemplateDrawItems(
  template: StampTemplate,
  stampConfigs: StampConfig[],
  pageCount: number,
  dynamicOverride?: Record<string, { base64: string; width: number; height: number }>
): { stamps: StampDrawItem[]; crossPageStamps: CrossPageDrawItem[] } {
  const byId = new Map(stampConfigs.map((c) => [c.id, c]))
  const getImg = (cfg: StampConfig) => dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64
  const stamps: StampDrawItem[] = []
  for (const ps of template.stamps || []) {
    const config = byId.get(ps.stampConfigId)
    if (!config) continue
    const targetPages = ps.pageRule
      ? resolvePageRule(ps.pageRule, pageCount)
      : [ps.position.pageIndex]
    for (const pageIndex of targetPages) {
      let imageBase64: string
      if (config.dynamicSpec?.kind === 'pageNumber') {
        const entry = dynamicOverride?.[`${config.id}@${pageIndex}`]
        if (entry && !entry.base64) continue
        imageBase64 = entry?.base64 || config.imageBase64
      } else {
        imageBase64 = getImg(config)
      }
      stamps.push({
        imageBase64,
        position: { ...ps.position, pageIndex },
      })
    }
  }
  const crossPageStamps: CrossPageDrawItem[] = []
  for (const cps of template.crossPageStamps || []) {
    const config = byId.get(cps.stampConfigId)
    if (!config) continue
    crossPageStamps.push({
      imageBase64: getImg(config),
      side: cps.side,
      heightPercent: cps.heightPercent,
      topPercent: cps.topPercent,
      opacity: cps.opacity,
      pageRangeMode: cps.pageRangeMode,
      startPage: cps.startPage,
      endPage: cps.endPage,
      blendMode: cps.blendMode,
    })
  }
  return { stamps, crossPageStamps }
}

/** 处理单条规则捕获到的文件（由 runtime.queue 串行调度） */
async function processFile(runtime: WatchRuleRuntime, filePath: string): Promise<void> {
  const { rule } = runtime
  const isRuntimeActive = () => runtimes.get(rule.id) === runtime
  if (!isRuntimeActive()) return
  const inputKey = watchPathKey(filePath)
  const fileName = path.basename(filePath)
  if (
    runtime.inProgress.has(inputKey) ||
    runtime.processedFiles.has(inputKey) ||
    runtime.generatedOutputs.has(inputKey)
  ) {
    return
  }
  runtime.inProgress.add(inputKey)

  // 移动原文件之前先计算源文件 SHA-256，保证无论成功/失败/移入 processed 或 failed 都能准确入账
  let sourceSha: string | undefined
  try {
    const settled = await waitUntilSettled(filePath)
    if (!isRuntimeActive()) return
    if (!settled) {
      emitLog(rule, fileName, 'failed', '文件写入未完成或已被移走')
      return
    }

    sourceSha = await hashFile(filePath)
    const template = await storageService.loadTemplate(rule.templateId)
    if (!isRuntimeActive()) return
    if (!template) {
      emitLog(rule, fileName, 'failed', `绑定模板不存在：${rule.templateId}`)
      return
    }
    const stampConfigs = await storageService.loadStamps()
    const { pageCount } = await pdfService.getPdfMeta(filePath)
    if (!isRuntimeActive()) return

    // 【FEAT-29】判断是否需要拉起无头渲染器（动态章实时重绘 / 关键字定位 / 扁平化）
    const usedStampIds = new Set<string>([
      ...(template.stamps || []).map((s) => s.stampConfigId),
      ...(template.crossPageStamps || []).map((c) => c.stampConfigId),
      ...(template.keywordRules || []).map((k) => k.stampConfigId),
    ])
    const dynamicConfigs = stampConfigs.filter(
      (c) => usedStampIds.has(c.id) && !!c.dynamicSpec
    )
    let dynamicOverride: Record<string, { base64: string; width: number; height: number }> | undefined
    if (dynamicConfigs.length > 0) {
      const renderItems: Array<{
        id: string
        spec: NonNullable<StampConfig['dynamicSpec']>
        pageIndex?: number
      }> = []
      for (const c of dynamicConfigs) {
        if (c.dynamicSpec?.kind === 'pageNumber') {
          for (let p = 0; p < pageCount; p++) {
            renderItems.push({ id: `${c.id}@${p}`, spec: c.dynamicSpec, pageIndex: p })
          }
        } else {
          renderItems.push({ id: c.id, spec: c.dynamicSpec! })
        }
      }
      dynamicOverride = await renderDynamicStampsHeadless(renderItems, {
        fileName,
        pageCount,
        sha256: sourceSha,
        indexOffset: 0,
        date: new Date(),
      })
      if (!isRuntimeActive()) return
    }

    const { stamps, crossPageStamps } = resolveTemplateDrawItems(
      template,
      stampConfigs,
      pageCount,
      dynamicOverride
    )
    const byId = new Map(stampConfigs.map((c) => [c.id, c]))
    const auditStampNames = new Set<string>()
    for (const s of template.stamps || []) {
      const cfg = byId.get(s.stampConfigId)
      if (cfg?.name) auditStampNames.add(cfg.name)
    }
    for (const c of template.crossPageStamps || []) {
      const cfg = byId.get(c.stampConfigId)
      if (cfg?.name) auditStampNames.add(cfg.name)
    }

    // 【FEAT-29】模板含关键字定位规则时通过无头渲染器解析坐标
    if (template.keywordRules && template.keywordRules.length > 0) {
      const rawBytes = await fs.promises.readFile(filePath)
      const kwPositions = await searchKeywordsHeadless(
        new Uint8Array(rawBytes),
        template.keywordRules,
        stampConfigs.map((c) => ({
          id: c.id,
          defaultWidth: dynamicOverride?.[c.id]?.width || c.defaultWidth,
          defaultHeight: dynamicOverride?.[c.id]?.height || c.defaultHeight,
        }))
      )
      if (!isRuntimeActive()) return
      for (const hit of kwPositions) {
        const cfg = byId.get(hit.stampConfigId)
        if (!cfg) continue
        if (cfg.name) auditStampNames.add(cfg.name)
        stamps.push({
          imageBase64: dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64,
          position: hit.position,
        })
      }
    }

    let pdfBytes = await pdfService.stampPdfFile(
      filePath,
      stamps,
      crossPageStamps,
      template.watermark,
      { stripMetadata: rule.stripMetadata }
    )
    if (!isRuntimeActive()) return

    // 【FEAT-29】规则开启扁平化时通过无头渲染器栅格化再重建 PDF
    let flattened = false
    if (rule.flatten) {
      const pages = await rasterizePdfHeadless(pdfBytes, rule.flattenDpi || 200)
      if (!isRuntimeActive()) return
      pdfBytes = await pdfService.createFlattenedPdf(pages, {
        dpi: rule.flattenDpi || 200,
        stripMetadata: rule.stripMetadata,
      })
      flattened = true
    }

    // 【FEAT-56】规则开启 P12 自动签章时，通过系统 safeStorage 解密托管口令并在内存中完成签名
    let signed = false
    if (rule.signEnabled && rule.certPath) {
      let certPassword = ''
      if (rule.encryptedCertPassword) {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error('系统安全存储（safeStorage）不可用，无法解密热文件夹证书口令')
        }
        certPassword = safeStorage.decryptString(Buffer.from(rule.encryptedCertPassword, 'base64'))
      }
      pdfBytes = await signatureService.signPdf({
        pdfBytes,
        certPath: rule.certPath,
        password: certPassword,
        reason: rule.signReason,
        location: rule.signLocation,
      })
      if (!isRuntimeActive()) return
      signed = true
    }

    // 【FEAT-22】按规则的文件名模板与冲突策略输出（绝不覆写源文件）
    const conflictStrategy = rule.conflictStrategy || DEFAULT_WATCH_CONFLICT_STRATEGY
    const desired = ensureWatchNonSourcePath(
      buildOutputPath(
        filePath,
        {
          outputDir: rule.outputDir,
          namePattern: rule.namePattern || DEFAULT_WATCH_NAME_PATTERN,
          conflictStrategy,
        },
        0
      ),
      filePath
    )
    const exists = (p: string): boolean => {
      try {
        return fs.existsSync(p)
      } catch {
        return false
      }
    }
    const resolvedOutput = resolveConflictPath(desired, conflictStrategy, exists)
    if (resolvedOutput === null) {
      emitLog(rule, fileName, 'failed', `同名文件已存在，按「跳过」策略未输出：${path.basename(desired)}`)
      if (!rule.moveToProcessed) runtime.processedFiles.add(inputKey)
      return
    }
    const outputPath = ensureWatchNonSourcePath(resolvedOutput, filePath)
    if (!isRuntimeActive()) return

    runtime.generatedOutputs.add(watchPathKey(outputPath))
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, pdfBytes)

    if (rule.moveToProcessed) {
      const processedDir = path.join(rule.watchDir, 'processed')
      await fs.promises.mkdir(processedDir, { recursive: true })
      const targetProcessed =
        resolveConflictPath(path.join(processedDir, fileName), 'rename', exists) ||
        path.join(processedDir, fileName)
      await fs.promises.rename(filePath, targetProcessed)
    } else {
      runtime.processedFiles.add(inputKey)
    }

    // 【FEAT-29】动态编号章处理成功后原子递增 startNumber（读最新库修改，避免覆盖 GUI 变更）
    const serialUsedIds = new Set(
      dynamicConfigs.filter((c) => c.dynamicSpec?.kind === 'serial').map((c) => c.id)
    )
    if (serialUsedIds.size > 0) {
      await storageService.updateStampsAtomic((latest) =>
        latest.map((c) => {
          if (c.dynamicSpec?.kind === 'serial' && serialUsedIds.has(c.id)) {
            return {
              ...c,
              dynamicSpec: {
                ...c.dynamicSpec,
                startNumber: nextSerialStartNumber(c.dynamicSpec, 1),
              },
            }
          }
          return c
        })
      )
    }

    emitLog(rule, fileName, 'success', `已盖章输出：${outputPath}`)
    queueWatchNotification(rule, 'success')
    // 【FEAT-23】写入签章台账（携带移动前计算的 sourceSha 与全部印章名）
    void appendAuditRecordFromFile({
      source: 'watch',
      sourceFilePath: filePath,
      sourceSha256: sourceSha,
      outputPath,
      pageCount,
      stampNames: Array.from(auditStampNames),
      templateName: template.name,
      flattened,
      signed,
      watermarked: !!template.watermark?.enabled,
      status: 'success',
    })
  } catch (err) {
    if (!isRuntimeActive()) return
    const message = err instanceof Error ? err.message : '未知错误'
    emitLog(rule, fileName, 'failed', message)
    queueWatchNotification(rule, 'failed')
    // 【FEAT-29】失败文件移入 failed/ 隔离目录并附错误说明，防止反复重试阻塞
    if (rule.moveFailedToDir !== false) {
      try {
        const failedDir = path.join(rule.watchDir, 'failed')
        await fs.promises.mkdir(failedDir, { recursive: true })
        const existsFn = (p: string) => {
          try {
            return fs.existsSync(p)
          } catch {
            return false
          }
        }
        const targetFailed =
          resolveConflictPath(path.join(failedDir, fileName), 'rename', existsFn) ||
          path.join(failedDir, fileName)
        await fs.promises.rename(filePath, targetFailed)
        await fs.promises.writeFile(
          `${targetFailed}.error.txt`,
          `时间：${new Date().toISOString()}\n规则：${rule.name}\n错误：${message}\n`,
          'utf-8'
        )
      } catch {
        runtime.processedFiles.add(inputKey)
      }
    }
    void appendAuditRecordFromFile({
      source: 'watch',
      sourceFilePath: filePath,
      sourceSha256: sourceSha,
      outputPath: '',
      pageCount: 0,
      stampNames: [],
      templateName: '',
      status: 'failed',
      error: message,
    })
  } finally {
    runtime.inProgress.delete(inputKey)
  }
}

/** 为单条规则启动 fs.watch */
function startRuntime(rule: WatchRule): void {
  stopRuntime(rule.id)
  const runtime: WatchRuleRuntime = {
    rule,
    watcher: null,
    debounceTimers: new Map(),
    processedFiles: new Set(),
    generatedOutputs: new Set(),
    inProgress: new Set(),
    queue: Promise.resolve(),
  }
  const outputSubdirInsideWatch =
    !!rule.outputDir &&
    watchPathKey(rule.outputDir) !== watchPathKey(rule.watchDir) &&
    isInsideDir(rule.outputDir, rule.watchDir)

  try {
    runtime.watcher = fs.watch(rule.watchDir, { recursive: !!rule.recursive }, (_eventType, filename) => {
      if (!filename) return
      const rel = String(filename)
      // 忽略 processed/ 与 failed/ 隔离目录内的文件事件
      if (/^(processed|failed)[\\/]/i.test(rel)) return
      const fullPath = path.join(rule.watchDir, rel)
      // 递归监控时，若 outputDir 设在 watchDir 子目录内，排除其输出事件防二次盖章
      if (outputSubdirInsideWatch && isInsideDir(fullPath, rule.outputDir)) return
      const base = path.basename(rel)
      if (!shouldProcessWatchFile(base, rule)) return
      const fullKey = watchPathKey(fullPath)
      const existing = runtime.debounceTimers.get(fullKey)
      if (existing) clearTimeout(existing)
      const timer = setTimeout(() => {
        runtime.debounceTimers.delete(fullKey)
        runtime.queue = runtime.queue
          .catch(() => {})
          .then(() => processFile(runtime, fullPath))
      }, DEBOUNCE_MS)
      runtime.debounceTimers.set(fullKey, timer)
    })
    runtime.watcher.on('error', (err) => {
      emitLog(rule, '', 'failed', `监控出错：${err instanceof Error ? err.message : String(err)}`)
    })
    runtimes.set(rule.id, runtime)
    emitLog(rule, '', 'success', `已启动监控：${rule.watchDir}`)
  } catch (err) {
    emitLog(rule, '', 'failed', `监控目录不可用：${rule.watchDir}（${err instanceof Error ? err.message : '未知错误'}）`)
  }
}

/** 停止并释放单条规则运行时 */
function stopRuntime(ruleId: string): void {
  const runtime = runtimes.get(ruleId)
  if (!runtime) return
  if (runtime.watcher) {
    try {
      runtime.watcher.close()
    } catch {
      // 忽略关闭异常
    }
    runtime.watcher = null
  }
  for (const timer of runtime.debounceTimers.values()) clearTimeout(timer)
  runtime.debounceTimers.clear()
  runtimes.delete(ruleId)
}

/** 停止全部规则运行时（保留规则配置），并清理待发的聚合通知定时器 */
export function stopAllRuntimes(): void {
  for (const id of Array.from(runtimes.keys())) stopRuntime(id)
  if (notifyTimer) {
    clearTimeout(notifyTimer)
    notifyTimer = null
  }
  notifyOkCount = 0
  notifyFailCount = 0
  notifyLastRuleName = ''
}

/** 整体暂停全部监控（托盘菜单） */
export function pauseAll(): void {
  allPaused = true
  stopAllRuntimes()
}

/** 整体恢复全部监控（托盘菜单） */
export async function resumeAll(): Promise<void> {
  allPaused = false
  await ensureRulesLoaded()
  for (const rule of rules) {
    if (rule.enabled) startRuntime(rule)
  }
}

/** 是否处于整体暂停状态 */
export function isPaused(): boolean {
  return allPaused
}

/**
 * 从磁盘加载规则，并完成 v1.1 单条配置迁移（用单例 Promise 保证并发调用共享同一次加载）。
 */
async function ensureRulesLoaded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      const stored = await storageService.loadWatchRules()
      const legacy = await storageService.loadWatchConfig()
      const migrated = migrateLegacyWatchConfig(legacy, stored)
      rules = migrated ? [...stored, migrated] : stored

      if (migrated) {
        await storageService.saveWatchRules(rules)
        // 迁移完成后清理旧文件，避免下次重复迁移
        await storageService.clearWatchConfig()
      }
    })().catch((err) => {
      loadPromise = null
      throw err
    })
  }
  return loadPromise
}

/** 持久化并返回最新规则列表 */
async function persistRules(): Promise<WatchRule[]> {
  await storageService.saveWatchRules(rules)
  return getRules()
}

/**
 * 【FEAT-22】列出全部规则（首次调用会触发旧配置迁移）。
 */
export async function listRules(): Promise<WatchRule[]> {
  await ensureRulesLoaded()
  return getRules()
}

/**
 * 【FEAT-22】新增 / 更新单条规则：
 * - 校验字段与目录冲突；
 * - enabled 的规则立即（重新）启动监控；
 * - 已停用的规则释放运行时。
 */
export async function saveRule(input: WatchRule): Promise<WatchRule[]> {
  await ensureRulesLoaded()
  const normalized = normalizeWatchRule({
    ...input,
    id: input.id || `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  }) as WatchRule

  // 目录存在性校验（启用时才拦截，便于先保存草稿）
  if (normalized.enabled) {
    try {
      const stat = await fs.promises.stat(normalized.watchDir)
      if (!stat.isDirectory()) throw new Error('不是目录')
    } catch {
      throw new Error(`监控目录不可用：${normalized.watchDir}`)
    }
  }

  const nextRules = rules.filter((r) => r.id !== normalized.id)
  nextRules.push(normalized)
  const validation = validateWatchRules(nextRules)
  if (!validation.ok) throw new Error(validation.errors.join('；'))

  const existed = rules.some((r) => r.id === normalized.id)
  rules = existed
    ? rules.map((r) => (r.id === normalized.id ? normalized : r))
    : [...rules, normalized]

  if (normalized.enabled && !allPaused) startRuntime(normalized)
  else stopRuntime(normalized.id)

  return persistRules()
}

/** 【FEAT-22】删除规则（同时释放运行时） */
export async function deleteRule(ruleId: string): Promise<WatchRule[]> {
  await ensureRulesLoaded()
  stopRuntime(ruleId)
  rules = rules.filter((r) => r.id !== ruleId)
  return persistRules()
}

/** 【FEAT-22】单条规则启停 */
export async function toggleRule(ruleId: string, enabled: boolean): Promise<WatchRule[]> {
  await ensureRulesLoaded()
  const target = rules.find((r) => r.id === ruleId)
  if (!target) return getRules()
  return saveRule({ ...target, enabled })
}

/** 查找同目录冲突（供 UI 提前提示，纯逻辑在 core/watchRules） */
export function findConflict(ruleId: string, watchDir: string): WatchRule | null {
  return findWatchDirConflict(rules, { id: ruleId, watchDir })
}

/**
 * 应用启动时恢复全部启用规则。
 * 【FEAT-22】若存在启用规则且用户尚未确认过托盘偏好，默认开启「关闭窗口最小化到托盘」。
 */
export async function restoreWatch(): Promise<void> {
  await ensureRulesLoaded()
  const enabled = rules.filter((r) => r.enabled)
  for (const rule of enabled) startRuntime(rule)

  if (enabled.length > 0) {
    const prefs = await storageService.loadAppPrefs()
    if (!prefs.trayPrompted) {
      await storageService.saveAppPrefs({ minimizeToTray: true, trayPrompted: true })
    }
  }
}

/**
 * 【FEAT-10 兼容】旧版单条监控启动：
 * 内部映射为「写入/更新 1 条默认规则并启用」，不再直接持有单例 watcher。
 */
export async function startWatch(config: WatchConfig): Promise<void> {
  await ensureRulesLoaded()
  const existing = rules.find((r) => r.watchDir === config.watchDir)
  const rule: WatchRule = normalizeWatchRule({
    id: existing?.id || `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: existing?.name || `${path.basename(config.watchDir) || '热文件夹'} 自动盖章`,
    enabled: true,
    watchDir: config.watchDir,
    outputDir: config.outputDir,
    templateId: config.templateId,
    moveToProcessed: config.moveToProcessed,
    namePattern: existing?.namePattern,
    conflictStrategy: existing?.conflictStrategy,
  }) as WatchRule
  await saveRule(rule)
}

/** 【FEAT-10 兼容】旧版停止监控：停用并释放全部规则 */
export async function stopWatch(): Promise<void> {
  await ensureRulesLoaded()
  stopAllRuntimes()
  rules = rules.map((r) => ({ ...r, enabled: false }))
  await storageService.saveWatchRules(rules)
}

/** 【FEAT-65】列出某条热文件夹规则 failed/ 隔离目录中的失败 PDF 及错误原因 */
export async function listFailedFiles(ruleId: string): Promise<import('../../types').WatchFailedFile[]> {
  await ensureRulesLoaded()
  const rule = rules.find((r) => r.id === ruleId)
  if (!rule?.watchDir) return []
  const failedDir = path.join(rule.watchDir, 'failed')
  try {
    const entries = await fs.promises.readdir(failedDir, { withFileTypes: true })
    const out: import('../../types').WatchFailedFile[] = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.pdf')) continue
      const fullPath = path.join(failedDir, entry.name)
      let stat: fs.Stats
      try {
        stat = await fs.promises.stat(fullPath)
      } catch {
        continue
      }
      let errorText = '未知错误'
      try {
        errorText = (await fs.promises.readFile(`${fullPath}.error.txt`, 'utf-8')).trim() || '未知错误'
      } catch {
        // 无伴随 error.txt 时保留默认文案
      }
      out.push({
        fileName: entry.name,
        filePath: fullPath,
        errorText,
        failedAt: stat.mtimeMs,
        size: stat.size,
      })
    }
    return out.sort((a, b) => b.failedAt - a.failedAt)
  } catch {
    return []
  }
}

/** 【FEAT-65】把隔离目录中的失败 PDF 移回监控目录重新投递，并清理对应 .error.txt */
export async function requeueFailedFile(ruleId: string, fileName: string): Promise<boolean> {
  await ensureRulesLoaded()
  const rule = rules.find((r) => r.id === ruleId)
  if (!rule?.watchDir) return false
  const safeName = path.basename(fileName || '')
  if (!safeName || !safeName.toLowerCase().endsWith('.pdf')) return false
  const failedDir = path.join(rule.watchDir, 'failed')
  const srcPath = path.join(failedDir, safeName)
  if (!fs.existsSync(srcPath)) return false

  const existsFn = (p: string) => {
    try {
      return fs.existsSync(p)
    } catch {
      return false
    }
  }
  const targetPath =
    resolveConflictPath(path.join(rule.watchDir, safeName), 'rename', existsFn) ||
    path.join(rule.watchDir, safeName)

  await fs.promises.rename(srcPath, targetPath)
  await fs.promises.unlink(`${srcPath}.error.txt`).catch(() => {})

  // 若规则当前正在运行，移除旧 processedFiles 缓存并立即入队
  const rt = runtimes.get(rule.id)
  if (rt) {
    rt.processedFiles.delete(watchPathKey(targetPath))
  }
  return true
}

/** 【FEAT-65】清空某条规则 failed/ 隔离目录中的所有失败文件与错误说明 */
export async function clearFailedFiles(ruleId: string): Promise<number> {
  await ensureRulesLoaded()
  const rule = rules.find((r) => r.id === ruleId)
  if (!rule?.watchDir) return 0
  const failedDir = path.join(rule.watchDir, 'failed')
  let removed = 0
  try {
    const entries = await fs.promises.readdir(failedDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (entry.name.toLowerCase().endsWith('.pdf') || entry.name.toLowerCase().endsWith('.error.txt')) {
        await fs.promises.unlink(path.join(failedDir, entry.name)).catch(() => {})
        if (entry.name.toLowerCase().endsWith('.pdf')) removed++
      }
    }
  } catch {
    return 0
  }
  return removed
}
