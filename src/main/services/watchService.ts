/**
 * 热文件夹监控服务（FEAT-10）
 * 使用 Node 原生 fs.watch 监控目录，500ms 防抖 + 文件写入完成检测，
 * 检测到新 PDF 后自动套用绑定模板盖章并输出到指定目录。
 *
 * 设计要点：
 * - 零原生编译依赖，全部使用 Node 内置 fs/path；
 * - 通过 setLogEmitter 注入日志发射器（IPC 层注入 webContents.send），避免服务层直接依赖 electron BrowserWindow；
 * - 配置持久化复用 storageService；
 * - processed/ 与输出目录内文件不处理，已处理文件去重防止重复触发。
 */

import fs from 'fs'
import path from 'path'
import type { WatchConfig, WatchLogEntry, WatchStatus, StampTemplate, StampConfig } from '../../types'
import { buildOutputPath, resolveConflictPath } from '../../core/batchOutput'
import { resolvePageRule } from '../../core/pageRules'
import * as storageService from './storageService'
import * as pdfService from './pdfService'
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

function emitLog(fileName: string, status: 'success' | 'failed', message: string): void {
  const entry: WatchLogEntry = { time: Date.now(), fileName, status, message }
  // 同时写入应用日志（若 logService 已初始化，由 index.ts 注入；此处用 console 保底）
  console.log(`[watch] ${status === 'success' ? 'OK' : 'ERR'} ${fileName}: ${message}`)
  logEmitter?.(entry)
}

/** 当前 fs.watch 句柄 */
let currentWatcher: fs.FSWatcher | null = null
/** 当前配置 */
let currentConfig: WatchConfig | null = null
/** 防抖定时器：filePath -> timer */
const debounceTimers = new Map<string, NodeJS.Timeout>()
/** 已处理文件集合（按绝对路径去重，仅当不移动原文件时防止重复触发） */
const processedFiles = new Set<string>()
/** 本服务生成的输出文件集合（防止 outputDir === watchDir 时死循环） */
const generatedOutputs = new Set<string>()
/** 正在处理中的文件（防止同一次写入多次触发） */
const inProgress = new Set<string>()

/** 查询监控状态 */
export function getWatchStatus(): WatchStatus {
  return { running: currentWatcher !== null, config: currentConfig }
}

/**
 * 等待文件写入完成：连续两次 stat.size 相同即认为外部程序写完。
 * @returns 是否可安全读取
 */
async function waitUntilSettled(filePath: string): Promise<boolean> {
  let lastSize = -1
  for (let i = 0; i < SETTLE_MAX_TRIES; i++) {
    try {
      const stat = await fs.promises.stat(filePath)
      if (stat.size === lastSize && stat.size > 0) return true
      lastSize = stat.size
    } catch {
      return false // 文件已消失（被移走/删除）
    }
    await new Promise((r) => setTimeout(r, SETTLE_INTERVAL_MS))
  }
  return false
}

/**
 * 将模板中的 PageStamp / CrossPageStampConfig 解析为 pdfService 可直接使用的绘制项。
 * 复用 storageService 加载印章库拿到每张章的 imageBase64（主进程内，无需跨 IPC）。
 */
function resolveTemplateDrawItems(
  template: StampTemplate,
  stampConfigs: StampConfig[],
  pageCount: number
): { stamps: StampDrawItem[]; crossPageStamps: CrossPageDrawItem[] } {
  const byId = new Map(stampConfigs.map((c) => [c.id, c]))
  const stamps: StampDrawItem[] = []
  for (const ps of template.stamps || []) {
    const config = byId.get(ps.stampConfigId)
    if (!config) continue
    if (ps.pageRule) {
      const targetPages = resolvePageRule(ps.pageRule, pageCount)
      for (const pageIndex of targetPages) {
        stamps.push({
          imageBase64: config.imageBase64,
          position: { ...ps.position, pageIndex },
        })
      }
    } else {
      stamps.push({ imageBase64: config.imageBase64, position: ps.position })
    }
  }
  const crossPageStamps: CrossPageDrawItem[] = []
  for (const cps of template.crossPageStamps || []) {
    const config = byId.get(cps.stampConfigId)
    if (!config) continue
    crossPageStamps.push({
      imageBase64: config.imageBase64,
      side: cps.side,
      heightPercent: cps.heightPercent,
      topPercent: cps.topPercent,
      opacity: cps.opacity,
      pageRangeMode: cps.pageRangeMode,
      startPage: cps.startPage,
      endPage: cps.endPage,
    })
  }
  return { stamps, crossPageStamps }
}

