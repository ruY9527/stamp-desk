/**
 * 全局类型定义
 * 定义应用中使用的所有 TypeScript 类型
 *
 * 【BUG-10 修复】统一所有跨进程契约：
 * - 补全 IpcChannels 枚举，主进程 / preload 全部引用，消除魔法字符串
 * - selectPdf 返回 string[]（多选）、readPdf 返回真实 fileSize、新增 getPdfMeta
 * - BatchTaskParams 补 taskId、crossPageStamps
 * - StampPosition.width/height 明确为归一化比例(0-1)，补 id / opacity
 * - 【BUG-01】新增骑缝章跨进程输入契约与模板持久化字段
 * - 【FEAT-01~04】新增骑缝章页码范围/透明度、物理尺寸、智能定位规则字段（全部可选，向后兼容）
 */

import type { PageRule, KeywordAnchorRule } from '../core/pageRules'

// 重导出智能定位规则类型，方便各进程从 types 统一引用
export type { PageRule, KeywordAnchorRule, KeywordMatchMode } from '../core/pageRules'

/** 印章位置信息（全部为归一化坐标，值域 0-1） */
export interface StampPosition {
  /** 距离 PDF 页面左侧的归一化比例 (0-1) */
  x: number
  /** 距离 PDF 页面顶部的归一化比例 (0-1) */
  y: number
  /** 印章宽度占页面宽度的归一化比例 (0-1)，非 px */
  width: number
  /** 印章高度占页面高度的归一化比例 (0-1)，非 px */
  height: number
  /** 旋转角度(度，顺时针) */
  rotation: number
  /** 目标页码 (从 0 开始) */
  pageIndex: number
  /** 透明度 (0-1)，默认 1；预览与导出共用 */
  opacity?: number
  /** 可选的唯一标识（兼容旧模板） */
  id?: string
}

/** 印章配置 */
export interface StampConfig {
  /** 唯一标识 */
  id: string
  /** 印章名称 */
  name: string
  /** 印章图片的 Base64 编码（不含 data: 前缀） */
  imageBase64: string
  /** 印章图片路径 */
  imagePath?: string
  /** 图片 MIME 类型（默认 image/png）【BUG-07】 */
  mimeType?: string
  /** 默认宽度(px，图片原始尺寸) */
  defaultWidth: number
  /** 默认高度(px，图片原始尺寸) */
  defaultHeight: number
  /** 【FEAT-07】分类标签（公章/财务/签名/个人等） */
  category?: string
  /** 【FEAT-02/07】默认物理宽度（mm），用于按 mm 放置 */
  defaultWidthMm?: number
  /** 【FEAT-07】创建时间戳 */
  createdAt?: number
}

/** PDF 文件信息 */
export interface PdfFileInfo {
  /** 文件路径 */
  filePath: string
  /** 文件名 */
  fileName: string
  /** 页数 */
  pageCount: number
  /** 文件大小(bytes，真实值)【BUG-12】 */
  fileSize: number
}

/** 页面印章记录【BUG-11：唯一 id 作为列表 key】 */
export interface PageStamp {
  /** 唯一标识 */
  id: string
  /** 印章配置 ID */
  stampConfigId: string
  /** 位置信息 */
  position: StampPosition
  /** 【FEAT-03】相对页码规则；无则按 position.pageIndex 精确匹配（兼容旧模板） */
  pageRule?: PageRule
}

/** 模板配置【BUG-01：模板需包含骑缝章】 */
export interface StampTemplate {
  /** 模板 ID */
  id: string
  /** 模板名称 */
  name: string
  /** 印章列表 */
  stamps: PageStamp[]
  /** 骑缝章列表 */
  crossPageStamps?: CrossPageStampConfig[]
  /** 创建时间 */
  createdAt: number
  /** 是否为默认模板 */
  isDefault?: boolean
  /** 【FEAT-03】关键字定位规则列表 */
  keywordRules?: KeywordAnchorRule[]
  /** 【FEAT-13】斜向平铺文字水印配置（无则不加水印，兼容旧模板） */
  watermark?: WatermarkConfig
}

