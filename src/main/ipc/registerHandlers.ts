/**
 * IPC 通道注册模块
 * 【BUG-14 主进程模块化拆分】集中注册所有 ipcMain.handle
 * 【BUG-10】所有通道统一使用 IpcChannels 枚举，消除魔法字符串
 */

import { ipcMain, dialog, shell, safeStorage } from 'electron'
import fs from 'fs/promises'
import fsSync from 'fs'
import path from 'path'
import { IpcChannels } from '../../types'
import type {
  StampPdfParams,
  BatchTaskParams,
  BatchResult,
  BatchProgress,
  StampTemplate,
  StampConfig,
  StampBundle,
  WriteBatchOutputParams,
} from '../../types'
import * as pdfService from '../services/pdfService'
import * as storageService from '../services/storageService'
import * as watchService from '../services/watchService'
import * as signatureService from '../services/signatureService'
import * as auditService from '../services/auditService'
import * as workspaceService from '../services/workspaceService'
import { logService } from '../services/logService'
import type {
  WatchConfig,
  SignPdfParams,
  WatchRule,
  AppPrefs,
  AuditRecord,
  AuditRecordInput,
  AuditQueryFilter,
} from '../../types'
import { buildAuditCsv } from '../../core/auditExport'
import { parseSharedTemplatePackage } from '../../core/templateShare'
import {
  encryptBundleJson,
  decryptBundleJson,
  isEncryptedBundleText,
  type EncryptedBundleEnvelope,
} from '../../core/bundleCrypto'
import { createTray, destroyTray, refreshTrayMenu } from '../tray'
import { getCachedPrefs, updatePrefs } from '../prefs'
import {
  buildOutputPath,
  resolveConflictPath,
  DEFAULT_BATCH_OUTPUT_OPTIONS,
} from '../../core/batchOutput'
import { getMainWindow } from '../window'

function pathKey(p: string): string {
  const resolved = path.resolve(p)
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved
}

/**
 * 【BUG-06】批量输出路径兜底：若目标路径与源路径相同则追加时间戳，防止覆盖源文件（兼容 Windows/macOS 大小写不敏感）
 */
function ensureNonSourceOutputPath(outputPath: string, sourcePath: string): string {
  if (pathKey(outputPath) === pathKey(sourcePath)) {
    const dir = path.dirname(outputPath)
    const ext = path.extname(outputPath) || '.pdf'
    const base = path.basename(outputPath, ext)
    return path.join(dir, `${base}_盖章_${Date.now()}${ext}`)
  }
  return outputPath
}

