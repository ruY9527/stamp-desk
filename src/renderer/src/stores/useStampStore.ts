/**
 * Zustand 全局状态管理
 * 管理PDF文件、印章、页面状态等所有应用状态
 */

import { create } from 'zustand'
import type {
  PdfFileInfo,
  StampConfig,
  PageStamp,
  StampTemplate,
  BatchTask,
  CrossPageStampConfig,
} from '@shared/index'
import { generateId } from '../utils/file'

/** 应用状态接口 */
interface StampState {
  // === PDF 相关 ===
  /** 当前PDF文件信息 */
  pdfFile: PdfFileInfo | null
  /** PDF文件的ArrayBuffer */
  pdfBuffer: ArrayBuffer | null
  /** 当前页码 (从0开始) */
  currentPage: number
  /** 缩放比例 */
  zoom: number

  // === 印章相关 ===
  /** 已加载的印章配置列表 */
  stampConfigs: StampConfig[]
  /** 当前选中的印章ID */
  selectedStampId: string | null
  /** 各页面上的印章记录 */
  pageStamps: Record<number, PageStamp[]>
  /** 骑缝章配置 */
  crossPageStamps: CrossPageStampConfig[]

  // === 批量处理 ===
  /** 批量处理任务列表 */
  batchTasks: BatchTask[]

  // === 模板 ===
  /** 已保存的模板列表 */
  templates: StampTemplate[]
  /** 默认模板ID */
  defaultTemplateId: string | null

  // === 操作 ===
  setPdfFile: (file: PdfFileInfo | null) => void
  setPdfBuffer: (buffer: ArrayBuffer | null) => void
  setCurrentPage: (page: number) => void
  setZoom: (zoom: number) => void
  addStampConfig: (config: StampConfig) => void
  setStampConfigs: (configs: StampConfig[]) => void
  removeStampConfig: (id: string) => void
  selectStamp: (id: string | null) => void
  /** 放置印章：内部保证生成唯一 id（BUG-11 数组下标作 key 会串位） */
  placeStamp: (pageIndex: number, stamp: Omit<PageStamp, 'id'> & { id?: string }) => void
  /** 按印章唯一 id 移除（BUG-11） */
  removePageStamp: (pageIndex: number, stampId: string) => void
  /** 按印章唯一 id 更新位置（BUG-11） */
  updateStampPosition: (pageIndex: number, stampId: string, position: PageStamp['position']) => void
  addCrossPageStamp: (config: CrossPageStampConfig) => void
  /** 按骑缝章唯一 id 移除（BUG-01） */
  removeCrossPageStamp: (id: string) => void
  /** 按骑缝章唯一 id 更新参数（BUG-01 参数编辑闭环） */
  updateCrossPageStamp: (id: string, updates: Partial<CrossPageStampConfig>) => void
  addBatchTask: (task: BatchTask) => void
  updateBatchTask: (id: string, updates: Partial<BatchTask>) => void
  clearBatchTasks: () => void
  setTemplates: (templates: StampTemplate[]) => void
  setDefaultTemplateId: (id: string | null) => void
  deleteTemplate: (templateId: string) => void
  loadFromTemplate: (template: StampTemplate) => void
  saveAsTemplate: (name: string) => StampTemplate
  /** 重置工作区：仅清空 PDF 与盖章布局，保留印章库与模板（BUG-04） */
  resetWorkspace: () => void
  /** 完全重置（语义化保留，实际 UI 不再直接调用） */
  reset: () => void
}

/** 工作区状态：切换/重置 PDF 时清空，印章库与模板不在其中 */
const workspaceState = {
  pdfFile: null,
  pdfBuffer: null,
  currentPage: 0,
  pageStamps: {} as Record<number, PageStamp[]>,
  crossPageStamps: [] as CrossPageStampConfig[],
  batchTasks: [] as BatchTask[],
}

/** 初始状态 */
const initialState = {
  ...workspaceState,
  zoom: 1,
  stampConfigs: [] as StampConfig[],
  selectedStampId: null,
  templates: [] as StampTemplate[],
  defaultTemplateId: null,
}