/** 骑缝章配置【BUG-01：补唯一 id 与页码范围】 */
export interface CrossPageStampConfig {
  /** 唯一标识 */
  id: string
  /** 印章配置 ID */
  stampConfigId: string
  /** 位置: left | right */
  side: 'left' | 'right'
  /** 印章高度百分比 (0-1) */
  heightPercent: number
  /** 距离顶部百分比 (0-1) */
  topPercent: number
  /** 起始页码（含，0 起；缺省为 0） */
  startPage?: number
  /** 结束页码（含，0 起；缺省为最后一页） */
  endPage?: number
  /** 【FEAT-01】透明度（0.1-1，默认 1） */
  opacity?: number
  /** 【FEAT-01】页码范围模式（无则用 startPage/endPage 或 all） */
  pageRangeMode?: 'all' | 'skipFirst' | 'skipFirstAndLast' | 'custom'
}

/** 骑缝章跨进程输入（直接使用图片内容，避免渲染进程查表）【BUG-01】 */
export interface CrossPageStampInput {
  imageBase64: string
  side: 'left' | 'right'
  heightPercent: number
  topPercent: number
  /** 【FEAT-01】透明度（0.1-1，默认 1） */
  opacity?: number
  /** 【FEAT-01】页码范围模式 */
  pageRangeMode?: 'all' | 'skipFirst' | 'skipFirstAndLast' | 'custom'
  /** 【FEAT-01】自定义起始页（0 基，闭区间） */
  startPage?: number
  /** 【FEAT-01】自定义结束页（0 基，闭区间） */
  endPage?: number
}

/** 单枚印章的跨进程输入 */
export interface StampItem {
  imageBase64: string
  position: StampPosition
}

/** 批量处理任务状态 */
export type BatchTaskStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled'

/** 批量处理任务 */
export interface BatchTask {
  /** 任务 ID */
  id: string
  /** PDF 文件信息 */
  pdfFile: PdfFileInfo
  /** 任务状态 */
  status: BatchTaskStatus
  /** 进度百分比 (0-100) */
  progress: number
  /** 关联的模板 ID */
  templateId?: string
  /** 错误信息 */
  error?: string
  /** 输出路径 */
  outputPath?: string
  /** 【FEAT-09】处理耗时（ms） */
  durationMs?: number
  /** 【FEAT-09】源 PDF 页数 */
  pageCount?: number
}

/**
 * IPC 通道枚举
 * 主进程 ipcMain.handle / preload ipcRenderer.invoke 全部引用此枚举
 */
