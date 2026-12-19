/**
 * Zustand 全局状态管理
 * 管理 PDF 文件、印章、页面状态等所有应用状态
 *
 * 【FEAT-02/03/04】新增：
 * - currentPageSizePt：当前页原始点数尺寸（mm 换算来源）
 * - selectedPlacedStampId：画布上选中的印章（区别于印章库选中 selectedStampId）
 * - past/future：Undo/Redo 历史栈（上限 50 步，仅快照 pageStamps + crossPageStamps）
 * - 键盘微调、复制粘贴、居中、复制到所有页、透明度/旋转设置等操作
 */

import { create } from 'zustand'
import type {
  PdfFileInfo,
  StampConfig,
  PageStamp,
  StampTemplate,
  CrossPageStampConfig,
  BatchTask,
  WatermarkConfig,
} from '@shared/index'
import { generateId } from '../utils/file'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { renderDynamicStamp } from '../utils/dynamicStampDraw'
import { remapStampsAfterPageOps, remapPageRange } from '../../../core/pageOrder'
import type { PdfPageOp } from '../../../core/pageOrder'
import { alignStamps, distributeStamps } from '../../../core/alignMath'
import type { AlignMode, DistributeAxis } from '../../../core/alignMath'
import { findTabByPath, nextActiveTabId, cloneStampForPaste } from '../../../core/docTabs'

/** 【FEAT-37】单个文档标签页快照 */
export interface DocumentTab {
  id: string
  filePath?: string
  fileName: string
  pdfFile: PdfFileInfo | null
  pdfBuffer: ArrayBuffer | null
  pdfModified: boolean
  currentPage: number
  zoom: number
  currentPageSizePt: PageSizePt
  pageStamps: Record<number, PageStamp[]>
  crossPageStamps: CrossPageStampConfig[]
  watermark: WatermarkConfig
  past: HistorySnapshot[]
  future: HistorySnapshot[]
  editingTemplateId: string | null
  boundaryHint: string | null
  /** 【FEAT-36】仅内存会话保留的 PDF 打开密码 */
  pdfPassword: string | null
}

/** 【FEAT-38】跨文档布局剪贴板 */
export interface LayoutClipboard {
  scope: 'page' | 'all'
  sourcePage: number
  pageStamps: PageStamp[]
  crossPageStamps: CrossPageStampConfig[]
}

/** 历史栈上限（FEAT-04） */
const HISTORY_LIMIT = 50

/** 历史快照：仅保存盖章布局，不含印章库与模板 */
interface HistorySnapshot {
  pageStamps: Record<number, PageStamp[]>
  crossPageStamps: CrossPageStampConfig[]
}

/** 当前页原始点数尺寸（FEAT-02） */
export interface PageSizePt {
  widthPt: number
  heightPt: number
}

/** 应用状态接口 */
interface StampState {
  // === PDF 相关 ===
  pdfFile: PdfFileInfo | null
  pdfBuffer: ArrayBuffer | null
  currentPage: number
  zoom: number
  /** 【FEAT-02】当前页原始物理尺寸（pt），用于 mm ↔ 归一化换算 */
  currentPageSizePt: PageSizePt
  /** 【FEAT-11】预览容器可见尺寸（CSS px），供适应宽/高缩放计算 */
  previewViewport: { width: number; height: number }
  /** 【FEAT-13】平铺文字水印配置 */
  watermark: WatermarkConfig
  /** 【FEAT-20】文档是否已在内存中被删改/合并（导出时优先用 pdfBuffer） */
  pdfModified: boolean
  /** 【FEAT-36】当前打开文档的内存密码（切换/关闭自动清空） */
  pdfPassword: string | null

  // === 【FEAT-37】多标签页 ===
  tabs: DocumentTab[]
  activeTabId: string | null
  /** 【FEAT-38】跨文档布局剪贴板 */
  layoutClipboard: LayoutClipboard | null

  // === 【FEAT-35】PIN 解锁会话 ===
  unlockedStampIds: string[]

  // === 印章相关 ===
  stampConfigs: StampConfig[]
  /** 印章库列表选中 ID（非画布选中） */
  selectedStampId: string | null
  /** 【FEAT-04】画布上选中印章的唯一 ID（单选主锚点） */
  selectedPlacedStampId: string | null
  /** 【FEAT-25】画布上多选印章 ID 列表（单选时长度=1 且与 selectedPlacedStampId 同步） */
  selectedPlacedStampIds: string[]
  pageStamps: Record<number, PageStamp[]>
  crossPageStamps: CrossPageStampConfig[]
  /** 【FEAT-04】复制粘贴剪贴板 */
  clipboard: PageStamp | null

  // === 批量处理 ===
  batchTasks: BatchTask[]

  // === 模板 ===
  templates: StampTemplate[]
  defaultTemplateId: string | null
  /** 【FEAT-19】当前正在可视化编辑的模板 ID（null 表示普通新建/自由布局） */
  editingTemplateId: string | null

  // === Undo/Redo（FEAT-04）===
  past: HistorySnapshot[]
  future: HistorySnapshot[]