export const useStampStore = create<StampState>((set, get) => ({
  ...initialState,

  // BUG-11：切换 PDF 时清空旧文档的印章布局，避免残留在同一坐标
  setPdfFile: (file) =>
    set({
      pdfFile: file,
      currentPage: 0,
      pageStamps: {},
      crossPageStamps: [],
    }),

  setPdfBuffer: (buffer) => set({ pdfBuffer: buffer }),

  setCurrentPage: (page) => {
    const { pdfFile } = get()
    if (pdfFile && page >= 0 && page < pdfFile.pageCount) {
      set({ currentPage: page })
    }
  },

  setZoom: (zoom) => set({ zoom: Math.max(0.25, Math.min(3, zoom)) }),

  addStampConfig: (config) =>
    set((state) => ({ stampConfigs: [...state.stampConfigs, config] })),

  setStampConfigs: (configs) => set({ stampConfigs: configs }),

  removeStampConfig: (id) =>
    set((state) => ({
      stampConfigs: state.stampConfigs.filter((c) => c.id !== id),
      selectedStampId: state.selectedStampId === id ? null : state.selectedStampId,
    })),

  selectStamp: (id) => set({ selectedStampId: id }),

  placeStamp: (pageIndex, stamp) =>
    set((state) => ({
      pageStamps: {
        ...state.pageStamps,
        // BUG-11：每个印章分配稳定唯一 id，供 React key 与后续拖动定位使用
        [pageIndex]: [...(state.pageStamps[pageIndex] || []), { ...stamp, id: stamp.id || generateId() }],
      },
    })),

  removePageStamp: (pageIndex, stampId) =>
    set((state) => ({
      pageStamps: {
        ...state.pageStamps,
        [pageIndex]: (state.pageStamps[pageIndex] || []).filter((s) => s.id !== stampId),
      },
    })),

  updateStampPosition: (pageIndex, stampId, position) =>
    set((state) => ({
      pageStamps: {
        ...state.pageStamps,
        [pageIndex]: (state.pageStamps[pageIndex] || []).map((s) =>
          s.id === stampId ? { ...s, position } : s
        ),
      },
    })),

  addCrossPageStamp: (config) =>
    set((state) => ({
      crossPageStamps: [...state.crossPageStamps, { ...config, id: config.id || generateId() }],
    })),

  removeCrossPageStamp: (id) =>
    set((state) => ({
      crossPageStamps: state.crossPageStamps.filter((c) => c.id !== id),
    })),

  updateCrossPageStamp: (id, updates) =>
    set((state) => ({
      crossPageStamps: state.crossPageStamps.map((c) => (c.id === id ? { ...c, ...updates } : c)),
    })),

  addBatchTask: (task) =>
    set((state) => ({ batchTasks: [...state.batchTasks, task] })),

  updateBatchTask: (id, updates) =>
    set((state) => ({
      batchTasks: state.batchTasks.map((t) => (t.id === id ? { ...t, ...updates } : t)),
    })),

  clearBatchTasks: () => set({ batchTasks: [] }),

  setTemplates: (templates) => set({ templates }),

  setDefaultTemplateId: (id) => set({ defaultTemplateId: id }),

  deleteTemplate: (templateId) =>
    set((state) => ({
      templates: state.templates.filter((t) => t.id !== templateId),
      defaultTemplateId:
        state.defaultTemplateId === templateId ? null : state.defaultTemplateId,
    })),

  // BUG-01：模板加载同时恢复普通章与骑缝章配置
  loadFromTemplate: (template) => {
    const stampsByPage: Record<number, PageStamp[]> = {}
    for (const stamp of template.stamps) {
      const page = stamp.position.pageIndex
      if (!stampsByPage[page]) stampsByPage[page] = []
      stampsByPage[page].push(stamp)
    }
    set({
      pageStamps: stampsByPage,
      crossPageStamps: (template.crossPageStamps || []).map((c) => ({
        ...c,
        id: c.id || generateId(),
      })),
    })
  },

  // BUG-01：保存模板时把骑缝章配置一并持久化
  saveAsTemplate: (name) => {
    const { pageStamps, crossPageStamps } = get()
    const allStamps: PageStamp[] = Object.values(pageStamps).flat()
    const template: StampTemplate = {
      id: `tpl_${generateId()}`,
      name,
      stamps: allStamps,
      crossPageStamps,
      createdAt: Date.now(),
    }
    return template
  },

  // BUG-04：只重置工作区，印章库 stampConfigs 与 templates 保持不动
  resetWorkspace: () => set(workspaceState),

  reset: () => set(initialState),
}))
