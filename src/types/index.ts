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
 */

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
}

/** 骑缝章跨进程输入（直接使用图片内容，避免渲染进程查表）【BUG-01】 */
export interface CrossPageStampInput {
  imageBase64: string
  side: 'left' | 'right'
  heightPercent: number
  topPercent: number
}

/** 单枚印章的跨进程输入 */
export interface StampItem {
  imageBase64: string
  position: StampPosition
}

/** 批量处理任务状态 */
export type BatchTaskStatus = 'pending' | 'processing' | 'completed' | 'failed'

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
  /** 批量处理 PDF */
  batchProcess: (tasks: BatchTaskParams[]) => Promise<BatchResult[]>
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
}

/** 写入印章的参数 */
export interface StampPdfParams {
  /** PDF 文件路径 */
  filePath: string
  /** 普通印章列表 */
  stamps: StampItem[]
  /** 骑缝章列表【BUG-01】 */
  crossPageStamps?: CrossPageStampInput[]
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
  /** 输出路径 */
  outputPath: string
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