  // === 操作 ===
  setPdfFile: (file: PdfFileInfo | null) => void
  setPdfBuffer: (buffer: ArrayBuffer | null) => void
  setCurrentPage: (page: number) => void
  setZoom: (zoom: number) => void
  setCurrentPageSizePt: (size: PageSizePt) => void
  /** 【FEAT-11】更新预览容器尺寸 */
  setPreviewViewport: (size: { width: number; height: number }) => void
  /** 【FEAT-13】更新水印配置 */
  setWatermark: (config: WatermarkConfig) => void
  /**
   * 【FEAT-20】应用新的文档字节（删页/旋转/调序/合并后）：
   * 同步更新 pdfBuffer、pageCount，并按页面操作迁移已放置的印章。
   */
  applyDocumentBytes: (bytes: ArrayBuffer, newPageCount: number, ops?: PdfPageOp[]) => void
  addStampConfig: (config: StampConfig) => void
  setStampConfigs: (configs: StampConfig[]) => void
  /** 【FEAT-07】修改印章元数据（重命名/分类/抠图覆盖） */
  updateStampConfig: (id: string, patch: Partial<StampConfig>) => void
  removeStampConfig: (id: string) => void
  selectStamp: (id: string | null) => void
  selectPlacedStamp: (id: string | null) => void
  /** 【FEAT-25】Shift+点击增减多选 */
  toggleSelectPlacedStamp: (id: string) => void
  /** 【FEAT-25】框选或程序批量设置选中列表 */
  setSelectedPlacedStamps: (ids: string[]) => void
  /** 【FEAT-25】全选当前页未锁定印章 */
  selectAllOnCurrentPage: () => void
  /** 【FEAT-25】多选对齐 / 等距分布 */
  alignSelectedStamps: (mode: AlignMode) => void
  distributeSelectedStamps: (axis: DistributeAxis) => void
  /** 【FEAT-25】批量更新选中印章属性（如 blendMode / locked），跳过锁定限制以允许解锁 */
  updateSelectedStampsBatch: (patch: Partial<PageStamp['position']>) => void
  /** 【FEAT-25】批量删除选中的未锁定印章 */
  removeSelectedStamps: () => void
  placeStamp: (pageIndex: number, stamp: Omit<PageStamp, 'id'> & { id?: string }) => void
  removePageStamp: (pageIndex: number, stampId: string) => void
  updateStampPosition: (pageIndex: number, stampId: string, position: PageStamp['position']) => void
  addCrossPageStamp: (config: CrossPageStampConfig) => void
  removeCrossPageStamp: (id: string) => void
  updateCrossPageStamp: (id: string, updates: Partial<CrossPageStampConfig>) => void
  /** 【FEAT-04】修改选中印章属性（透明度/旋转/位置补丁），recordHistory=false 用于滑块拖动中避免刷爆历史 */
  updateSelectedStamp: (patch: Partial<PageStamp['position']>, recordHistory?: boolean) => void
  /** 【FEAT-04】显式压入一条撤销快照（供滑块/旋转手柄开始拖动前调用一次） */
  pushHistory: () => void
  /** 【FEAT-04】方向键微调（传入归一化 delta） */
  nudgeSelectedStamp: (dxNorm: number, dyNorm: number) => void
  /** 【FEAT-04】复制 / 粘贴选中印章 */
  copySelectedStamp: () => void
  pasteStamp: () => void
  /** 【FEAT-04】水平/垂直居中 */
  centerSelectedStamp: (axis: 'h' | 'v') => void
  /** 【FEAT-04】复制到所有页 / 奇数页 / 偶数页 */
  duplicateSelectedToPages: (mode: 'all' | 'odd' | 'even') => void
  /** 【FEAT-04】撤销 / 重做 */
  undo: () => void
  redo: () => void
  addBatchTask: (task: BatchTask) => void
  updateBatchTask: (id: string, updates: Partial<BatchTask>) => void
  /** 【FEAT-09】删除单条任务（处理中不可删由组件层约束） */
  removeBatchTask: (id: string) => void
  clearBatchTasks: () => void
  setTemplates: (templates: StampTemplate[]) => void
  setDefaultTemplateId: (id: string | null) => void
  deleteTemplate: (templateId: string) => void
  loadFromTemplate: (template: StampTemplate) => void
  saveAsTemplate: (name: string) => StampTemplate
  /** 【FEAT-19】载入已有模板进入可视化编辑（回显印章/骑缝章/水印规则） */
  beginTemplateEdit: (template: StampTemplate) => void
  /** 【FEAT-19】以原模板 ID 生成待保存对象（保留 isDefault 与 createdAt） */
  buildTemplateUpdate: () => StampTemplate | null
  /** 【FEAT-19】退出模板编辑态 */
  exitTemplateEdit: () => void
  /** 【FEAT-18】把动态日期章重绘为指定日期（应用启动时刷新缓存图，供主进程复用） */
  refreshDynamicStampImages: (date?: Date) => void
  /** 【FEAT-19】模板编辑态检出的越界页码数量（UI 提示用） */
  boundaryHint: string | null
  /** 【FEAT-35】印章 PIN 会话解锁 / 锁定 */
  unlockStamp: (id: string) => void
  lockStamp: (id: string) => void
  lockAllStamps: () => void
  /** 【FEAT-36】设置当前文档内存密码 */
  setPdfPassword: (password: string | null) => void
  /** 【FEAT-37】多标签页操作 */
  openDocumentTab: (file: PdfFileInfo, buffer: ArrayBuffer) => void
  switchTab: (tabId: string) => void
  closeTab: (tabId: string) => void
  /** 【FEAT-38】跨文档复制 / 粘贴印章布局 */
  copyLayout: (scope: 'page' | 'all') => number
  pasteLayout: () => number
  resetWorkspace: () => void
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
  selectedPlacedStampId: null,
  selectedPlacedStampIds: [] as string[],
  // 【FEAT-19】切换文档 / 重置工作区时退出模板编辑态
  editingTemplateId: null as string | null,
  boundaryHint: null as string | null,
  // 【FEAT-20】重置工作区时清除「文档已修改」标记
  pdfModified: false,
  pdfPassword: null as string | null,
}

