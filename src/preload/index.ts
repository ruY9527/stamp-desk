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
  WatchStatusSummary,
  WatchLogEntry,
  FlattenPage,
  FlattenOptions,
  CertInfo,
  SignPdfParams,
  WriteBatchOutputParams,
  WriteBatchOutputResult,
  PdfPageOp,
  PdfBytesResult,
  ImageToPdfMode,
  WatchRule,
  AppPrefs,
  AuditRecord,
  AuditRecordInput,
  AuditQueryFilter,
} from '../types'

/** 外部打开 PDF 缓冲队列：preload 在 did-finish-load 之前已挂载，避免 React useEffect 注册前丢失冷启动事件 */
const pendingExternalPdfs: string[] = []
const externalPdfListeners = new Set<(filePath: string) => void>()

ipcRenderer.on(IpcChannels.OPEN_EXTERNAL_PDF, (_event, filePath: string) => {
  if (externalPdfListeners.size === 0) {
    pendingExternalPdfs.push(filePath)
    return
  }
  for (const listener of externalPdfListeners) {
    listener(filePath)
  }
})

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

  /** 批量处理 PDF（FEAT-08/09：透传输出策略与并发度；FEAT-17：透传安全导出选项） */
  batchProcess: (
    tasks: BatchTaskParams[],
    options?: {
      outputOptions?: import('../types').BatchOutputOptions
      concurrency?: number
      security?: import('../types').BatchSecurityOptions
    }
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

  /** 【FEAT-07/72】导出备份（可选传口令生成 AES-256-GCM 加密备份 .sdbundle.enc） */
  exportBundle: (password?: string) =>
    ipcRenderer.invoke(IpcChannels.EXPORT_BUNDLE, password) as Promise<string | null>,

  /** 【FEAT-07】选择备份文件 */
  selectBundle: () => ipcRenderer.invoke(IpcChannels.SELECT_BUNDLE) as Promise<string | null>,

  /** 【FEAT-07/72】合并导入备份（加密包需传口令） */
  importBundle: (filePath: string, password?: string) =>
    ipcRenderer.invoke(IpcChannels.IMPORT_BUNDLE, filePath, password) as Promise<{
      stamps: number
      templates: number
    }>,

  /** 【FEAT-72】探测备份文件是否加密 */
  isBundleEncrypted: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.IS_BUNDLE_ENCRYPTED, filePath) as Promise<boolean>,

  /** 【FEAT-70】选择 CSV 变量表文件 */
  selectCsv: () => ipcRenderer.invoke(IpcChannels.SELECT_CSV) as Promise<string | null>,

  /** 【FEAT-70】读取 UTF-8 文本文件 */
  readTextFile: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.READ_TEXT_FILE, filePath) as Promise<string>,

  /** 【FEAT-75】用系统默认程序打开本地文件 */
  openFilePath: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.OPEN_FILE_PATH, filePath) as Promise<void>,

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

  /** 【FEAT-10/22】查询监控状态（多规则汇总） */
  getWatchStatus: () => ipcRenderer.invoke(IpcChannels.GET_WATCH_STATUS) as Promise<WatchStatusSummary>,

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

  /** 【FEAT-17】按输出策略把最终字节写盘（扁平化批量流水线） */
  writeBatchOutput: (params: WriteBatchOutputParams) =>
    ipcRenderer.invoke(IpcChannels.WRITE_BATCH_OUTPUT, params) as Promise<WriteBatchOutputResult>,

  /** 【FEAT-20】页面管理：删页 / 旋转 / 调序，返回新字节流 */
  manipulatePdfPages: (pdfBytes: Uint8Array, ops: PdfPageOp[]) =>
    ipcRenderer.invoke(IpcChannels.MANIPULATE_PDF_PAGES, pdfBytes, ops) as Promise<Uint8Array>,

  /** 【FEAT-20】按序合并多个 PDF（baseBytes 为内存中的当前文档，置于最前） */
  mergePdfFiles: (filePaths: string[], baseBytes?: Uint8Array) =>
    ipcRenderer.invoke(IpcChannels.MERGE_PDF_FILES, filePaths, baseBytes) as Promise<PdfBytesResult>,

  /** 【FEAT-21】选择图片文件（多选） */
  selectImages: () => ipcRenderer.invoke(IpcChannels.SELECT_IMAGES) as Promise<string[] | null>,

  /** 【FEAT-21】图片转 PDF */
  imagesToPdf: (filePaths: string[], mode?: ImageToPdfMode) =>
    ipcRenderer.invoke(IpcChannels.IMAGES_TO_PDF, filePaths, mode) as Promise<PdfBytesResult>,

  /** 【FEAT-22】热文件夹规则 */
  listWatchRules: () => ipcRenderer.invoke(IpcChannels.LIST_WATCH_RULES) as Promise<WatchRule[]>,

  saveWatchRule: (rule: WatchRule) =>
    ipcRenderer.invoke(IpcChannels.SAVE_WATCH_RULE, rule) as Promise<WatchRule[]>,

  deleteWatchRule: (ruleId: string) =>
    ipcRenderer.invoke(IpcChannels.DELETE_WATCH_RULE, ruleId) as Promise<WatchRule[]>,

  toggleWatchRule: (ruleId: string, enabled: boolean) =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_WATCH_RULE, ruleId, enabled) as Promise<WatchRule[]>,

  /** 【FEAT-22】托盘常驻偏好 */
  getTraySetting: () => ipcRenderer.invoke(IpcChannels.GET_TRAY_SETTING) as Promise<AppPrefs>,

  setTraySetting: (prefs: Partial<AppPrefs>) =>
    ipcRenderer.invoke(IpcChannels.SET_TRAY_SETTING, prefs) as Promise<AppPrefs>,

  /** 【FEAT-23】签章台账 */
  appendAuditRecord: (record: AuditRecordInput) =>
    ipcRenderer.invoke(IpcChannels.APPEND_AUDIT_RECORD, record) as Promise<boolean>,

  queryAuditRecords: (filter?: AuditQueryFilter) =>
    ipcRenderer.invoke(IpcChannels.QUERY_AUDIT_RECORDS, filter) as Promise<AuditRecord[]>,

  exportAuditCsv: (records: AuditRecord[], defaultName: string) =>
    ipcRenderer.invoke(IpcChannels.EXPORT_AUDIT_CSV, records, defaultName) as Promise<string | null>,

  clearAuditRecords: () => ipcRenderer.invoke(IpcChannels.CLEAR_AUDIT_RECORDS) as Promise<boolean>,

  /** 【FEAT-27】计算文件或内存字节的 SHA-256 */
  hashPdfBytes: (input: { filePath?: string; bytes?: Uint8Array }) =>
    ipcRenderer.invoke(IpcChannels.HASH_PDF_BYTES, input) as Promise<string>,

  /** 【FEAT-28】批量文件名自动路由规则 */
  listRoutingRules: () =>
    ipcRenderer.invoke(IpcChannels.LIST_ROUTING_RULES) as Promise<
      import('../core/batchRouter').BatchRoutingRule[]
    >,

  saveRoutingRules: (rules: import('../core/batchRouter').BatchRoutingRule[]) =>
    ipcRenderer.invoke(IpcChannels.SAVE_ROUTING_RULES, rules) as Promise<boolean>,

  /** 【FEAT-30】提取指定页 / 拆分 PDF */
  extractPdfPages: (pdfBytes: Uint8Array, pageIndices: number[]) =>
    ipcRenderer.invoke(IpcChannels.EXTRACT_PDF_PAGES, pdfBytes, pageIndices) as Promise<PdfBytesResult>,

  splitPdfToDir: (pdfBytes: Uint8Array, chunks: number[][], outputDir: string, baseName: string) =>
    ipcRenderer.invoke(IpcChannels.SPLIT_PDF_TO_DIR, pdfBytes, chunks, outputDir, baseName) as Promise<string[]>,

  /** 【FEAT-31】自签名 P12 证书生成 */
  generateSelfSignedCert: (params: import('../types').GenerateCertParams) =>
    ipcRenderer.invoke(IpcChannels.GENERATE_SELF_SIGNED_CERT, params) as Promise<string | null>,

  /** 【FEAT-32】PDF 签章与台账一键核验 */
  verifyPdfSignature: (filePath: string) =>
    ipcRenderer.invoke(IpcChannels.VERIFY_PDF_SIGNATURE, filePath) as Promise<
      import('../core/verifyStatus').PdfVerifyReport
    >,

  /** 【FEAT-33】最近打开文档 */
  listRecentFiles: () =>
    ipcRenderer.invoke(IpcChannels.LIST_RECENT_FILES) as Promise<
      import('../types').RecentFileItem[]
    >,
  addRecentFile: (item: Omit<import('../types').RecentFileItem, 'openedAt'>) =>
    ipcRenderer.invoke(IpcChannels.ADD_RECENT_FILE, item) as Promise<
      import('../types').RecentFileItem[]
    >,
  clearRecentFiles: () => ipcRenderer.invoke(IpcChannels.CLEAR_RECENT_FILES) as Promise<boolean>,

  /** 【FEAT-33】工作区草稿自动恢复 */
  loadDraft: () =>
    ipcRenderer.invoke(IpcChannels.LOAD_DRAFT) as Promise<import('../types').WorkspaceDraft | null>,
  saveDraft: (draft: import('../types').WorkspaceDraft) =>
    ipcRenderer.invoke(IpcChannels.SAVE_DRAFT, draft) as Promise<boolean>,
  clearDraft: () => ipcRenderer.invoke(IpcChannels.CLEAR_DRAFT) as Promise<boolean>,

  /** 【FEAT-33】检查更新 / 打开外部链接 / 外部文件关联打开监听 */
  checkUpdate: () =>
    ipcRenderer.invoke(IpcChannels.CHECK_UPDATE) as Promise<import('../types').UpdateCheckResult>,
  openExternalUrl: (url: string) =>
    ipcRenderer.invoke(IpcChannels.OPEN_EXTERNAL_URL, url) as Promise<void>,
  onOpenExternalPdf: (callback: (filePath: string) => void) => {
    externalPdfListeners.add(callback)
    if (pendingExternalPdfs.length > 0) {
      const queued = pendingExternalPdfs.splice(0)
      for (const fp of queued) {
        callback(fp)
      }
    }
    return () => {
      externalPdfListeners.delete(callback)
    }
  },

  /** 【FEAT-50】单模板分享包导出 / 导入 */
  exportTemplateShare: (pkg, defaultName) =>
    ipcRenderer.invoke(IpcChannels.EXPORT_TEMPLATE_SHARE, pkg, defaultName) as Promise<string | null>,
  importTemplateShare: (filePath?: string) =>
    ipcRenderer.invoke(IpcChannels.IMPORT_TEMPLATE_SHARE, filePath) as Promise<{
      filePath: string
      pkg: import('../core/templateShare').SharedTemplatePackage
    } | null>,

  /** 【FEAT-55】本机受信任证书白名单与核验报告导出 */
  listTrustedCerts: () =>
    ipcRenderer.invoke(IpcChannels.LIST_TRUSTED_CERTS) as Promise<
      import('../core/verifyStatus').TrustedCertEntry[]
    >,
  addTrustedCert: (entry) =>
    ipcRenderer.invoke(IpcChannels.ADD_TRUSTED_CERT, entry) as Promise<
      import('../core/verifyStatus').TrustedCertEntry[]
    >,
  removeTrustedCert: (fingerprintSha256: string) =>
    ipcRenderer.invoke(IpcChannels.REMOVE_TRUSTED_CERT, fingerprintSha256) as Promise<
      import('../core/verifyStatus').TrustedCertEntry[]
    >,
  exportVerifyReport: (html: string, defaultName: string) =>
    ipcRenderer.invoke(IpcChannels.EXPORT_VERIFY_REPORT, html, defaultName) as Promise<string | null>,

  /** 【FEAT-56】Electron safeStorage 安全存储 */
  isSafeStorageAvailable: () =>
    ipcRenderer.invoke(IpcChannels.IS_SAFE_STORAGE_AVAILABLE) as Promise<boolean>,
  encryptSecret: (plainText: string) =>
    ipcRenderer.invoke(IpcChannels.ENCRYPT_SECRET, plainText) as Promise<string>,

  /** 【FEAT-61】印章组合预设 */
  listStampGroups: () =>
    ipcRenderer.invoke(IpcChannels.LIST_STAMP_GROUPS) as Promise<
      import('../core/stampGroup').StampGroup[]
    >,
  saveStampGroups: (groups) =>
    ipcRenderer.invoke(IpcChannels.SAVE_STAMP_GROUPS, groups) as Promise<boolean>,

  /** 【FEAT-65】热文件夹 failed/ 隔离队列查看、重投、清空 */
  listWatchFailed: (ruleId: string) =>
    ipcRenderer.invoke(IpcChannels.LIST_WATCH_FAILED, ruleId) as Promise<
      import('../types').WatchFailedFile[]
    >,
  requeueWatchFailed: (ruleId: string, fileName: string) =>
    ipcRenderer.invoke(IpcChannels.REQUEUE_WATCH_FAILED, ruleId, fileName) as Promise<boolean>,
  clearWatchFailed: (ruleId: string) =>
    ipcRenderer.invoke(IpcChannels.CLEAR_WATCH_FAILED, ruleId) as Promise<number>,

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
