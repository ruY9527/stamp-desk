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
} from '../../types'
import * as pdfService from '../services/pdfService'
import * as storageService from '../services/storageService'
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
      (params.crossPageStamps || []) as pdfService.CrossPageDrawItem[]
    )
    // 转为 Buffer 以便 IPC 序列化（Uint8Array 无法被 structured clone）
    return Buffer.from(pdfBytes)
  })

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
   * 批量处理 PDF
   * 【BUG-01】每个任务透传 crossPageStamps；【BUG-06】输出路径防覆盖源文件
   */
  ipcMain.handle(
    IpcChannels.BATCH_PROCESS,
    async (event, payload: { tasks: BatchTaskParams[] } | BatchTaskParams[]) => {
      // 兼容旧调用：既收 { tasks: [] } 也收直接数组
      const rawTasks = Array.isArray(payload) ? payload : payload?.tasks
      const tasks: pdfService.BatchParams[] = (rawTasks || []).map((task) => ({
        taskId: task.taskId,
        pdfPath: task.pdfPath,
        stamps: task.stamps as pdfService.StampDrawItem[],
        crossPageStamps: task.crossPageStamps as pdfService.CrossPageDrawItem[] | undefined,
        outputPath: ensureNonSourceOutputPath(task.outputPath, task.pdfPath),
      }))

      const report = (
        taskId: string,
        progress: number,
        status: BatchProgress['status'],
        extra?: { outputPath?: string; error?: string }
      ) => {
        const progressPayload: BatchProgress = { taskId, progress, status, ...extra }
        event.sender.send(IpcChannels.BATCH_PROGRESS, progressPayload)
      }

      const results = await pdfService.batchProcess(tasks, report)
      return results as BatchResult[]
    }
  )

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

  // 说明：process-stamp 通道已删除（BUG-14 死代码清理）
}