/** 注册所有 IPC 处理 */
export function registerIpcHandlers(): void {
  /** 选择 PDF 文件（多选） */
  ipcMain.handle(IpcChannels.SELECT_PDF, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择PDF文件',
      filters: [{ name: 'PDF文件', extensions: ['pdf'] }],
      properties: ['openFile', 'multiSelections'],
    })
    if (result.canceled) return null
    return result.filePaths
  })

  /** 选择印章图片（补充 webp 以匹配图片格式兼容） */
  ipcMain.handle(IpcChannels.SELECT_STAMP, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择印章图片',
      filters: [
        { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'] },
      ],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 读取文件为 ArrayBuffer */
  ipcMain.handle(IpcChannels.READ_FILE, async (_event, filePath: string) => {
    const buffer = await fs.readFile(filePath)
    // 完全独立的 ArrayBuffer 副本，避免 detach 问题
    const ab = new ArrayBuffer(buffer.byteLength)
    new Uint8Array(ab).set(buffer)
    return ab
  })

  /** 读取 PDF 文件（buffer + pageCount + 真实 fileSize） */
  ipcMain.handle(IpcChannels.READ_PDF, async (_event, filePath: string) => {
    return pdfService.readPdf(filePath)
  })

  /** 【BUG-09】轻量读取 PDF 元数据，不传输完整 Buffer */
  ipcMain.handle(IpcChannels.GET_PDF_META, async (_event, filePath: string) => {
    return pdfService.getPdfMeta(filePath)
  })

  /**
   * 盖章写入 PDF（普通印章 + 骑缝章）
   * 【BUG-01】从 params 中读取 crossPageStamps 并传给 pdfService
   * 【FEAT-20】传入 pdfBytes 时优先用内存态字节（页面已被删改/合并），不再读源文件
   */
  ipcMain.handle(IpcChannels.STAMP_PDF, async (_event, params: StampPdfParams) => {
    const extra = {
      redactions: params.redactions,
      stripMetadata: params.stripMetadata,
    }
    const pdfBytes = params.pdfBytes
      ? await pdfService.stampPdfBytes(
          params.pdfBytes,
          params.stamps as pdfService.StampDrawItem[],
          (params.crossPageStamps || []) as pdfService.CrossPageDrawItem[],
          params.watermark,
          extra
        )
      : await pdfService.stampPdfFile(
          params.filePath,
          params.stamps as pdfService.StampDrawItem[],
          (params.crossPageStamps || []) as pdfService.CrossPageDrawItem[],
          params.watermark,
          extra
        )
    // 转为 Buffer 以便 IPC 序列化（Uint8Array 无法被 structured clone）
    return Buffer.from(pdfBytes)
  })

  /** 【FEAT-12】扁平化 PDF：栅格化图片按原始页面物理尺寸合成单层图像 PDF */
  ipcMain.handle(
    IpcChannels.FLATTEN_PDF,
    async (_event, pages: import('../../types').FlattenPage[], options?: import('../../types').FlattenOptions) => {
      const bytes = await pdfService.createFlattenedPdf(pages, options)
      return Buffer.from(bytes)
    }
  )

  /** 保存文件到指定路径 */
  ipcMain.handle(IpcChannels.SAVE_FILE, async (_event, data: Uint8Array, defaultName: string) => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存PDF文件',
      defaultPath: defaultName,
      filters: [{ name: 'PDF文件', extensions: ['pdf'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.writeFile(result.filePath, Buffer.from(data))
    return result.filePath
  })

  /**
   * 批量处理 PDF（FEAT-08/09 增强）
   * 【BUG-01】每个任务透传 crossPageStamps；【BUG-06】输出路径防覆盖源文件
   * 【FEAT-08】支持输出策略；【FEAT-09】支持并发度/取消/耗时页数统计
   */
  ipcMain.handle(
    IpcChannels.BATCH_PROCESS,
    async (
      event,
      payload:
        | {
            tasks: BatchTaskParams[]
            outputOptions?: BatchTaskParams['outputOptions']
            concurrency?: number
            /** 【FEAT-17】安全导出选项 */
            security?: import('../../types').BatchSecurityOptions
          }
        | BatchTaskParams[]
    ) => {
      // 兼容旧调用：既收 { tasks: [] } 也收直接数组
      const isLegacyArray = Array.isArray(payload)
      const rawTasks: BatchTaskParams[] = isLegacyArray ? payload : payload?.tasks || []
      const outputOptions = isLegacyArray ? undefined : payload?.outputOptions
      const concurrency = isLegacyArray ? undefined : payload?.concurrency
      // 【FEAT-17】安全导出选项（仅内存传递，证书密码不落盘）
      const security = isLegacyArray ? undefined : payload?.security

      const tasks: pdfService.BatchParamsEnhanced[] = rawTasks.map((task, index) => ({
        taskId: task.taskId,
        pdfPath: task.pdfPath,
        stamps: task.stamps as pdfService.StampDrawItem[],
        crossPageStamps: task.crossPageStamps as pdfService.CrossPageDrawItem[] | undefined,
        watermark: task.watermark,
        outputPath: ensureNonSourceOutputPath(task.outputPath, task.pdfPath),
        outputOptions,
        index,
      }))

      const report = (
        taskId: string,
        progress: number,
        status: BatchProgress['status'],
        extra?: { outputPath?: string; error?: string }
      ) => {
        const progressPayload: BatchProgress = { taskId, progress, status, ...extra }
        if (!event.sender.isDestroyed()) {
          event.sender.send(IpcChannels.BATCH_PROGRESS, progressPayload)
        }
      }

      const results = await pdfService.batchProcess(tasks, report, { concurrency, security })
      return results as BatchResult[]
    }
  )

  /**
   * 【FEAT-17】渲染进程主导扁平化流水线时的落盘通道：
   * 统一在主进程处理输出目录、文件名模板与同名冲突策略。
   */
  ipcMain.handle(IpcChannels.WRITE_BATCH_OUTPUT, async (_event, params: WriteBatchOutputParams) => {
    const options = params.outputOptions ?? DEFAULT_BATCH_OUTPUT_OPTIONS
    const desired = ensureNonSourceOutputPath(
      buildOutputPath(params.sourcePath, options, params.index ?? 0),
      params.sourcePath
    )
    const exists = (p: string): boolean => {
      try {
        return fsSync.existsSync(p)
      } catch {
        return false
      }
    }
    const resolved = resolveConflictPath(desired, options.conflictStrategy, exists)
    if (resolved === null) return { outputPath: null, skipped: true }
    const finalPath = ensureNonSourceOutputPath(resolved, params.sourcePath)
    await fs.mkdir(path.dirname(finalPath), { recursive: true })
    await fs.writeFile(finalPath, Buffer.from(params.bytes))
    return { outputPath: finalPath, skipped: false }
  })

  /** 【FEAT-20】页面管理：删页 / 旋转 / 调序 */
  ipcMain.handle(
    IpcChannels.MANIPULATE_PDF_PAGES,
    async (_event, pdfBytes: Uint8Array, ops: import('../../types').PdfPageOp[]) => {
      const out = await pdfService.transformPdfPages(pdfBytes, ops || [])
      return Buffer.from(out)
    }
  )

  /** 【FEAT-20】按序合并多个 PDF 文件（baseBytes 为内存中的当前文档，置于最前） */
  ipcMain.handle(
    IpcChannels.MERGE_PDF_FILES,
    async (_event, filePaths: string[], baseBytes?: Uint8Array) => {
      const list = Array.isArray(filePaths) ? filePaths : []
      if (list.length === 0) throw new Error('请选择至少一个 PDF 文件')
      const sources: Array<{ filePath: string; buffer: Uint8Array }> = []
      if (baseBytes && baseBytes.byteLength > 0) {
        sources.push({ filePath: '当前文档.pdf', buffer: baseBytes })
      }
      for (const p of list) {
        sources.push({ filePath: p, buffer: await fs.readFile(p) })
      }
      const result = await pdfService.mergePdfFiles(sources)
      return { bytes: Buffer.from(result.bytes), pageCount: result.pageCount }
    }
  )

  /** 【FEAT-21】选择图片文件（多选） */
  ipcMain.handle(IpcChannels.SELECT_IMAGES, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片（可多选，按选择顺序生成页面）',
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
      properties: ['openFile', 'multiSelections'],
    })
    if (result.canceled) return null
    return result.filePaths
  })

  /** 【FEAT-21】图片数组 → 单份 PDF（a4-fit / image-size） */
  ipcMain.handle(
    IpcChannels.IMAGES_TO_PDF,
    async (_event, filePaths: string[], mode?: import('../../types').ImageToPdfMode) => {
      const list = Array.isArray(filePaths) ? filePaths : []
      const result = await pdfService.convertImagesToPdf(list, mode || 'a4-fit')
      return { bytes: Buffer.from(result.bytes), pageCount: result.pageCount }
    }
  )

  /** 【FEAT-09】取消批量处理：置位模块级标志，worker 在任务间隙检查 */
  ipcMain.handle(IpcChannels.CANCEL_BATCH, async () => {
    pdfService.requestBatchCancel()
  })

  /** 【FEAT-08】选择输出目录 */
  ipcMain.handle(IpcChannels.SELECT_DIRECTORY, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择输出目录',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 【FEAT-09】递归扫描目录下的所有 PDF（去重） */
  ipcMain.handle(IpcChannels.SCAN_PDF_FOLDER, async (_event, dir: string) => {
    const found = new Set<string>()
    const walk = async (current: string): Promise<void> => {
      let entries: import('fs').Dirent[]
      try {
        entries = await fs.readdir(current, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && entry.name !== 'processed') await walk(full)
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.pdf')) {
          found.add(path.resolve(full))
        }
      }
    }
    await walk(dir)
    return Array.from(found)
  })

  /** 【FEAT-09】保存批量报告 CSV（UTF-8 BOM） */
  ipcMain.handle(IpcChannels.SAVE_BATCH_REPORT, async (_event, csv: string, defaultName: string) => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出批量处理报告',
      defaultPath: defaultName,
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
    })
    if (result.canceled || !result.filePath) return null
    // 加 BOM 保证 Excel 中文不乱码
    await fs.writeFile(result.filePath, '\uFEFF' + csv.replace(/^\uFEFF/, ''), 'utf-8')
    return result.filePath
  })

  /** 在文件管理器中显示文件 */
  ipcMain.handle(IpcChannels.SHOW_ITEM_IN_FOLDER, async (_event, filePath: string) => {
    shell.showItemInFolder(filePath)
  })

  /** 【FEAT-75】用系统默认应用打开文件 */
  ipcMain.handle(IpcChannels.OPEN_FILE_PATH, async (_event, filePath: string) => {
    return shell.openPath(filePath)
  })

  /** 【FEAT-70】选择 CSV 变量清单文件 */
  ipcMain.handle(IpcChannels.SELECT_CSV, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 CSV 变量清单',
      filters: [{ name: 'CSV 文件', extensions: ['csv', 'txt'] }],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 【FEAT-70】读取纯文本文件内容（用于 CSV 解析，限制 10MB） */
  ipcMain.handle(IpcChannels.READ_TEXT_FILE, async (_event, filePath: string) => {
    const stat = await fs.stat(filePath)
    if (stat.size > 10 * 1024 * 1024) {
      throw new Error('文本文件超过 10MB 大小限制')
    }
    return fs.readFile(filePath, 'utf-8')
  })

  /** 模板与印章库持久化（已做路径安全校验） */
  ipcMain.handle(IpcChannels.SAVE_TEMPLATE, async (_event, template: StampTemplate) => {
    return storageService.saveTemplate(template)
  })
  ipcMain.handle(IpcChannels.LOAD_TEMPLATE, async (_event, templateId: string) => {
    return storageService.loadTemplate(templateId)
  })
  ipcMain.handle(IpcChannels.DELETE_TEMPLATE, async (_event, templateId: string) => {
    return storageService.deleteTemplate(templateId)
  })
  ipcMain.handle(IpcChannels.LIST_TEMPLATES, async () => {
    return storageService.listTemplates()
  })
  ipcMain.handle(IpcChannels.SAVE_STAMPS, async (_event, stamps: StampConfig[]) => {
    return storageService.saveStamps(stamps)
  })
  ipcMain.handle(IpcChannels.LOAD_STAMPS, async () => {
    return storageService.loadStamps()
  })

  /** 【FEAT-07 / FEAT-72】导出印章库 + 模板为备份文件（提供密码时使用 AES-256-GCM 加密为 .sdbundle.enc） */
  ipcMain.handle(IpcChannels.EXPORT_BUNDLE, async (_event, password?: string) => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const useEnc = typeof password === 'string' && password.length > 0
    const dateTag = new Date().toISOString().slice(0, 10)
    const result = await dialog.showSaveDialog(mainWindow, {
      title: useEnc ? '导出加密印章库备份' : '导出印章库备份',
      defaultPath: useEnc
        ? `stampdesk-backup-${dateTag}.sdbundle.enc`
        : `stampdesk-backup-${dateTag}.json`,
      filters: useEnc
        ? [{ name: 'StampDesk 加密备份', extensions: ['sdbundle.enc', 'enc'] }]
        : [{ name: 'JSON 备份文件', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return null
    const bundle: StampBundle = {
      version: 1,
      exportedAt: Date.now(),
      stamps: await storageService.loadStamps(),
      templates: await storageService.listTemplates(),
    }
    const rawJson = JSON.stringify(bundle, null, 2)
    if (useEnc) {
      const envelope = encryptBundleJson(rawJson, password!)
      await fs.writeFile(result.filePath, JSON.stringify(envelope, null, 2), 'utf-8')
    } else {
      await fs.writeFile(result.filePath, rawJson, 'utf-8')
    }
    return result.filePath
  })

  /** 【FEAT-07 / FEAT-72】选择备份文件（支持 .sdbundle.enc 与 .json） */
  ipcMain.handle(IpcChannels.SELECT_BUNDLE, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择备份文件',
      filters: [
        { name: 'StampDesk 备份文件', extensions: ['enc', 'json'] },
      ],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 【FEAT-72】检测备份文件是否为加密信封 */
  ipcMain.handle(IpcChannels.IS_BUNDLE_ENCRYPTED, async (_event, filePath: string) => {
    const content = await fs.readFile(filePath, 'utf-8')
    return isEncryptedBundleText(content)
  })

  /** 【FEAT-07 / FEAT-72】合并导入备份（自动识别加密包并按密码解密，按 ID 去重） */
  ipcMain.handle(IpcChannels.IMPORT_BUNDLE, async (_event, filePath: string, password?: string) => {
    const content = await fs.readFile(filePath, 'utf-8')
    let bundleJson = content
    if (isEncryptedBundleText(content)) {
      if (!password) {
        throw new Error('该备份文件已加密，请输入解密密码')
      }
      const envelope = JSON.parse(content) as EncryptedBundleEnvelope
      bundleJson = decryptBundleJson(envelope, password)
    }
    const bundle = JSON.parse(bundleJson) as StampBundle
    return storageService.importBundle(bundle)
  })

  /** 【FEAT-10】热文件夹监控：注入日志发射器后注册启停/状态通道 */
  watchService.setLogEmitter((entry) => {
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IpcChannels.WATCH_LOG, entry)
    }
  })

  /** 【FEAT-10 兼容】旧版单条启动：内部映射为一条规则 */
  ipcMain.handle(IpcChannels.START_WATCH, async (_event, config: WatchConfig) => {
    await watchService.startWatch(config)
    refreshTrayMenu()
  })

  /** 【FEAT-10 兼容】旧版停止：停用并释放全部规则 */
  ipcMain.handle(IpcChannels.STOP_WATCH, async () => {
    await watchService.stopWatch()
    refreshTrayMenu()
  })

  /** 【FEAT-10/22】监控状态汇总 */
  ipcMain.handle(IpcChannels.GET_WATCH_STATUS, async () => {
    return watchService.getWatchStatus()
  })

  /** 【FEAT-22】列出全部热文件夹规则（首次调用自动迁移旧配置） */
  ipcMain.handle(IpcChannels.LIST_WATCH_RULES, async () => {
    return watchService.listRules()
  })

  /** 【FEAT-22】新增 / 更新规则 */
  ipcMain.handle(IpcChannels.SAVE_WATCH_RULE, async (_event, rule: WatchRule) => {
    const result = await watchService.saveRule(rule)
    refreshTrayMenu()
    return result
  })

  /** 【FEAT-22】删除规则 */
  ipcMain.handle(IpcChannels.DELETE_WATCH_RULE, async (_event, ruleId: string) => {
    const result = await watchService.deleteRule(ruleId)
    refreshTrayMenu()
    return result
  })

  /** 【FEAT-22】单条规则启停 */
  ipcMain.handle(IpcChannels.TOGGLE_WATCH_RULE, async (_event, ruleId: string, enabled: boolean) => {
    const result = await watchService.toggleRule(ruleId, enabled)
    refreshTrayMenu()
    return result
  })

  /** 【FEAT-22】读取托盘常驻偏好（读内存缓存，避免频繁落盘 IO） */
  ipcMain.handle(IpcChannels.GET_TRAY_SETTING, async () => {
    return getCachedPrefs()
  })

  /** 【FEAT-22】保存托盘常驻偏好（开启时立即创建托盘图标） */
  ipcMain.handle(IpcChannels.SET_TRAY_SETTING, async (_event, prefs: Partial<AppPrefs>) => {
    const next = await updatePrefs(prefs)
    if (next.minimizeToTray) createTray()
    else destroyTray()
    return next
  })

  /** 【FEAT-14】选择本地 P12/PFX 证书 */
  ipcMain.handle(IpcChannels.SELECT_CERT, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 P12/PFX 数字证书',
      filters: [{ name: '数字证书', extensions: ['p12', 'pfx'] }],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 【FEAT-14】验证证书密码并读取主体信息 */
  ipcMain.handle(IpcChannels.VERIFY_CERT, async (_event, certPath: string, password: string) => {
    return signatureService.verifyCert(certPath, password)
  })

  /** 【FEAT-14】对已盖章 PDF 附加数字签名 */
  ipcMain.handle(IpcChannels.SIGN_PDF, async (_event, params: SignPdfParams) => {
    const bytes = await signatureService.signPdf(params)
    return Buffer.from(bytes)
  })

  /** 【FEAT-16】打开应用日志目录 */
  ipcMain.handle(IpcChannels.OPEN_LOGS, async () => {
    return logService.openLogDir()
  })

  /** 【FEAT-16】获取应用日志目录路径 */
  ipcMain.handle(IpcChannels.GET_LOG_DIR, async () => {
    return logService.getLogDir()
  })

  /**
   * 【FEAT-23】追加一条签章台账记录。
   * 渲染进程不传 sourceSha256 时由主进程对源文件计算（虚拟路径会跳过）。
   */
  ipcMain.handle(IpcChannels.APPEND_AUDIT_RECORD, async (_event, record: AuditRecordInput) => {
    if (!record) return false
    const payload = { ...record }
    if (!payload.sourceSha256 && payload.sourceFilePath) {
      payload.sourceSha256 = await auditService.hashFile(payload.sourceFilePath)
    }
    return auditService.appendAuditRecord({ ...payload, timestamp: payload.timestamp ?? Date.now() })
  })

  /** 【FEAT-23】查询台账（关键字 / 来源 / 时间范围） */
  ipcMain.handle(IpcChannels.QUERY_AUDIT_RECORDS, async (_event, filter?: AuditQueryFilter) => {
    return auditService.queryAuditRecords(filter || {})
  })

  /** 【FEAT-23】导出选中台账为 CSV（UTF-8 BOM，Excel 直开不乱码） */
  ipcMain.handle(
    IpcChannels.EXPORT_AUDIT_CSV,
    async (_event, records: AuditRecord[], defaultName: string) => {
      const mainWindow = getMainWindow()
      if (!mainWindow) return null
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '导出台账 CSV',
        defaultPath: defaultName || `签章台账-${new Date().toISOString().slice(0, 10)}.csv`,
        filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
      })
      if (result.canceled || !result.filePath) return null
      const csv = buildAuditCsv(Array.isArray(records) ? records : [])
      await fs.writeFile(result.filePath, csv, 'utf-8')
      return result.filePath
    }
  )

  /** 【FEAT-23】清空台账 */
  ipcMain.handle(IpcChannels.CLEAR_AUDIT_RECORDS, async () => {
    return auditService.clearAuditRecords()
  })

  /** 【FEAT-27】计算文件或内存字节的 SHA-256（供二维码章 {sha256_16} 溯源） */
  ipcMain.handle(
    IpcChannels.HASH_PDF_BYTES,
    async (_event, input: { filePath?: string; bytes?: Uint8Array }) => {
      const crypto = await import('crypto')
      if (input?.bytes && input.bytes.byteLength > 0) {
        return crypto.createHash('sha256').update(Buffer.from(input.bytes)).digest('hex')
      }
      if (input?.filePath) {
        const h = await auditService.hashFile(input.filePath)
        return h || ''
      }
      return ''
    }
  )

  /** 【FEAT-28】批量文件名自动路由规则 */
  ipcMain.handle(IpcChannels.LIST_ROUTING_RULES, async () => {
    return storageService.loadRoutingRules()
  })
  ipcMain.handle(
    IpcChannels.SAVE_ROUTING_RULES,
    async (_event, rules: import('../../core/batchRouter').BatchRoutingRule[]) => {
      return storageService.saveRoutingRules(Array.isArray(rules) ? rules : [])
    }
  )

  /** 【FEAT-30】提取指定页（0-based）为新 PDF */
  ipcMain.handle(
    IpcChannels.EXTRACT_PDF_PAGES,
    async (_event, pdfBytes: Uint8Array, pageIndices: number[]) => {
      const res = await pdfService.extractPdfPages(new Uint8Array(pdfBytes), pageIndices)
      return { bytes: Buffer.from(res.bytes), pageCount: res.pageCount }
    }
  )

  /** 【FEAT-30】按页码分组拆分 PDF 到目标目录 */
  ipcMain.handle(
    IpcChannels.SPLIT_PDF_TO_DIR,
    async (_event, pdfBytes: Uint8Array, chunks: number[][], outputDir: string, baseName: string) => {
      return pdfService.splitPdfToDir(new Uint8Array(pdfBytes), chunks, outputDir, baseName)
    }
  )

  /** 【FEAT-31】内置自签名 P12 证书生成并保存 */
  ipcMain.handle(
    IpcChannels.GENERATE_SELF_SIGNED_CERT,
    async (_event, params: import('../../types').GenerateCertParams) => {
      const mainWindow = getMainWindow()
      if (!mainWindow) return null
      const p12Buf = await signatureService.generateSelfSignedCert(params)
      const safeName = (params.commonName || 'stampdesk').replace(/[\\/:*?"<>|]/g, '_')
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '保存自签名 P12 证书',
        defaultPath: `${safeName}_cert.p12`,
        filters: [{ name: 'P12/PFX 证书', extensions: ['p12', 'pfx'] }],
      })
      if (result.canceled || !result.filePath) return null
      await fs.writeFile(result.filePath, p12Buf)
      return result.filePath
    }
  )

  /** 【FEAT-32】一键核验 PDF 数字签名与本地台账 */
  ipcMain.handle(IpcChannels.VERIFY_PDF_SIGNATURE, async (_event, filePath: string) => {
    return signatureService.verifyPdfSignatures(filePath)
  })

  /** 【FEAT-33】最近打开文档 */
  ipcMain.handle(IpcChannels.LIST_RECENT_FILES, async () => {
    return workspaceService.listRecentFiles()
  })
  ipcMain.handle(
    IpcChannels.ADD_RECENT_FILE,
    async (_event, item: Omit<import('../../types').RecentFileItem, 'openedAt'>) => {
      return workspaceService.addRecentFile(item)
    }
  )
  ipcMain.handle(IpcChannels.CLEAR_RECENT_FILES, async () => {
    return workspaceService.clearRecentFiles()
  })

  /** 【FEAT-33】工作区草稿自动恢复 */
  ipcMain.handle(IpcChannels.LOAD_DRAFT, async () => {
    return workspaceService.loadWorkspaceDraft()
  })
  ipcMain.handle(
    IpcChannels.SAVE_DRAFT,
    async (_event, draft: import('../../types').WorkspaceDraft) => {
      return workspaceService.saveWorkspaceDraft(draft)
    }
  )
  ipcMain.handle(IpcChannels.CLEAR_DRAFT, async () => {
    return workspaceService.clearWorkspaceDraft()
  })

  /** 【FEAT-33】检查更新与安全打开外部链接 */
  ipcMain.handle(IpcChannels.CHECK_UPDATE, async () => {
    return workspaceService.checkForUpdates()
  })
  ipcMain.handle(IpcChannels.OPEN_EXTERNAL_URL, async (_event, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
    }
  })

  /** 【FEAT-50】导出单模板分享包（.sdtemplate.json） */
  ipcMain.handle(
    IpcChannels.EXPORT_TEMPLATE_SHARE,
    async (
      _event,
      pkg: import('../../core/templateShare').SharedTemplatePackage,
      defaultName: string
    ) => {
      const mainWindow = getMainWindow()
      if (!mainWindow) return null
      const safeName = (defaultName || 'template').replace(/[\\/:*?"<>|]/g, '_')
      const finalDefault = safeName.endsWith('.sdtemplate.json')
        ? safeName
        : `${safeName}.sdtemplate.json`
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '导出单模板分享包',
        defaultPath: finalDefault,
        filters: [{ name: 'StampDesk 模板包', extensions: ['sdtemplate.json', 'json'] }],
      })
      if (result.canceled || !result.filePath) return null
      await fs.writeFile(result.filePath, JSON.stringify(pkg, null, 2), 'utf-8')
      return result.filePath
    }
  )

  /** 【FEAT-50】选择并解析单模板分享包 */
  ipcMain.handle(IpcChannels.IMPORT_TEMPLATE_SHARE, async (_event, filePath?: string) => {
    let targetPath = filePath
    if (!targetPath) {
      const mainWindow = getMainWindow()
      if (!mainWindow) return null
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '导入单模板分享包 (.sdtemplate.json)',
        filters: [{ name: 'StampDesk 模板包', extensions: ['sdtemplate.json', 'json'] }],
        properties: ['openFile'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      targetPath = result.filePaths[0]
    }
    const raw = await fs.readFile(targetPath, 'utf-8')
    const parsed = parseSharedTemplatePackage(raw)
    if (!parsed.ok) {
      throw new Error(`模板分享包解析失败：${parsed.error}`)
    }
    return { filePath: targetPath, pkg: parsed.data }
  })

  /** 【FEAT-55】本机受信任证书白名单 */
  ipcMain.handle(IpcChannels.LIST_TRUSTED_CERTS, async () => {
    return storageService.loadTrustedCerts()
  })
  ipcMain.handle(
    IpcChannels.ADD_TRUSTED_CERT,
    async (_event, entry: Omit<import('../../core/verifyStatus').TrustedCertEntry, 'addedAt'>) => {
      return storageService.addTrustedCert(entry)
    }
  )
  ipcMain.handle(IpcChannels.REMOVE_TRUSTED_CERT, async (_event, fingerprintSha256: string) => {
    return storageService.removeTrustedCert(fingerprintSha256)
  })

  /** 【FEAT-55】导出 HTML 核验报告 */
  ipcMain.handle(IpcChannels.EXPORT_VERIFY_REPORT, async (_event, html: string, defaultName: string) => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const safeName = (defaultName || '签章核验报告.html').replace(/[\\/:*?"<>|]/g, '_')
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出电子签章核验报告',
      defaultPath: safeName.endsWith('.html') ? safeName : `${safeName}.html`,
      filters: [{ name: 'HTML 报告', extensions: ['html'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.writeFile(result.filePath, html, 'utf-8')
    return result.filePath
  })

  /** 【FEAT-56】Electron safeStorage 安全存储 */
  ipcMain.handle(IpcChannels.IS_SAFE_STORAGE_AVAILABLE, async () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  })
  ipcMain.handle(IpcChannels.ENCRYPT_SECRET, async (_event, plainText: string) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('当前操作系统不支持安全密钥托管（safeStorage 不可用）')
    }
    const encrypted = safeStorage.encryptString(String(plainText ?? ''))
    return encrypted.toString('base64')
  })

  /** 【FEAT-61】印章组合预设 */
  ipcMain.handle(IpcChannels.LIST_STAMP_GROUPS, async () => {
    return storageService.loadStampGroups()
  })
  ipcMain.handle(
    IpcChannels.SAVE_STAMP_GROUPS,
    async (_event, groups: import('../../core/stampGroup').StampGroup[]) => {
      return storageService.saveStampGroups(Array.isArray(groups) ? groups : [])
    }
  )

  /** 【FEAT-65】热文件夹 failed/ 隔离队列查看、重投、清空 */
  ipcMain.handle(IpcChannels.LIST_WATCH_FAILED, async (_event, ruleId: string) => {
    return watchService.listFailedFiles(ruleId)
  })
  ipcMain.handle(IpcChannels.REQUEUE_WATCH_FAILED, async (_event, ruleId: string, fileName: string) => {
    return watchService.requeueFailedFile(ruleId, fileName)
  })
  ipcMain.handle(IpcChannels.CLEAR_WATCH_FAILED, async (_event, ruleId: string) => {
    return watchService.clearFailedFiles(ruleId)
  })

  // 说明：process-stamp 通道已删除（BUG-14 死代码清理）
}