/** 处理单个被监控到的文件 */
async function processFile(filePath: string, config: WatchConfig): Promise<void> {
  const resolvedInput = path.resolve(filePath)
  const fileName = path.basename(filePath)
  if (inProgress.has(resolvedInput) || processedFiles.has(resolvedInput) || generatedOutputs.has(resolvedInput)) {
    return
  }
  inProgress.add(resolvedInput)

  try {
    // 等待外部程序写完
    const settled = await waitUntilSettled(filePath)
    if (!settled) {
      emitLog(fileName, 'failed', '文件写入未完成或已被移走')
      return
    }

    // 加载绑定模板与印章库
    const template = await storageService.loadTemplate(config.templateId)
    if (!template) {
      emitLog(fileName, 'failed', `绑定模板不存在：${config.templateId}`)
      return
    }
    const stampConfigs = await storageService.loadStamps()
    const { pageCount } = await pdfService.getPdfMeta(filePath)
    const { stamps, crossPageStamps } = resolveTemplateDrawItems(template, stampConfigs, pageCount)

    // 盖章（含模板水印）并按 rename 冲突策略安全输出
    const pdfBytes = await pdfService.stampPdfFile(
      filePath,
      stamps,
      crossPageStamps,
      template.watermark
    )
    const desired = buildOutputPath(
      filePath,
      {
        outputDir: config.outputDir,
        namePattern: '{name}_盖章',
        conflictStrategy: 'rename',
      },
      0
    )
    const outputPath =
      resolveConflictPath(desired, 'rename', (p) => {
        try { return fs.existsSync(p) } catch { return false }
      }) || desired

    // 先登记输出路径再写盘，防止 outputDir === watchDir 时触发死循环
    generatedOutputs.add(path.resolve(outputPath))
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, pdfBytes)

    // 可选：把原文件移入 processed/ 子目录；移走后不再永久占用 processedFiles，允许后续同名新文件
    if (config.moveToProcessed) {
      const processedDir = path.join(config.watchDir, 'processed')
      await fs.promises.mkdir(processedDir, { recursive: true })
      const targetProcessed =
        resolveConflictPath(path.join(processedDir, fileName), 'rename', (p) => {
          try { return fs.existsSync(p) } catch { return false }
        }) || path.join(processedDir, fileName)
      await fs.promises.rename(filePath, targetProcessed)
    } else {
      processedFiles.add(resolvedInput)
    }

    emitLog(fileName, 'success', `已盖章输出：${outputPath}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : '未知错误'
    emitLog(fileName, 'failed', message)
  } finally {
    inProgress.delete(resolvedInput)
  }
}

/**
 * 启动热文件夹监控。
 * @param config 监控配置（目录、输出目录、模板 ID、是否移动原文件）
 */
export async function startWatch(config: WatchConfig): Promise<void> {
  // 先停掉旧监控
  stopWatch()

  // 校验目录存在
  try {
    const stat = await fs.promises.stat(config.watchDir)
    if (!stat.isDirectory()) throw new Error('监控路径不是目录')
  } catch {
    throw new Error(`监控目录不可用：${config.watchDir}`)
  }

  currentConfig = config
  processedFiles.clear()
  generatedOutputs.clear()

  // 用 fs.watch 监控目录（非递归，监控目录层面的新增文件事件）
  currentWatcher = fs.watch(config.watchDir, (_eventType, filename) => {
    if (!filename) return
    const lower = filename.toLowerCase()
    // 过滤：仅处理 .pdf，且排除 processed 目录内的文件
    if (!lower.endsWith('.pdf')) return
    const fullPath = path.join(config.watchDir, filename)
    // 防抖：同一文件 500ms 内的多次事件合并为一次
    const existing = debounceTimers.get(fullPath)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      debounceTimers.delete(fullPath)
      void processFile(fullPath, config)
    }, DEBOUNCE_MS)
    debounceTimers.set(fullPath, timer)
  })

  // 持久化配置，便于应用重启后恢复
  await storageService.saveWatchConfig(config)
  emitLog('', 'success', `已启动监控：${config.watchDir}`)
}

/** 停止热文件夹监控 */
export function stopWatch(): void {
  if (currentWatcher) {
    currentWatcher.close()
    currentWatcher = null
  }
  for (const timer of debounceTimers.values()) clearTimeout(timer)
  debounceTimers.clear()
  currentConfig = null
  void storageService.clearWatchConfig()
}

/** 应用启动时恢复上次监控配置（可选自动重启） */
export async function restoreWatch(): Promise<void> {
  const saved = await storageService.loadWatchConfig()
  if (saved) {
    try {
      await startWatch(saved)
    } catch {
      // 目录失效时清除配置，不阻塞启动
      await storageService.clearWatchConfig()
    }
  }
}