/** 深拷贝快照（印章布局结构简单，JSON 拷贝足够且零依赖） */
function makeSnapshot(state: StampState): HistorySnapshot {
  return {
    pageStamps: JSON.parse(JSON.stringify(state.pageStamps)),
    crossPageStamps: JSON.parse(JSON.stringify(state.crossPageStamps)),
  }
}

/** 生成"记录历史"的补丁：把当前布局压入 past 并清空 future */
function withHistory(state: StampState): Pick<StampState, 'past' | 'future'> {
  return {
    past: [...state.past, makeSnapshot(state)].slice(-HISTORY_LIMIT),
    future: [],
  }
}

/** 初始状态 */
const initialState = {
  ...workspaceState,
  zoom: 1,
  currentPageSizePt: { widthPt: 595.28, heightPt: 841.89 } as PageSizePt,
  previewViewport: { width: 800, height: 600 },
  watermark: {
    enabled: false,
    text: '',
    fontSize: 48,
    color: '#999999',
    opacity: 0.15,
    angle: -30,
    gapX: 200,
    gapY: 160,
  } as WatermarkConfig,
  stampConfigs: [] as StampConfig[],
  selectedStampId: null,
  clipboard: null as PageStamp | null,
  templates: [] as StampTemplate[],
  defaultTemplateId: null,
  editingTemplateId: null as string | null,
  boundaryHint: null as string | null,
  past: [] as HistorySnapshot[],
  future: [] as HistorySnapshot[],
  tabs: [] as DocumentTab[],
  activeTabId: null as string | null,
  layoutClipboard: null as LayoutClipboard | null,
  unlockedStampIds: [] as string[],
}

/** 从当前 state 快照出标签对象 */
function captureTab(state: StampState, id: string): DocumentTab {
  return {
    id,
    filePath: state.pdfFile?.filePath,
    fileName: state.pdfFile?.fileName || '未命名文档',
    pdfFile: state.pdfFile,
    pdfBuffer: state.pdfBuffer,
    pdfModified: state.pdfModified,
    currentPage: state.currentPage,
    zoom: state.zoom,
    currentPageSizePt: state.currentPageSizePt,
    pageStamps: state.pageStamps,
    crossPageStamps: state.crossPageStamps,
    watermark: state.watermark,
    past: state.past,
    future: state.future,
    editingTemplateId: state.editingTemplateId,
    boundaryHint: state.boundaryHint,
    pdfPassword: state.pdfPassword,
  }
}

