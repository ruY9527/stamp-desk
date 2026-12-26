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
import type { DynamicStampSpec } from '../core/dynamicStamp'
import type { PdfPageOp } from '../core/pageOrder'
import type { AuditRecord, AuditSource, AuditQueryFilter } from '../core/auditExport'
import type { WatchConflictStrategy } from '../core/watchRules'

// 重导出智能定位规则类型，方便各进程从 types 统一引用
export type { PageRule, KeywordAnchorRule, KeywordMatchMode } from '../core/pageRules'
// 【FEAT-18/20/22/23/26/27】重导出核心层契约，保证主进程 / 渲染进程 / 单测使用同一份定义
export type {
  DynamicStampSpec,
  DynamicDateSpec,
  DynamicSerialSpec,
  DynamicTextSpec,
  DynamicQrSpec,
  DynamicPageNumberSpec,
} from '../core/dynamicStamp'
export type { AlignMode, DistributeAxis } from '../core/alignMath'
export type { DynamicRenderContext } from '../core/qrTemplate'
export type { BatchRoutingRule, RoutingMatchType } from '../core/batchRouter'
export type {
  PdfSignatureEntry,
  PdfVerifyReport,
  VerifyOverallStatus,
  TrustedCertEntry,
} from '../core/verifyStatus'
export type { SharedTemplatePackage, SharedStampStub } from '../core/templateShare'
export type { MetadataStripOptions } from '../core/pdfMetadata'
export type { StampGroup, StampGroupItem } from '../core/stampGroup'
export type { AuditChainVerifyResult, AuditSummaryStats } from '../core/auditChain'

/** 【FEAT-60】画布敏感信息涂黑脱敏框（归一化坐标 0-1） */
export interface RedactionBox {
  id: string
  pageIndex: number
  x: number
  y: number
  width: number
  height: number
  /** 遮罩底色（默认纯黑 #000000，可选纯白 #ffffff） */
  color: '#000000' | '#ffffff'
  /** 可选标签提示（如「已脱敏」） */
  label?: string
}

/** 【FEAT-65】热文件夹 failed/ 隔离目录中的异常文件条目 */
export interface WatchFailedFile {
  fileName: string
  filePath: string
  errorText: string
  failedAt: number
  size: number
}
export type { PdfPageOp } from '../core/pageOrder'
export type { AuditRecord, AuditSource, AuditQueryFilter } from '../core/auditExport'
export type { WatchConflictStrategy } from '../core/watchRules'

