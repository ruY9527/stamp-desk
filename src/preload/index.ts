/**
 * Electron Preload 脚本
 * 使用 contextBridge 安全地将 Node.js API 暴露给渲染进程
 * 【BUG-10】所有 IPC 通道统一引用 IpcChannels 枚举，消除魔法字符串
 */

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IpcChannels } from '../types'
import type {
  ElectronAPI,
  StampPdfParams,
  BatchTaskParams,
  BatchProgress,
  BatchResult,
  StampTemplate,
  StampConfig,
  PdfMeta,
} from '../types'

/** 暴露给渲染进程的 API（类型与 ElectronAPI 严格对齐） */
const electronAPI: ElectronAPI = {
  /** 获取拖拽文件的路径（Electron 33+ 替代 File.path） */
  getPathForFile: (file: File) => webUtils.getPathForFile(file),

  /** 选择 PDF 文件（多选） */
  selectPdf: () => ipcRenderer.invoke(IpcChannels.SELECT_PDF),

  /** 选择印章图片 */
  selectStamp: () => ipcRenderer.invoke(IpcChannels.SELECT_STAMP),

  /** 读取文件内容为 ArrayBuffer */
  readFile: (filePath: string) => ipcRenderer.invoke(IpcChannels.READ_FILE, filePath),

  /** 读取 PDF 文件并返回页数与真实文件大小 */
  readPdf: (filePath: string) => ipcRenderer.invoke(IpcChannels.READ_PDF, filePath),

  /** 【BUG-09】轻量读取 PDF 元数据 */
  getPdfMeta: (filePath: string) => ipcRenderer.invoke(IpcChannels.GET_PDF_META, filePath) as Promise<PdfMeta>,

  /** 将印章与骑缝章写入 PDF（传文件路径，避免 ArrayBuffer IPC detach） */
  stampPdf: (params: StampPdfParams) =>
    ipcRenderer.invoke(IpcChannels.STAMP_PDF, params) as Promise<Uint8Array>,

  /** 保存文件到指定路径 */
  saveFile: (data: Uint8Array, defaultName: string) =>
    ipcRenderer.invoke(IpcChannels.SAVE_FILE, data, defaultName),

  /** 批量处理 PDF */
  batchProcess: (tasks: BatchTaskParams[]) =>
    ipcRenderer.invoke(IpcChannels.BATCH_PROCESS, { tasks }) as Promise<BatchResult[]>,

  /** 在文件管理器中显示文件 */
  showItemInFolder: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.SHOW_ITEM_IN_FOLDER, filePath),

  /** 保存模板 */
  saveTemplate: (template: StampTemplate) => ipcRenderer.invoke(IpcChannels.SAVE_TEMPLATE, template),

  /** 加载模板 */
  loadTemplate: (templateId: string) => ipcRenderer.invoke(IpcChannels.LOAD_TEMPLATE, templateId),

  /** 删除模板 */
  deleteTemplate: (templateId: string) => ipcRenderer.invoke(IpcChannels.DELETE_TEMPLATE, templateId),

  /** 获取模板列表 */
  listTemplates: () => ipcRenderer.invoke(IpcChannels.LIST_TEMPLATES),

  /** 保存印章库 */
  saveStamps: (stamps: StampConfig[]) => ipcRenderer.invoke(IpcChannels.SAVE_STAMPS, stamps),

  /** 加载印章库 */
  loadStamps: () => ipcRenderer.invoke(IpcChannels.LOAD_STAMPS),

  /** 监听批量处理进度，返回取消订阅函数 */
  onBatchProgress: (callback: (progress: BatchProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: BatchProgress) => {
      callback(progress)
    }
    ipcRenderer.on(IpcChannels.BATCH_PROGRESS, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.BATCH_PROGRESS, handler)
    }
  },
}

/** 通过 contextBridge 将 API 暴露到 window.electronAPI */
contextBridge.exposeInMainWorld('electronAPI', electronAPI)
