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
  WatchConfig,
  WatchStatus,
  WatchLogEntry,
  FlattenPage,
  FlattenOptions,
  CertInfo,
  SignPdfParams,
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

  /** 批量处理 PDF（FEAT-08/09：透传输出策略与并发度） */
  batchProcess: (
    tasks: BatchTaskParams[],
    options?: { outputOptions?: import('../types').BatchOutputOptions; concurrency?: number }
  ) =>
    ipcRenderer.invoke(IpcChannels.BATCH_PROCESS, {
      tasks,
      ...(options || {}),
    }) as Promise<BatchResult[]>,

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

  /** 【FEAT-07】导出备份 */
  exportBundle: () => ipcRenderer.invoke(IpcChannels.EXPORT_BUNDLE) as Promise<string | null>,

  /** 【FEAT-07】选择备份文件 */
  selectBundle: () => ipcRenderer.invoke(IpcChannels.SELECT_BUNDLE) as Promise<string | null>,

  /** 【FEAT-07】合并导入备份 */
  importBundle: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.IMPORT_BUNDLE, filePath) as Promise<{ stamps: number; templates: number }>,

  /** 【FEAT-08】选择输出目录 */
  selectDirectory: () => ipcRenderer.invoke(IpcChannels.SELECT_DIRECTORY) as Promise<string | null>,

  /** 【FEAT-09】递归扫描目录下 PDF */
  scanPdfFolder: (dir: string) => ipcRenderer.invoke(IpcChannels.SCAN_PDF_FOLDER, dir) as Promise<string[]>,

  /** 【FEAT-09】取消批量处理 */
  cancelBatch: () => ipcRenderer.invoke(IpcChannels.CANCEL_BATCH) as Promise<void>,

  /** 【FEAT-09】保存批量报告 CSV */
  saveBatchReport: (csv: string, defaultName: string) =>
    ipcRenderer.invoke(IpcChannels.SAVE_BATCH_REPORT, csv, defaultName) as Promise<string | null>,

  /** 【FEAT-10】启动热文件夹监控 */
  startWatch: (config: WatchConfig) => ipcRenderer.invoke(IpcChannels.START_WATCH, config) as Promise<void>,

  /** 【FEAT-10】停止热文件夹监控 */
  stopWatch: () => ipcRenderer.invoke(IpcChannels.STOP_WATCH) as Promise<void>,

  /** 【FEAT-10】查询监控状态 */
  getWatchStatus: () => ipcRenderer.invoke(IpcChannels.GET_WATCH_STATUS) as Promise<WatchStatus>,

  /** 【FEAT-10】监听监控日志，返回取消订阅函数 */
  onWatchLog: (callback: (entry: WatchLogEntry) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, entry: WatchLogEntry) => callback(entry)
    ipcRenderer.on(IpcChannels.WATCH_LOG, handler)
    return () => {
      ipcRenderer.removeListener(IpcChannels.WATCH_LOG, handler)
    }
  },

  /** 【FEAT-12】扁平化 PDF */
  flattenPdf: (pages: FlattenPage[], options?: FlattenOptions) =>
    ipcRenderer.invoke(IpcChannels.FLATTEN_PDF, pages, options) as Promise<Uint8Array>,

  /** 【FEAT-14】选择 P12/PFX 证书 */
  selectCert: () => ipcRenderer.invoke(IpcChannels.SELECT_CERT) as Promise<string | null>,

  /** 【FEAT-14】验证证书密码并读取主体信息 */
  verifyCert: (certPath: string, password: string) =>
    ipcRenderer.invoke(IpcChannels.VERIFY_CERT, certPath, password) as Promise<CertInfo>,

  /** 【FEAT-14】对 PDF 附加数字签名 */
  signPdf: (params: SignPdfParams) =>
    ipcRenderer.invoke(IpcChannels.SIGN_PDF, params) as Promise<Uint8Array>,

  /** 【FEAT-16】打开应用日志目录 */
  openLogs: () => ipcRenderer.invoke(IpcChannels.OPEN_LOGS) as Promise<string>,

  /** 【FEAT-16】获取应用日志目录路径 */
  getLogDir: () => ipcRenderer.invoke(IpcChannels.GET_LOG_DIR) as Promise<string>,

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
