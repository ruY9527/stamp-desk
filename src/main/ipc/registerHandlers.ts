/**
 * IPC 通道注册模块
 * 【BUG-14 主进程模块化拆分】集中注册所有 ipcMain.handle
 * 【BUG-10】所有通道统一使用 IpcChannels 枚举，消除魔法字符串
 */

import { ipcMain, dialog, shell } from 'electron'
import fs from 'fs/promises'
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
} from '../../types'
import * as pdfService from '../services/pdfService'
import * as storageService from '../services/storageService'
import * as watchService from '../services/watchService'
import * as signatureService from '../services/signatureService'
import { logService } from '../services/logService'
import type { WatchConfig, SignPdfParams } from '../../types'
import { getMainWindow } from '../window'

/**
 * 【BUG-06】批量输出路径兜底：若目标路径与源路径相同则追加时间戳，防止覆盖源文件
 */
function ensureNonSourceOutputPath(outputPath: string, sourcePath: string): string {
  if (path.resolve(outputPath) === path.resolve(sourcePath)) {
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
   */
  ipcMain.handle(IpcChannels.STAMP_PDF, async (_event, params: StampPdfParams) => {
    const pdfBytes = await pdfService.stampPdfFile(
      params.filePath,
      params.stamps as pdfService.StampDrawItem[],
      (params.crossPageStamps || []) as pdfService.CrossPageDrawItem[],
      params.watermark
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
          }
        | BatchTaskParams[]
    ) => {
      // 兼容旧调用：既收 { tasks: [] } 也收直接数组
      const isLegacyArray = Array.isArray(payload)
      const rawTasks: BatchTaskParams[] = isLegacyArray ? payload : payload?.tasks || []
      const outputOptions = isLegacyArray ? undefined : payload.outputOptions
      const concurrency = isLegacyArray ? undefined : payload.concurrency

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

      const results = await pdfService.batchProcess(tasks, report, { concurrency })
      return results as BatchResult[]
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

  /** 【FEAT-07】导出印章库 + 模板为单个 JSON 备份文件 */
  ipcMain.handle(IpcChannels.EXPORT_BUNDLE, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出印章库备份',
      defaultPath: `stampdesk-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return null
    const bundle: StampBundle = {
      version: 1,
      exportedAt: Date.now(),
      stamps: await storageService.loadStamps(),
      templates: await storageService.listTemplates(),
    }
    await fs.writeFile(result.filePath, JSON.stringify(bundle, null, 2), 'utf-8')
    return result.filePath
  })

  /** 【FEAT-07】选择备份文件 */
  ipcMain.handle(IpcChannels.SELECT_BUNDLE, async () => {
    const mainWindow = getMainWindow()
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择备份文件',
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    return result.filePaths[0]
  })

  /** 【FEAT-07】合并导入备份（按 ID 去重） */
  ipcMain.handle(IpcChannels.IMPORT_BUNDLE, async (_event, filePath: string) => {
    const content = await fs.readFile(filePath, 'utf-8')
    const bundle = JSON.parse(content) as StampBundle
    return storageService.importBundle(bundle)
  })

  /** 【FEAT-10】热文件夹监控：注入日志发射器后注册启停/状态通道 */
  watchService.setLogEmitter((entry) => {
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IpcChannels.WATCH_LOG, entry)
    }
  })
  ipcMain.handle(IpcChannels.START_WATCH, async (_event, config: WatchConfig) => {
    await watchService.startWatch(config)
  })
  ipcMain.handle(IpcChannels.STOP_WATCH, async () => {
    watchService.stopWatch()
  })
  ipcMain.handle(IpcChannels.GET_WATCH_STATUS, async () => {
    return watchService.getWatchStatus()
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

  // 说明：process-stamp 通道已删除（BUG-14 死代码清理）
}