export enum IpcChannels {
  /** 选择 PDF 文件（多选） */
  SELECT_PDF = 'select-pdf',
  /** 选择印章图片 */
  SELECT_STAMP = 'select-stamp',
  /** 读取文件为 ArrayBuffer */
  READ_FILE = 'read-file',
  /** 读取 PDF 文件（含 buffer / pageCount / fileSize） */
  READ_PDF = 'read-pdf',
  /** 轻量读取 PDF 元数据（仅 pageCount / fileSize，不传 Buffer）【BUG-09】 */
  GET_PDF_META = 'get-pdf-meta',
  /** 写入印章到 PDF */
  STAMP_PDF = 'stamp-pdf',
  /** 保存文件 */
  SAVE_FILE = 'save-file',
  /** 批量处理 */
  BATCH_PROCESS = 'batch-process',
  /** 批量进度事件 */
  BATCH_PROGRESS = 'batch-progress',
  /** 保存模板 */
  SAVE_TEMPLATE = 'save-template',
  /** 加载模板 */
  LOAD_TEMPLATE = 'load-template',
  /** 删除模板 */
  DELETE_TEMPLATE = 'delete-template',
  /** 获取模板列表 */
  LIST_TEMPLATES = 'list-templates',
  /** 在文件管理器中显示文件 */
  SHOW_ITEM_IN_FOLDER = 'show-item-in-folder',
  /** 保存印章库 */
  SAVE_STAMPS = 'save-stamps',
  /** 加载印章库 */
  LOAD_STAMPS = 'load-stamps',
  /** 【FEAT-07】导出印章库+模板备份文件 */
  EXPORT_BUNDLE = 'export-bundle',
  /** 【FEAT-07】选择备份文件用于导入 */
  SELECT_BUNDLE = 'select-bundle',
  /** 【FEAT-07】合并导入备份（按 ID 去重） */
  IMPORT_BUNDLE = 'import-bundle',
  /** 【FEAT-08】选择输出目录 */
  SELECT_DIRECTORY = 'select-directory',
  /** 【FEAT-09】递归扫描目录下的 PDF */
  SCAN_PDF_FOLDER = 'scan-pdf-folder',
  /** 【FEAT-09】取消批量处理 */
  CANCEL_BATCH = 'cancel-batch',
  /** 【FEAT-10】启动热文件夹监控 */
  START_WATCH = 'start-watch',
  /** 【FEAT-10】停止热文件夹监控 */
  STOP_WATCH = 'stop-watch',
  /** 【FEAT-10】查询热文件夹监控状态 */
  GET_WATCH_STATUS = 'get-watch-status',
  /** 【FEAT-10】热文件夹处理日志推送 */
  WATCH_LOG = 'watch-log',
  /** 【FEAT-09】保存批量处理报告 CSV */
  SAVE_BATCH_REPORT = 'save-batch-report',
  /** 【FEAT-12】把栅格化后的逐页图片合成为扁平化 PDF */
  FLATTEN_PDF = 'flatten-pdf',
  /** 【FEAT-14】选择本地 P12/PFX 数字证书 */
  SELECT_CERT = 'select-cert',
  /** 【FEAT-14】验证证书密码并读取证书信息 */
  VERIFY_CERT = 'verify-cert',
  /** 【FEAT-14】对已盖章 PDF 附加 P12/PFX 数字签名 */
  SIGN_PDF = 'sign-pdf',
  /** 【FEAT-16】打开应用日志文件目录 */
  OPEN_LOGS = 'open-logs',
  /** 【FEAT-16】读取应用日志文件目录路径 */
  GET_LOG_DIR = 'get-log-dir',
}

/** 轻量 PDF 元数据【BUG-09】 */
export interface PdfMeta {
  pageCount: number
  fileSize: number
}