export const useStampStore = create<StampState>((set, get) => ({
  ...initialState,

  // BUG-11：切换 PDF 时清空旧文档的印章布局，避免残留在同一坐标；历史一并清空
  setPdfFile: (file) =>
    set({
      pdfFile: file,
      currentPage: 0,
      pageStamps: {},
      crossPageStamps: [],
      selectedPlacedStampId: null,
      selectedPlacedStampIds: [],
      past: [],
      future: [],
      pdfPassword: null,
    }),

  setPdfPassword: (password) => set({ pdfPassword: password }),

  unlockStamp: (id) =>
    set((state) => ({
      unlockedStampIds: state.unlockedStampIds.includes(id)
        ? state.unlockedStampIds
        : [...state.unlockedStampIds, id],
    })),

  lockStamp: (id) =>
    set((state) => ({
      unlockedStampIds: state.unlockedStampIds.filter((x) => x !== id),
      selectedStampId: state.selectedStampId === id ? null : state.selectedStampId,
    })),

  lockAllStamps: () => set({ unlockedStampIds: [], selectedStampId: null }),

  openDocumentTab: (file, buffer) =>
    set((state) => {
      const currentTabs = state.activeTabId
        ? state.tabs.map((t) => (t.id === state.activeTabId ? captureTab(state, t.id) : t))
        : state.pdfFile
          ? [...state.tabs, captureTab(state, generateId())]
          : [...state.tabs]

      const existing = findTabByPath(currentTabs, file.filePath)
      if (existing) {
        return {
          tabs: currentTabs,
          activeTabId: existing.id,
          pdfFile: existing.pdfFile,
          pdfBuffer: existing.pdfBuffer,
          pdfModified: existing.pdfModified,
          currentPage: existing.currentPage,
          zoom: existing.zoom,
          currentPageSizePt: existing.currentPageSizePt,
          pageStamps: existing.pageStamps,
          crossPageStamps: existing.crossPageStamps,
          watermark: existing.watermark,
          past: existing.past,
          future: existing.future,
          editingTemplateId: existing.editingTemplateId,
          boundaryHint: existing.boundaryHint,
          pdfPassword: existing.pdfPassword,
          selectedPlacedStampId: null,
          selectedPlacedStampIds: [],
        }
      }

      const newId = generateId()
      const newTab: DocumentTab = {
        id: newId,
        filePath: file.filePath,
        fileName: file.fileName,
        pdfFile: file,
        pdfBuffer: buffer,
        pdfModified: false,
        currentPage: 0,
        zoom: state.zoom,
        currentPageSizePt: state.currentPageSizePt,
        pageStamps: {},
        crossPageStamps: [],
        watermark: initialState.watermark,
        past: [],
        future: [],
        editingTemplateId: null,
        boundaryHint: null,
        pdfPassword: null,
      }

      return {
        tabs: [...currentTabs, newTab],
        activeTabId: newId,
        pdfFile: file,
        pdfBuffer: buffer,
        pdfModified: false,
        currentPage: 0,
        pageStamps: {},
        crossPageStamps: [],
        watermark: initialState.watermark,
        past: [],
        future: [],
        editingTemplateId: null,
        boundaryHint: null,
        pdfPassword: null,
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
      }
    }),

  switchTab: (tabId) =>
    set((state) => {
      if (tabId === state.activeTabId) return {}
      const synced = state.activeTabId
        ? state.tabs.map((t) => (t.id === state.activeTabId ? captureTab(state, t.id) : t))
        : state.tabs
      const target = synced.find((t) => t.id === tabId)
      if (!target) return {}
      return {
        tabs: synced,
        activeTabId: target.id,
        pdfFile: target.pdfFile,
        pdfBuffer: target.pdfBuffer,
        pdfModified: target.pdfModified,
        currentPage: target.currentPage,
        zoom: target.zoom,
        currentPageSizePt: target.currentPageSizePt,
        pageStamps: target.pageStamps,
        crossPageStamps: target.crossPageStamps,
        watermark: target.watermark,
        past: target.past,
        future: target.future,
        editingTemplateId: target.editingTemplateId,
        boundaryHint: target.boundaryHint,
        pdfPassword: target.pdfPassword,
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
      }
    }),

  closeTab: (tabId) =>
    set((state) => {
      const nextId = nextActiveTabId(state.tabs, tabId, state.activeTabId)
      const remaining = state.tabs.filter((t) => t.id !== tabId)
      if (!nextId) {
        return {
          ...workspaceState,
          tabs: [],
          activeTabId: null,
          past: [],
          future: [],
        }
      }
      if (tabId !== state.activeTabId) {
        return { tabs: remaining }
      }
      const target = remaining.find((t) => t.id === nextId)
      if (!target) return { tabs: remaining, activeTabId: null }
      return {
        tabs: remaining,
        activeTabId: target.id,
        pdfFile: target.pdfFile,
        pdfBuffer: target.pdfBuffer,
        pdfModified: target.pdfModified,
        currentPage: target.currentPage,
        zoom: target.zoom,
        currentPageSizePt: target.currentPageSizePt,
        pageStamps: target.pageStamps,
        crossPageStamps: target.crossPageStamps,
        watermark: target.watermark,
        past: target.past,
        future: target.future,
        editingTemplateId: target.editingTemplateId,
        boundaryHint: target.boundaryHint,
        pdfPassword: target.pdfPassword,
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
      }
    }),

  copyLayout: (scope) => {
    const state = get()
    const stamps =
      scope === 'page'
        ? (state.pageStamps[state.currentPage] || []).map((s) => JSON.parse(JSON.stringify(s)) as PageStamp)
        : Object.values(state.pageStamps)
            .flat()
            .map((s) => JSON.parse(JSON.stringify(s)) as PageStamp)
    const cross = scope === 'all' ? JSON.parse(JSON.stringify(state.crossPageStamps)) : []
    if (stamps.length === 0 && cross.length === 0) return 0
    set({
      layoutClipboard: {
        scope,
        sourcePage: state.currentPage,
        pageStamps: stamps,
        crossPageStamps: cross,
      },
    })
    return stamps.length + cross.length
  },

  pasteLayout: () => {
    const state = get()
    const clip = state.layoutClipboard
    if (!clip || !state.pdfFile) return 0
    const nextPageStamps: Record<number, PageStamp[]> = {}
    for (const [k, list] of Object.entries(state.pageStamps)) {
      nextPageStamps[Number(k)] = [...list]
    }
    let count = 0
    for (const stamp of clip.pageStamps) {
      const targetPage =
        clip.scope === 'page'
          ? state.currentPage
          : Math.max(0, Math.min(state.pdfFile.pageCount - 1, stamp.position.pageIndex))
      const copy = cloneStampForPaste(stamp, targetPage, generateId)
      nextPageStamps[targetPage] = [...(nextPageStamps[targetPage] || []), copy]
      count++
    }
    const nextCross =
      clip.scope === 'all' && clip.crossPageStamps.length > 0
        ? [
            ...state.crossPageStamps,
            ...clip.crossPageStamps.map((c) => ({ ...c, id: generateId() })),
          ]
        : state.crossPageStamps
    count += clip.scope === 'all' ? clip.crossPageStamps.length : 0
    set({
      ...withHistory(state),
      pageStamps: nextPageStamps,
      crossPageStamps: nextCross,
    })
    return count
  },

  setPdfBuffer: (buffer) => set({ pdfBuffer: buffer }),

  setCurrentPage: (page) => {
    const { pdfFile } = get()
    if (pdfFile && page >= 0 && page < pdfFile.pageCount) {
      set({ currentPage: page })
    }
  },

  setZoom: (zoom) => set({ zoom: Math.max(0.25, Math.min(3, zoom)) }),

  setCurrentPageSizePt: (size) => set({ currentPageSizePt: size }),

  setPreviewViewport: (size) => set({ previewViewport: size }),

  setWatermark: (config) => set({ watermark: config }),

  /**
   * 【FEAT-20】页面操作后同步文档与印章布局。
   * - pdfBuffer / pageCount 更新；
   * - 被删页的印章移除，其余页印章 pageIndex 随新页序迁移；
   * - 骑缝章起止页夹取回新页数范围；
   * - 标记 pdfModified，导出时改用内存字节。
   */
  applyDocumentBytes: (bytes, newPageCount, ops = []) =>
    set((state) => {
      const oldPageCount = state.pdfFile?.pageCount ?? newPageCount
      const pageStamps = remapStampsAfterPageOps(state.pageStamps, ops, oldPageCount)
      const crossPageStamps = state.crossPageStamps.map((c) => ({
        ...c,
        ...remapPageRange(c.startPage, c.endPage, oldPageCount, newPageCount),
      }))
      const currentPage = Math.max(0, Math.min(newPageCount - 1, state.currentPage))
      return {
        ...withHistory(state),
        pdfBuffer: bytes,
        pdfFile: state.pdfFile ? { ...state.pdfFile, pageCount: newPageCount } : state.pdfFile,
        pageStamps,
        crossPageStamps,
        currentPage,
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
        pdfModified: true,
      }
    }),

  addStampConfig: (config) =>
    set((state) => ({ stampConfigs: [...state.stampConfigs, config] })),

  setStampConfigs: (configs) => set({ stampConfigs: configs }),

  updateStampConfig: (id, patch) =>
    set((state) => ({
      stampConfigs: state.stampConfigs.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    })),

  removeStampConfig: (id) =>
    set((state) => ({
      stampConfigs: state.stampConfigs.filter((c) => c.id !== id),
      selectedStampId: state.selectedStampId === id ? null : state.selectedStampId,
    })),

  selectStamp: (id) => set({ selectedStampId: id }),

  selectPlacedStamp: (id) =>
    set({
      selectedPlacedStampId: id,
      selectedPlacedStampIds: id ? [id] : [],
    }),

  toggleSelectPlacedStamp: (id) =>
    set((state) => {
      const exists = state.selectedPlacedStampIds.includes(id)
      const next = exists
        ? state.selectedPlacedStampIds.filter((x) => x !== id)
        : [...state.selectedPlacedStampIds, id]
      return {
        selectedPlacedStampIds: next,
        selectedPlacedStampId: next[next.length - 1] ?? null,
      }
    }),

  setSelectedPlacedStamps: (ids) => {
    const uniq = Array.from(new Set(ids))
    set({
      selectedPlacedStampIds: uniq,
      selectedPlacedStampId: uniq[uniq.length - 1] ?? null,
    })
  },

  selectAllOnCurrentPage: () => {
    const { currentPage, pageStamps } = get()
    const ids = (pageStamps[currentPage] || []).filter((s) => !s.position.locked).map((s) => s.id)
    set({
      selectedPlacedStampIds: ids,
      selectedPlacedStampId: ids[ids.length - 1] ?? null,
    })
  },

  alignSelectedStamps: (mode) => {
    const { currentPage, pageStamps, selectedPlacedStampIds } = get()
    if (selectedPlacedStampIds.length < 2) return
    const list = pageStamps[currentPage] || []
    const targets = list
      .filter((s) => selectedPlacedStampIds.includes(s.id))
      .map((s) => ({
        id: s.id,
        x: s.position.x,
        y: s.position.y,
        width: s.position.width,
        height: s.position.height,
        locked: s.position.locked,
      }))
    const moves = alignStamps(targets, mode)
    if (Object.keys(moves).length === 0) return
    set((state) => ({
      ...withHistory(state),
      pageStamps: {
        ...state.pageStamps,
        [currentPage]: (state.pageStamps[currentPage] || []).map((s) =>
          moves[s.id] ? { ...s, position: { ...s.position, x: moves[s.id].x, y: moves[s.id].y } } : s
        ),
      },
    }))
  },

  distributeSelectedStamps: (axis) => {
    const { currentPage, pageStamps, selectedPlacedStampIds } = get()
    if (selectedPlacedStampIds.length < 3) return
    const list = pageStamps[currentPage] || []
    const targets = list
      .filter((s) => selectedPlacedStampIds.includes(s.id))
      .map((s) => ({
        id: s.id,
        x: s.position.x,
        y: s.position.y,
        width: s.position.width,
        height: s.position.height,
        locked: s.position.locked,
      }))
    const moves = distributeStamps(targets, axis)
    if (Object.keys(moves).length === 0) return
    set((state) => ({
      ...withHistory(state),
      pageStamps: {
        ...state.pageStamps,
        [currentPage]: (state.pageStamps[currentPage] || []).map((s) =>
          moves[s.id] ? { ...s, position: { ...s.position, x: moves[s.id].x, y: moves[s.id].y } } : s
        ),
      },
    }))
  },

  updateSelectedStampsBatch: (patch) => {
    const { selectedPlacedStampIds } = get()
    if (selectedPlacedStampIds.length === 0) return
    const idSet = new Set(selectedPlacedStampIds)
    set((state) => {
      const next: Record<number, PageStamp[]> = {}
      for (const [k, list] of Object.entries(state.pageStamps)) {
        next[Number(k)] = list.map((s) =>
          idSet.has(s.id) ? { ...s, position: { ...s.position, ...patch } } : s
        )
      }
      return { ...withHistory(state), pageStamps: next }
    })
  },

  removeSelectedStamps: () => {
    const { selectedPlacedStampIds } = get()
    if (selectedPlacedStampIds.length === 0) return
    const idSet = new Set(selectedPlacedStampIds)
    set((state) => {
      let removedAny = false
      const next: Record<number, PageStamp[]> = {}
      for (const [k, list] of Object.entries(state.pageStamps)) {
        next[Number(k)] = list.filter((s) => {
          if (idSet.has(s.id) && !s.position.locked) {
            removedAny = true
            return false
          }
          return true
        })
      }
      if (!removedAny) return state
      const remainingSelected = selectedPlacedStampIds.filter((id) =>
        Object.values(next).some((list) => list.some((s) => s.id === id))
      )
      return {
        ...withHistory(state),
        pageStamps: next,
        selectedPlacedStampIds: remainingSelected,
        selectedPlacedStampId: remainingSelected[remainingSelected.length - 1] ?? null,
      }
    })
  },

  placeStamp: (pageIndex, stamp) =>
    set((state) => ({
      ...withHistory(state),
      pageStamps: {
        ...state.pageStamps,
        // BUG-11：每个印章分配稳定唯一 id，供 React key 与后续拖动定位使用
        [pageIndex]: [...(state.pageStamps[pageIndex] || []), { ...stamp, id: stamp.id || generateId() }],
      },
    })),

  removePageStamp: (pageIndex, stampId) =>
    set((state) => {
      const nextIds = state.selectedPlacedStampIds.filter((id) => id !== stampId)
      return {
        ...withHistory(state),
        pageStamps: {
          ...state.pageStamps,
          [pageIndex]: (state.pageStamps[pageIndex] || []).filter((s) => s.id !== stampId),
        },
        selectedPlacedStampIds: nextIds,
        selectedPlacedStampId:
          state.selectedPlacedStampId === stampId ? (nextIds[nextIds.length - 1] ?? null) : state.selectedPlacedStampId,
      }
    }),

  updateStampPosition: (pageIndex, stampId, position) =>
    set((state) => ({
      ...withHistory(state),
      pageStamps: {
        ...state.pageStamps,
        [pageIndex]: (state.pageStamps[pageIndex] || []).map((s) =>
          s.id === stampId ? { ...s, position } : s
        ),
      },
    })),

  addCrossPageStamp: (config) =>
    set((state) => ({
      ...withHistory(state),
      crossPageStamps: [...state.crossPageStamps, { ...config, id: config.id || generateId() }],
    })),

  removeCrossPageStamp: (id) =>
    set((state) => ({
      ...withHistory(state),
      crossPageStamps: state.crossPageStamps.filter((c) => c.id !== id),
    })),

  updateCrossPageStamp: (id, updates) =>
    set((state) => ({
      ...withHistory(state),
      crossPageStamps: state.crossPageStamps.map((c) => (c.id === id ? { ...c, ...updates } : c)),
    })),

  /** 显式压入一条历史快照 */
  pushHistory: () => set((state) => withHistory(state)),

  /** 修改选中印章属性：先定位其所在页，再更新 */
  updateSelectedStamp: (patch, recordHistory = true) => {
    const { selectedPlacedStampId, pageStamps } = get()
    if (!selectedPlacedStampId) return
    for (const [pageKey, list] of Object.entries(pageStamps)) {
      const hit = list.find((s) => s.id === selectedPlacedStampId)
      if (!hit) continue
      const pageIndex = Number(pageKey)
      set((state) => ({
        ...(recordHistory ? withHistory(state) : {}),
        pageStamps: {
          ...state.pageStamps,
          [pageIndex]: (state.pageStamps[pageIndex] || []).map((s) => {
            if (s.id !== selectedPlacedStampId) return s
            const width = patch.width != null ? Math.max(0.01, Math.min(1, patch.width)) : s.position.width
            const height = patch.height != null ? Math.max(0.01, Math.min(1, patch.height)) : s.position.height
            const maxX = Math.max(0, 1 - width)
            const maxY = Math.max(0, 1 - height)
            return {
              ...s,
              position: {
                ...s.position,
                ...patch,
                width,
                height,
                x: patch.x != null ? Math.max(0, Math.min(maxX, patch.x)) : Math.min(maxX, s.position.x),
                y: patch.y != null ? Math.max(0, Math.min(maxY, patch.y)) : Math.min(maxY, s.position.y),
                opacity:
                  patch.opacity != null
                    ? Math.max(0.1, Math.min(1, patch.opacity))
                    : s.position.opacity,
              },
            }
          }),
        },
      }))
      return
    }
  },

  /** 方向键微调：支持多选成组微调，自动跳过锁定印章 */
  nudgeSelectedStamp: (dxNorm, dyNorm) => {
    const { selectedPlacedStampIds } = get()
    if (selectedPlacedStampIds.length === 0) return
    const idSet = new Set(selectedPlacedStampIds)
    set((state) => {
      let moved = false
      const next: Record<number, PageStamp[]> = {}
      for (const [k, list] of Object.entries(state.pageStamps)) {
        next[Number(k)] = list.map((s) => {
          if (!idSet.has(s.id) || s.position.locked) return s
          moved = true
          return {
            ...s,
            position: {
              ...s.position,
              x: Math.max(0, Math.min(Math.max(0, 1 - s.position.width), s.position.x + dxNorm)),
              y: Math.max(0, Math.min(Math.max(0, 1 - s.position.height), s.position.y + dyNorm)),
            },
          }
        })
      }
      if (!moved) return state
      return { ...withHistory(state), pageStamps: next }
    })
  },

  copySelectedStamp: () => {
    const { selectedPlacedStampId, pageStamps } = get()
    if (!selectedPlacedStampId) return
    for (const list of Object.values(pageStamps)) {
      const hit = list.find((s) => s.id === selectedPlacedStampId)
      if (hit) {
        set({ clipboard: JSON.parse(JSON.stringify(hit)) })
        return
      }
    }
  },

  pasteStamp: () => {
    const { clipboard, currentPage } = get()
    if (!clipboard) return
    const maxX = Math.max(0, 1 - clipboard.position.width)
    const maxY = Math.max(0, 1 - clipboard.position.height)
    set((state) => ({
      ...withHistory(state),
      pageStamps: {
        ...state.pageStamps,
        [currentPage]: [
          ...(state.pageStamps[currentPage] || []),
          {
            ...JSON.parse(JSON.stringify(clipboard)),
            id: generateId(),
            position: {
              ...clipboard.position,
              x: Math.min(maxX, clipboard.position.x + 0.02),
              y: Math.min(maxY, clipboard.position.y + 0.02),
              pageIndex: currentPage,
            },
          },
        ],
      },
    }))
  },

  centerSelectedStamp: (axis) => {
    const { selectedPlacedStampId } = get()
    const patch =
      axis === 'h'
        ? { x: (1 - (get().pageStamps[get().currentPage]?.find((s) => s.id === selectedPlacedStampId)?.position.width ?? 0.1)) / 2 }
        : { y: (1 - (get().pageStamps[get().currentPage]?.find((s) => s.id === selectedPlacedStampId)?.position.height ?? 0.1)) / 2 }
    get().updateSelectedStamp(patch)
  },

  duplicateSelectedToPages: (mode) => {
    const { selectedPlacedStampId, pageStamps, pdfFile } = get()
    if (!selectedPlacedStampId || !pdfFile) return
    let source: PageStamp | undefined
    let sourcePageIndex = -1
    for (const [pageKey, list] of Object.entries(pageStamps)) {
      const hit = list.find((s) => s.id === selectedPlacedStampId)
      if (hit) {
        source = hit
        sourcePageIndex = Number(pageKey)
        break
      }
    }
    if (!source) return
    set((state) => {
      const next = { ...state.pageStamps }
      for (let i = 0; i < pdfFile.pageCount; i++) {
        // 跳过源印章所在页，避免在当前页重复叠加
        if (i === sourcePageIndex) continue
        // 0 基索引：奇数页(第1,3,5页) => i 偶数；偶数页 => i 奇数
        if (mode === 'odd' && i % 2 !== 0) continue
        if (mode === 'even' && i % 2 === 0) continue
        const list = [...(next[i] || [])]
        list.push({
          ...JSON.parse(JSON.stringify(source)),
          id: generateId(),
          position: { ...source!.position, pageIndex: i },
        })
        next[i] = list
      }
      return { ...withHistory(state), pageStamps: next }
    })
  },

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state
      const previous = state.past[state.past.length - 1]
      return {
        pageStamps: previous.pageStamps,
        crossPageStamps: previous.crossPageStamps,
        past: state.past.slice(0, -1),
        future: [makeSnapshot(state), ...state.future].slice(0, HISTORY_LIMIT),
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
      }
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state
      const next = state.future[0]
      return {
        pageStamps: next.pageStamps,
        crossPageStamps: next.crossPageStamps,
        past: [...state.past, makeSnapshot(state)].slice(-HISTORY_LIMIT),
        future: state.future.slice(1),
        selectedPlacedStampId: null,
        selectedPlacedStampIds: [],
      }
    }),

  addBatchTask: (task) =>
    set((state) => ({ batchTasks: [...state.batchTasks, task] })),

  updateBatchTask: (id, updates) =>
    set((state) => ({
      batchTasks: state.batchTasks.map((t) => (t.id === id ? { ...t, ...updates } : t)),
    })),

  removeBatchTask: (id) =>
    set((state) => ({ batchTasks: state.batchTasks.filter((t) => t.id !== id) })),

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
      stampsByPage[page].push({
        ...JSON.parse(JSON.stringify(stamp)),
        id: stamp.id || generateId(),
      })
    }
    set((state) => ({
      ...withHistory(state),
      pageStamps: stampsByPage,
      crossPageStamps: (template.crossPageStamps || []).map((c) => ({
        ...c,
        id: c.id || generateId(),
      })),
      // 【FEAT-13】恢复模板水印；旧模板无此字段时保留配置但关闭（向后兼容）
      watermark: template.watermark
        ? { ...template.watermark, tileImageBase64: template.watermark.tileImageBase64 }
        : { ...state.watermark, enabled: false },
    }))
  },

  // BUG-01：保存模板时把骑缝章配置与水印 PNG 一并持久化（主进程热文件夹可直接复用水印）
  saveAsTemplate: (name) => {
    const { pageStamps, crossPageStamps, watermark } = get()
    const allStamps: PageStamp[] = Object.values(pageStamps).flat()
    const savedWatermark: WatermarkConfig =
      watermark.enabled && watermark.text.trim()
        ? {
            ...watermark,
            tileImageBase64: watermark.tileImageBase64 || renderWatermarkTile(watermark),
          }
        : watermark
    const template: StampTemplate = {
      id: `tpl_${generateId()}`,
      name,
      stamps: allStamps,
      crossPageStamps,
      // 【FEAT-13】水印配置随模板持久化
      watermark: savedWatermark,
      createdAt: Date.now(),
    }
    return template
  },

  // BUG-04：只重置工作区，印章库 stampConfigs 与 templates 保持不动
  resetWorkspace: () => set({ ...workspaceState, past: [], future: [] }),

  /**
   * 【FEAT-19】载入已有模板进入可视化编辑。
   * 复用 loadFromTemplate 的回显逻辑，再记录 editingTemplateId；
   * 超出当前 PDF 页数的 exact 印章会保留规则但给出提示（不丢数据）。
   */
  beginTemplateEdit: (template) => {
    const { pdfFile } = get()
    const pageCount = pdfFile?.pageCount ?? 0
    const outOfRange = template.stamps.filter(
      (s) =>
        (!s.pageRule && s.position.pageIndex >= pageCount) ||
        (s.pageRule?.type === 'exact' && s.pageRule.pageIndex >= pageCount)
    ).length

    get().loadFromTemplate(template)
    set({
      editingTemplateId: template.id,
      boundaryHint:
        outOfRange > 0
          ? `模板中有 ${outOfRange} 枚印章超出当前 PDF 页数（共 ${pageCount} 页），规则已保留，可调整位置后再更新模板`
          : null,
    })
  },

  /**
   * 【FEAT-19】以原模板 ID 组装待保存对象：保留 isDefault / createdAt / 名称。
   * 返回 null 表示当前不在编辑态（调用方可回退到「另存为新模板」）。
   */
  buildTemplateUpdate: () => {
    const { editingTemplateId, templates, pageStamps, crossPageStamps, watermark } = get()
    if (!editingTemplateId) return null
    const original = templates.find((t) => t.id === editingTemplateId)
    if (!original) return null
    const allStamps: PageStamp[] = Object.values(pageStamps).flat()
    const savedWatermark: WatermarkConfig =
      watermark.enabled && watermark.text.trim()
        ? {
            ...watermark,
            tileImageBase64: watermark.tileImageBase64 || renderWatermarkTile(watermark),
          }
        : watermark
    return {
      ...original,
      stamps: allStamps,
      crossPageStamps,
      watermark: savedWatermark,
    }
  },

  /** 【FEAT-19】退出模板编辑态 */
  exitTemplateEdit: () => set({ editingTemplateId: null, boundaryHint: null }),

  /**
   * 【FEAT-18】把「动态日期章」重绘为指定日期并刷新缓存图。
   * 主进程（热文件夹）没有 Canvas，依赖这里写入的 imageBase64；
   * 应用启动时调用一次即可保证当日日期正确。
   */
  refreshDynamicStampImages: (date = new Date()) => {
    const { stampConfigs } = get()
    let changed = false
    const next = stampConfigs.map((config) => {
      const spec = config.dynamicSpec
      if (!spec || spec.kind !== 'date' || spec.useCurrentDate === false) return config
      try {
        const rendered = renderDynamicStamp(spec, 0, date)
        if (!rendered.base64 || rendered.base64 === config.imageBase64) return config
        changed = true
        return {
          ...config,
          imageBase64: rendered.base64,
          defaultWidth: rendered.width,
          defaultHeight: rendered.height,
          renderedAt: Date.now(),
        }
      } catch {
        return config
      }
    })
    if (changed) set({ stampConfigs: next })
  },

  reset: () => set(initialState),
}))