/** 【FEAT-25】印章混合模式：normal=常规覆盖 | multiply=正片叠底（红章透黑字） */
export type StampBlendMode = 'normal' | 'multiply'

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
  /** 【FEAT-25】混合模式，默认 'normal'（向后兼容旧模板） */
  blendMode?: StampBlendMode
  /** 【FEAT-25】是否锁定（锁定后画布禁止拖拽/缩放/旋转/删除） */
  locked?: boolean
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
  /** 【FEAT-18】动态章元数据（日期章 / 编号章）；无此字段视为普通静态图片章 */
  dynamicSpec?: DynamicStampSpec
  /** 【FEAT-18】最近一次渲染时间戳（主进程无 Canvas 时使用该缓存图） */
  renderedAt?: number
  /** 【FEAT-35】印章使用权限 PIN 加盐哈希（不存明文） */
  pinHash?: string
  /** 【FEAT-35】印章使用权限 PIN 随机盐值 */
  pinSalt?: string
  /** 【FEAT-54】是否置顶收藏 */
  pinned?: boolean
  /** 【FEAT-54】自定义排序权重（越小越靠前） */
  sortOrder?: number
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
  /** 【FEAT-25】混合模式（默认 normal） */
  blendMode?: StampBlendMode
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
  /** 【FEAT-25】混合模式（默认 normal） */
  blendMode?: StampBlendMode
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
  /** 【FEAT-17】批量任务写盘（渲染进程主导扁平化流水线时按输出策略落盘） */
  WRITE_BATCH_OUTPUT = 'write-batch-output',
  /** 【FEAT-20】对当前 PDF 执行删页 / 旋转 / 调序，返回新字节流 */
  MANIPULATE_PDF_PAGES = 'manipulate-pdf-pages',
  /** 【FEAT-20】按序合并多个 PDF 文件 */
  MERGE_PDF_FILES = 'merge-pdf-files',
  /** 【FEAT-21】选择图片文件（多选） */
  SELECT_IMAGES = 'select-images',
  /** 【FEAT-21】把图片数组转为单份 PDF */
  IMAGES_TO_PDF = 'images-to-pdf',
  /** 【FEAT-22】列出全部热文件夹规则 */
  LIST_WATCH_RULES = 'list-watch-rules',
  /** 【FEAT-22】新增 / 更新单条热文件夹规则 */
  SAVE_WATCH_RULE = 'save-watch-rule',
  /** 【FEAT-22】删除热文件夹规则 */
  DELETE_WATCH_RULE = 'delete-watch-rule',
  /** 【FEAT-22】单条规则启停 */
  TOGGLE_WATCH_RULE = 'toggle-watch-rule',
  /** 【FEAT-22】读取托盘常驻设置 */
  GET_TRAY_SETTING = 'get-tray-setting',
  /** 【FEAT-22】保存托盘常驻设置 */
  SET_TRAY_SETTING = 'set-tray-setting',
  /** 【FEAT-23】追加一条签章台账记录 */
  APPEND_AUDIT_RECORD = 'append-audit-record',
  /** 【FEAT-23】按条件查询台账记录 */
  QUERY_AUDIT_RECORDS = 'query-audit-records',
  /** 【FEAT-23】导出台账 CSV */
  EXPORT_AUDIT_CSV = 'export-audit-csv',
  /** 【FEAT-23】清空台账记录 */
  CLEAR_AUDIT_RECORDS = 'clear-audit-records',
  /** 【FEAT-27】计算文件或字节流 SHA-256（供二维码章 {sha256_16} 溯源使用） */
  HASH_PDF_BYTES = 'hash-pdf-bytes',
  /** 【FEAT-28】读取 / 保存批量文件名自动路由规则 */
  LIST_ROUTING_RULES = 'list-routing-rules',
  SAVE_ROUTING_RULES = 'save-routing-rules',
  /** 【FEAT-30】提取指定页为新 PDF / 按拆分计划批量拆分到目录 */
  EXTRACT_PDF_PAGES = 'extract-pdf-pages',
  SPLIT_PDF_TO_DIR = 'split-pdf-to-dir',
  /** 【FEAT-31】内置自签名 P12 证书生成 */
  GENERATE_SELF_SIGNED_CERT = 'generate-self-signed-cert',
  /** 【FEAT-32】核验 PDF 数字签名与本地台账 */
  VERIFY_PDF_SIGNATURE = 'verify-pdf-signature',
  /** 【FEAT-33】最近打开文档 */
  LIST_RECENT_FILES = 'list-recent-files',
  ADD_RECENT_FILE = 'add-recent-file',
  CLEAR_RECENT_FILES = 'clear-recent-files',
  /** 【FEAT-33】工作区草稿自动恢复 */
  LOAD_DRAFT = 'load-draft',
  SAVE_DRAFT = 'save-draft',
  CLEAR_DRAFT = 'clear-draft',
  /** 【FEAT-33】检查更新 / 打开外部链接 / 外部文件关联打开推送 */
  CHECK_UPDATE = 'check-update',
  OPEN_EXTERNAL_URL = 'open-external-url',
  OPEN_EXTERNAL_PDF = 'open-external-pdf',
  /** 【FEAT-50】单模板分享包（.sdtemplate.json）导出 / 导入 */
  EXPORT_TEMPLATE_SHARE = 'export-template-share',
  IMPORT_TEMPLATE_SHARE = 'import-template-share',
  /** 【FEAT-55】本机受信任证书白名单与核验报告导出 */
  LIST_TRUSTED_CERTS = 'list-trusted-certs',
  ADD_TRUSTED_CERT = 'add-trusted-cert',
  REMOVE_TRUSTED_CERT = 'remove-trusted-cert',
  EXPORT_VERIFY_REPORT = 'export-verify-report',
  /** 【FEAT-56】Electron safeStorage 安全凭据托管（热文件夹 P12 密码加密） */
  IS_SAFE_STORAGE_AVAILABLE = 'is-safe-storage-available',
  ENCRYPT_SECRET = 'encrypt-secret',
  /** 【FEAT-61】印章组合预设持久化 */
  LIST_STAMP_GROUPS = 'list-stamp-groups',
  SAVE_STAMP_GROUPS = 'save-stamp-groups',
  /** 【FEAT-65】热文件夹 failed/ 隔离队列查看与一键重投 */
  LIST_WATCH_FAILED = 'list-watch-failed',
  REQUEUE_WATCH_FAILED = 'requeue-watch-failed',
  CLEAR_WATCH_FAILED = 'clear-watch-failed',
  /** 【FEAT-70/72/75】CSV 选择、文本读取、加密备份探测、系统默认打开文件 */
  SELECT_CSV = 'select-csv',
  READ_TEXT_FILE = 'read-text-file',
  IS_BUNDLE_ENCRYPTED = 'is-bundle-encrypted',
  OPEN_FILE_PATH = 'open-file-path',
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
  /** 批量处理 PDF（FEAT-08/09：可带输出策略与并发度；FEAT-17：可带安全导出选项） */
  batchProcess: (
    tasks: BatchTaskParams[],
    options?: {
      outputOptions?: BatchOutputOptions
      concurrency?: number
      /** 【FEAT-17】扁平化 / 数字签名（扁平化需由渲染进程主导，此项仅签名生效） */
      security?: BatchSecurityOptions
    }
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
  /** 【FEAT-07/72】导出全部印章库+模板为 JSON 或加密备份文件（传 password 时生成 AES-256-GCM .sdbundle.enc） */
  exportBundle: (password?: string) => Promise<string | null>
  /** 【FEAT-07】选择备份文件，返回文件路径 */
  selectBundle: () => Promise<string | null>
  /** 【FEAT-07/72】从备份文件合并导入（加密备份需传 password） */
  importBundle: (filePath: string, password?: string) => Promise<{ stamps: number; templates: number }>
  /** 【FEAT-72】探测备份文件是否为加密信封格式 */
  isBundleEncrypted: (filePath: string) => Promise<boolean>
  /** 【FEAT-70】选择 CSV 变量表文件 */
  selectCsv: () => Promise<string | null>
  /** 【FEAT-70】读取 UTF-8 文本文件（供 CSV 合并导入使用） */
  readTextFile: (filePath: string) => Promise<string>
  /** 【FEAT-75】用系统默认应用打开指定本地文件 */
  openFilePath: (filePath: string) => Promise<void>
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
  /** 【FEAT-10/22】查询监控状态（多规则汇总） */
  getWatchStatus: () => Promise<WatchStatusSummary>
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
  /** 【FEAT-17】渲染进程主导流水线时把最终字节按输出策略写盘（含冲突处理） */
  writeBatchOutput: (params: WriteBatchOutputParams) => Promise<WriteBatchOutputResult>
  /** 【FEAT-20】对已有 PDF 字节执行删页 / 旋转 / 调序，返回新字节流 */
  manipulatePdfPages: (pdfBytes: Uint8Array, ops: PdfPageOp[]) => Promise<Uint8Array>
  /** 【FEAT-20】按序合并多个 PDF 文件（可附带内存中的当前文档字节置于最前） */
  mergePdfFiles: (filePaths: string[], baseBytes?: Uint8Array) => Promise<PdfBytesResult>
  /** 【FEAT-21】选择图片文件（多选） */
  selectImages: () => Promise<string[] | null>
  /** 【FEAT-21】把图片数组转为单份 PDF */
  imagesToPdf: (filePaths: string[], mode?: ImageToPdfMode) => Promise<PdfBytesResult>
  /** 【FEAT-22】列出全部热文件夹规则 */
  listWatchRules: () => Promise<WatchRule[]>
  /** 【FEAT-22】新增 / 更新单条规则，返回最新规则列表 */
  saveWatchRule: (rule: WatchRule) => Promise<WatchRule[]>
  /** 【FEAT-22】删除规则，返回最新规则列表 */
  deleteWatchRule: (ruleId: string) => Promise<WatchRule[]>
  /** 【FEAT-22】单条规则启停，返回最新规则列表 */
  toggleWatchRule: (ruleId: string, enabled: boolean) => Promise<WatchRule[]>
  /** 【FEAT-22】读取托盘常驻偏好 */
  getTraySetting: () => Promise<AppPrefs>
  /** 【FEAT-22】保存托盘常驻偏好 */
  setTraySetting: (prefs: Partial<AppPrefs>) => Promise<AppPrefs>
  /** 【FEAT-23】追加一条台账记录 */
  appendAuditRecord: (record: AuditRecordInput) => Promise<boolean>
  /** 【FEAT-23】按条件查询台账（默认返回最新 2000 条） */
  queryAuditRecords: (filter?: AuditQueryFilter) => Promise<AuditRecord[]>
  /** 【FEAT-23】导出选中台账为 CSV（UTF-8 BOM），返回保存路径 */
  exportAuditCsv: (records: AuditRecord[], defaultName: string) => Promise<string | null>
  /** 【FEAT-23】清空台账记录 */
  clearAuditRecords: () => Promise<boolean>
  /** 【FEAT-27】计算文件或内存字节的 SHA-256 摘要 */
  hashPdfBytes: (input: { filePath?: string; bytes?: Uint8Array }) => Promise<string>
  /** 【FEAT-28】读取批量文件名自动路由规则 */
  listRoutingRules: () => Promise<import('../core/batchRouter').BatchRoutingRule[]>
  /** 【FEAT-28】保存批量文件名自动路由规则 */
  saveRoutingRules: (rules: import('../core/batchRouter').BatchRoutingRule[]) => Promise<boolean>
  /** 【FEAT-30】提取指定页（0-based）为新 PDF 字节流 */
  extractPdfPages: (pdfBytes: Uint8Array, pageIndices: number[]) => Promise<PdfBytesResult>
  /** 【FEAT-30】按页码分组拆分当前 PDF 到目标目录，返回输出路径列表 */
  splitPdfToDir: (
    pdfBytes: Uint8Array,
    chunks: number[][],
    outputDir: string,
    baseName: string
  ) => Promise<string[]>
  /** 【FEAT-31】生成自签名 P12 证书并弹出保存对话框，返回保存路径 */
  generateSelfSignedCert: (params: GenerateCertParams) => Promise<string | null>
  /** 【FEAT-32】一键核验 PDF 数字签名与本地签章台账 */
  verifyPdfSignature: (filePath: string) => Promise<import('../core/verifyStatus').PdfVerifyReport>
  /** 【FEAT-33】最近打开文档 */
  listRecentFiles: () => Promise<RecentFileItem[]>
  addRecentFile: (item: Omit<RecentFileItem, 'openedAt'>) => Promise<RecentFileItem[]>
  clearRecentFiles: () => Promise<boolean>
  /** 【FEAT-33】工作区草稿自动恢复 */
  loadDraft: () => Promise<WorkspaceDraft | null>
  saveDraft: (draft: WorkspaceDraft) => Promise<boolean>
  clearDraft: () => Promise<boolean>
  /** 【FEAT-33】检查更新与外部链接 */
  checkUpdate: () => Promise<UpdateCheckResult>
  openExternalUrl: (url: string) => Promise<void>
  /** 【FEAT-33】监听系统文件关联/命令行打开的 PDF 路径 */
  onOpenExternalPdf: (callback: (filePath: string) => void) => () => void
  /** 【FEAT-50】导出单模板分享包（.sdtemplate.json，支持完整/脱敏） */
  exportTemplateShare: (
    pkg: import('../core/templateShare').SharedTemplatePackage,
    defaultName: string
  ) => Promise<string | null>
  /** 【FEAT-50】选择并解析单模板分享包（可选传指定文件路径用于拖拽导入） */
  importTemplateShare: (filePath?: string) => Promise<{
    filePath: string
    pkg: import('../core/templateShare').SharedTemplatePackage
  } | null>
  /** 【FEAT-55】本机受信任证书白名单 */
  listTrustedCerts: () => Promise<import('../core/verifyStatus').TrustedCertEntry[]>
  addTrustedCert: (entry: Omit<import('../core/verifyStatus').TrustedCertEntry, 'addedAt'>) => Promise<import('../core/verifyStatus').TrustedCertEntry[]>
  removeTrustedCert: (fingerprintSha256: string) => Promise<import('../core/verifyStatus').TrustedCertEntry[]>
  /** 【FEAT-55】导出 HTML 核验报告 */
  exportVerifyReport: (html: string, defaultName: string) => Promise<string | null>
  /** 【FEAT-56】检测系统钥匙串/DPAPI 安全存储是否可用 */
  isSafeStorageAvailable: () => Promise<boolean>
  /** 【FEAT-56】用 Electron safeStorage 加密敏感字符串并返回 base64 密文 */
  encryptSecret: (plainText: string) => Promise<string>
  /** 【FEAT-61】读取 / 保存印章组合预设 */
  listStampGroups: () => Promise<import('../core/stampGroup').StampGroup[]>
  saveStampGroups: (groups: import('../core/stampGroup').StampGroup[]) => Promise<boolean>
  /** 【FEAT-65】热文件夹 failed/ 隔离队列查看、重投、清空 */
  listWatchFailed: (ruleId: string) => Promise<WatchFailedFile[]>
  requeueWatchFailed: (ruleId: string, fileName: string) => Promise<boolean>
  clearWatchFailed: (ruleId: string) => Promise<number>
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

/**
 * 【FEAT-17】批量增强导出选项（扁平化 + P12 数字签名）
 * 【FEAT-24】向后兼容方案说明：仅内存使用、不落盘
 */
export interface BatchSecurityOptions {
  /** 是否启用防篡改扁平化 */
  flatten?: boolean
  /** 扁平化 DPI（默认 200） */
  flattenDpi?: 150 | 200 | 300
  /** 是否启用 P12 数字签名（仅在证书已验证通过后生效） */
  signEnabled?: boolean
  /** P12/PFX 证书路径 */
  certPath?: string
  /** 证书密码（仅内存会话使用，禁止落盘） */
  certPassword?: string
  /** 【FEAT-55】自定义签名原因 */
  signReason?: string
  /** 【FEAT-55】自定义签名地点 */
  signLocation?: string
  /** 【FEAT-59】清理 PDF 敏感元数据 */
  stripMetadata?: boolean
}

/** 【FEAT-17】批量写盘参数（渲染进程主导扁平化流水线时使用） */
export interface WriteBatchOutputParams {
  /** 最终 PDF 字节流 */
  bytes: Uint8Array
  /** 源 PDF 路径（用于文件名模板 {name} 与目录兜底） */
  sourcePath: string
  /** 输出策略 */
  outputOptions?: BatchOutputOptions
  /** 任务序号（用于 {index}） */
  index?: number
}

/** 【FEAT-17】批量写盘结果 */
export interface WriteBatchOutputResult {
  /** 最终落盘路径；skip 冲突策略下为 null */
  outputPath: string | null
  /** 是否因冲突策略被跳过 */
  skipped: boolean
}

/** 【FEAT-20/21】PDF 字节流结果 */
export interface PdfBytesResult {
  bytes: Uint8Array
  pageCount: number
}

/** 【FEAT-21】图片转 PDF 排版模式 */
export type ImageToPdfMode = 'a4-fit' | 'image-size'

/** 【FEAT-23】台账写入输入（id 可由主进程补全） */
export type AuditRecordInput = Omit<AuditRecord, 'id'> & { id?: string }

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

/**
 * 【FEAT-22】单条热文件夹规则（向后兼容旧版单 WatchConfig）
 * 旧配置 watch-config.json 启动时自动迁移为 1 条默认规则。
 */
export interface WatchRule extends WatchConfig {
  /** 规则唯一 ID */
  id: string
  /** 规则名称，如 "合同章自动投递" */
  name: string
  /** 是否启用 */
  enabled: boolean
  /** 可选：文件名输出模板（默认 "{name}_盖章"） */
  namePattern?: string
  /** 可选：冲突策略（默认 "rename"） */
  conflictStrategy?: WatchConflictStrategy
  /** 【FEAT-29】文件名包含过滤（通配符，逗号分隔） */
  includePattern?: string
  /** 【FEAT-29】文件名排除过滤（通配符，逗号分隔） */
  excludePattern?: string
  /** 【FEAT-29】是否监控子目录 */
  recursive?: boolean
  /** 【FEAT-29】是否启用防篡改扁平化 */
  flatten?: boolean
  /** 【FEAT-29】扁平化 DPI（默认 200） */
  flattenDpi?: 150 | 200 | 300
  /** 【FEAT-29】失败时移入 failed/ 隔离目录（默认 true） */
  moveFailedToDir?: boolean
  /** 【FEAT-29】桌面系统通知（默认 true） */
  notify?: boolean
  /** 【FEAT-56】热文件夹自动 P12 数字签名 */
  signEnabled?: boolean
  /** 【FEAT-56】热文件夹 P12 证书路径 */
  certPath?: string
  /** 【FEAT-56】经 Electron safeStorage 加密的证书口令（base64，绝不存明文） */
  encryptedCertPassword?: string
  /** 【FEAT-56】自定义签名原因 */
  signReason?: string
  /** 【FEAT-56】自定义签名地点 */
  signLocation?: string
  /** 【FEAT-59】导出时清理 PDF 敏感元数据 */
  stripMetadata?: boolean
}

/** 【FEAT-22/33】应用偏好（托盘常驻 + 开机自启） */
export interface AppPrefs {
  /** 关闭窗口时最小化到系统托盘 */
  minimizeToTray: boolean
  /** 是否已询问过托盘常驻（避免反复弹窗） */
  trayPrompted?: boolean
  /** 【FEAT-33】开机自动启动（静默缩到托盘） */
  openAtLogin?: boolean
  /** 【FEAT-40】客户端界面语言 */
  locale?: 'zh-CN' | 'en-US'
  /** 【FEAT-75】单文件导出完成后的默认动作：none | reveal(定位) | open(打开) */
  afterExportAction?: 'none' | 'reveal' | 'open'
}

/** 【FEAT-33】最近打开的 PDF 文档 */
export interface RecentFileItem {
  filePath: string
  fileName: string
  pageCount: number
  fileSize: number
  openedAt: number
}

/** 【FEAT-33/43】工作区未导出草稿快照（支持多标签页会话） */
export interface WorkspaceDraftTab {
  pdfFilePath: string
  pdfFileName: string
  pageStamps: Record<number, PageStamp[]>
  crossPageStamps: CrossPageStampConfig[]
  watermark: WatermarkConfig
}

export interface WorkspaceDraft {
  pdfFilePath: string
  pdfFileName: string
  pageStamps: Record<number, PageStamp[]>
  crossPageStamps: CrossPageStampConfig[]
  watermark: WatermarkConfig
  /** 【FEAT-43】多标签页快照列表（可选，兼容旧版单文件草稿） */
  tabs?: WorkspaceDraftTab[]
  /** 【FEAT-43】保存时的活动标签文件路径 */
  activeFilePath?: string
  savedAt: number
}

/** 【FEAT-33】检查更新结果 */
export interface UpdateCheckResult {
  currentVersion: string
  latestVersion?: string
  hasUpdate: boolean
  releaseUrl?: string
  releaseNotes?: string
  publishedAt?: string
  error?: string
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
  /** 【FEAT-22】来源规则 ID */
  ruleId?: string
  /** 【FEAT-22】来源规则名称 */
  ruleName?: string
}

/** 【FEAT-22】监控状态（兼容旧版：config 为第一条启用规则） */
export interface WatchStatusSummary {
  running: boolean
  runningCount: number
  rules: WatchRule[]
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

/** 【FEAT-12/30】扁平化选项 */
export interface FlattenOptions {
  /** 目标 DPI：150 标准 / 200 高清 / 300 打印级 */
  dpi?: 150 | 200 | 300
  /** 【FEAT-30】JPEG 压缩质量（0.5 ~ 0.95，默认 0.85） */
  jpegQuality?: number
  /** 【FEAT-59】导出前清理敏感元数据 */
  stripMetadata?: boolean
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
  /** 【FEAT-52】水印类型：text(文字) | image(图片/Logo)，默认 text */
  mode?: 'text' | 'image'
  /** 【FEAT-52】水印布局：tile(满页平铺) | center(页面居中单张)，默认 tile */
  layout?: 'tile' | 'center'
  /** 【FEAT-52】图片水印原始 PNG/JPG Base64 */
  imageBase64?: string
  /** 【FEAT-52】图片水印宽度占页面宽度比例（0.08~0.9，默认 0.32） */
  imageScale?: number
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
  /** 【FEAT-55】自定义签名原因（默认 StampDesk 电子盖章） */
  reason?: string
  /** 【FEAT-55】自定义签名地点（默认 StampDesk） */
  location?: string
  /** 【FEAT-55】可选联系方式 */
  contactInfo?: string
}

/** 【FEAT-31】自签名 P12 证书生成参数 */
export interface GenerateCertParams {
  /** 姓名 / 企业名称 (CN) */
  commonName: string
  /** 组织名称 (O) */
  organization?: string
  /** 部门 (OU) */
  organizationalUnit?: string
  /** 国家代码（默认 CN） */
  country?: string
  /** 有效期年数（1~10，默认 3） */
  validYears: number
  /** 密钥长度（默认 2048） */
  keySize?: 2048 | 4096
  /** P12 保护密码（仅用于加密文件，不落盘） */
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
  /**
   * 【FEAT-20】优先使用的 PDF 字节流（页面已被删改/合并时传内存态数据）
   * 传了 pdfBytes 时主进程不再读取 filePath，避免写临时文件。
   */
  pdfBytes?: Uint8Array
  /** 【FEAT-59】导出前清理 PDF 敏感元数据 */
  stripMetadata?: boolean
  /** 【FEAT-60】画布敏感信息涂黑脱敏框 */
  redactions?: RedactionBox[]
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
  /** 【FEAT-17】是否已应用扁平化 */
  flattened?: boolean
  /** 【FEAT-17】是否已附加数字签名 */
  signed?: boolean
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