/** Electron API 类型 (通过 contextBridge 暴露) */
export interface ElectronAPI {
  /** 获取拖拽文件的路径 (Electron 33+ 替代 File.path) */
  getPathForFile: (file: File) => string
  /** 选择 PDF 文件，返回文件路径数组（多选） */
  selectPdf: () => Promise<string[] | null>
  /** 选择印章图片，返回文件路径 */
  selectStamp: () => Promise<string | null>
  /** 读取文件内容为 ArrayBuffer */
  readFile: (filePath: string) => Promise<ArrayBuffer>
  /** 读取 PDF 文件并返回页数与真实文件大小 */
  readPdf: (filePath: string) => Promise<{ buffer: ArrayBuffer; pageCount: number; fileSize: number }>
  /** 轻量读取 PDF 元数据（不传输完整 Buffer） */
  getPdfMeta: (filePath: string) => Promise<PdfMeta>
  /** 将印章与骑缝章写入 PDF */
  stampPdf: (params: StampPdfParams) => Promise<Uint8Array>
  /** 保存文件到指定路径 */
  saveFile: (data: Uint8Array, defaultName: string) => Promise<string | null>
  /** 批量处理 PDF（FEAT-08/09：可带输出策略与并发度） */
  batchProcess: (
    tasks: BatchTaskParams[],
    options?: { outputOptions?: BatchOutputOptions; concurrency?: number }
  ) => Promise<BatchResult[]>
  /** 在文件管理器中显示文件 */
  showItemInFolder: (filePath: string) => Promise<void>
  /** 保存模板 */
  saveTemplate: (template: StampTemplate) => Promise<boolean>
  /** 加载模板 */
  loadTemplate: (templateId: string) => Promise<StampTemplate | null>
  /** 删除模板 */
  deleteTemplate: (templateId: string) => Promise<boolean>
  /** 获取模板列表 */
  listTemplates: () => Promise<StampTemplate[]>
  /** 监听批量处理进度 */
  onBatchProgress: (callback: (progress: BatchProgress) => void) => () => void
  /** 保存印章库 */
  saveStamps: (stamps: StampConfig[]) => Promise<boolean>
  /** 加载印章库 */
  loadStamps: () => Promise<StampConfig[]>
  /** 【FEAT-07】导出全部印章库+模板为 JSON 备份文件，返回保存路径 */
  exportBundle: () => Promise<string | null>
  /** 【FEAT-07】选择备份文件，返回文件路径 */
  selectBundle: () => Promise<string | null>
  /** 【FEAT-07】从备份文件合并导入（按 ID 去重），返回导入统计 */
  importBundle: (filePath: string) => Promise<{ stamps: number; templates: number }>
  /** 【FEAT-08】选择输出目录 */
  selectDirectory: () => Promise<string | null>
  /** 【FEAT-09】递归扫描目录下的 PDF（绝对路径数组，去重） */
  scanPdfFolder: (dir: string) => Promise<string[]>
  /** 【FEAT-09】取消批量处理 */
  cancelBatch: () => Promise<void>
  /** 【FEAT-09】保存批量报告 CSV 到指定路径，返回保存路径 */
  saveBatchReport: (csv: string, defaultName: string) => Promise<string | null>
  /** 【FEAT-10】启动热文件夹监控 */
  startWatch: (config: WatchConfig) => Promise<void>
  /** 【FEAT-10】停止热文件夹监控 */
  stopWatch: () => Promise<void>
  /** 【FEAT-10】查询监控状态 */
  getWatchStatus: () => Promise<WatchStatus>
  /** 【FEAT-10】监听监控日志，返回取消订阅函数 */
  onWatchLog: (callback: (entry: WatchLogEntry) => void) => () => void
  /** 【FEAT-12】把逐页栅格化图片合成为扁平化 PDF（文字与印章合并为单层图像） */
  flattenPdf: (pages: FlattenPage[], options?: FlattenOptions) => Promise<Uint8Array>
  /** 【FEAT-14】选择本地 P12/PFX 证书文件，返回路径 */
  selectCert: () => Promise<string | null>
  /** 【FEAT-14】验证证书密码并读取证书主体信息 */
  verifyCert: (certPath: string, password: string) => Promise<CertInfo>
  /** 【FEAT-14】对已盖章 PDF 附加数字签名，返回签名后字节流 */
  signPdf: (params: SignPdfParams) => Promise<Uint8Array>
  /** 【FEAT-16】打开应用日志文件目录 */
  openLogs: () => Promise<string>
  /** 【FEAT-16】获取应用日志文件目录路径 */
  getLogDir: () => Promise<string>
}

/** 【FEAT-07】印章库+模板备份包结构 */
export interface StampBundle {
  version: number
  exportedAt: number
  stamps: StampConfig[]
  templates: StampTemplate[]
}

/** 【FEAT-08】批量输出选项 */
export interface BatchOutputOptions {
  /** 输出目录；为空时输出到各源文件所在目录 */
  outputDir?: string
  /** 文件名模板，支持 {name} {date} {time} {index} */
  namePattern: string
  /** 同名冲突策略 */
  conflictStrategy: 'rename' | 'overwrite' | 'skip'
}

/** 【FEAT-10】热文件夹配置 */
export interface WatchConfig {
  /** 监控目录 */
  watchDir: string
  /** 输出目录 */
  outputDir: string
  /** 绑定的模板 ID */
  templateId: string
  /** 处理后是否把原文件移入 processed/ 子目录 */
  moveToProcessed?: boolean
}

/** 【FEAT-10】监控状态 */
export interface WatchStatus {
  running: boolean
  config: WatchConfig | null
}

/** 【FEAT-10】监控日志条目 */
export interface WatchLogEntry {
  time: number
  fileName: string
  status: 'success' | 'failed'
  message: string
}

/** 【FEAT-12】扁平化单页：栅格化后的图片数据 + 原始页面物理尺寸（pt） */
export interface FlattenPage {
  /** 栅格化图片 Base64（JPEG/PNG，不含 data: 前缀） */
  imageBase64: string
  /** 图片 MIME 类型 */
  mimeType: 'image/jpeg' | 'image/png'
  /** 原始页面宽度（pt） */
  widthPt: number
  /** 原始页面高度（pt） */
  heightPt: number
}

/** 【FEAT-12】扁平化选项 */
export interface FlattenOptions {
  /** 目标 DPI：150 标准 / 200 高清 / 300 打印级 */
  dpi?: 150 | 200 | 300
}

/** 【FEAT-13】斜向平铺文字水印配置（中文先 Canvas 转 PNG 再嵌入） */
export interface WatermarkConfig {
  /** 是否启用 */
  enabled: boolean
  /** 水印文字 */
  text: string
  /** 字号（Canvas 逻辑像素） */
  fontSize: number
  /** 颜色（CSS 颜色值） */
  color: string
  /** 透明度（0-1，默认 0.15） */
  opacity: number
  /** 旋转角度（度，默认 -30） */
  angle: number
  /** 水平间距（px） */
  gapX: number
  /** 垂直间距（px） */
  gapY: number
  /** 单块水印渲染后的透明 PNG Base64（渲染进程生成，主进程直接平铺） */
  tileImageBase64?: string
}

/** 【FEAT-14】证书主体信息 */
export interface CertInfo {
  /** 颁发给（CN） */
  subjectCN: string
  /** 颁发机构（O） */
  issuerCN: string
  /** 有效期起（ISO 字符串） */
  validFrom: string
  /** 有效期止（ISO 字符串） */
  validTo: string
}

/** 【FEAT-14】PDF 数字签名参数 */
export interface SignPdfParams {
  /** 已盖章 PDF 的字节流 */
  pdfBytes: Uint8Array
  /** P12/PFX 证书文件路径 */
  certPath: string
  /** 证书密码（仅内存，不落盘） */
  password: string
}

/** 写入印章的参数 */
export interface StampPdfParams {
  /** PDF 文件路径 */
  filePath: string
  /** 普通印章列表 */
  stamps: StampItem[]
  /** 骑缝章列表【BUG-01】 */
  crossPageStamps?: CrossPageStampInput[]
  /** 【FEAT-13】平铺文字水印（可选，兼容旧调用） */
  watermark?: WatermarkConfig
}

/** 批量处理任务参数 */
export interface BatchTaskParams {
  /** 任务 ID【BUG-10 补全】 */
  taskId: string
  /** PDF 文件路径 */
  pdfPath: string
  /** 印章列表 */
  stamps: StampItem[]
  /** 骑缝章列表【BUG-01】 */
  crossPageStamps?: CrossPageStampInput[]
  /** 【FEAT-13】平铺文字水印（可选） */
  watermark?: WatermarkConfig
  /** 输出路径 */
  outputPath: string
  /** 【FEAT-08】输出策略（批量级统一，可选） */
  outputOptions?: BatchOutputOptions
}

/** 批量处理结果 */
export interface BatchResult {
  /** 任务 ID */
  taskId: string
  /** 是否成功 */
  success: boolean
  /** 输出路径 */
  outputPath?: string
  /** 错误信息 */
  error?: string
  /** 【FEAT-09】处理耗时（ms） */
  durationMs?: number
  /** 【FEAT-09】源 PDF 页数 */
  pageCount?: number
  /** 【FEAT-08】因冲突策略被跳过 */
  skipped?: boolean
  /** 【FEAT-09】任务被用户取消 */
  cancelled?: boolean
}

/** 批量处理进度 */
export interface BatchProgress {
  /** 任务 ID */
  taskId: string
  /** 进度百分比 (0-100) */
  progress: number
  /** 状态 */
  status: BatchTaskStatus
  /** 输出路径 */
  outputPath?: string
  /** 错误信息 */
  error?: string
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
}
