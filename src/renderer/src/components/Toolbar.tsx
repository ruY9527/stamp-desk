/**
 * 工具栏组件
 * 提供PDF选择、缩放、页面导航、模板管理等功能
 */

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  FilePlus2,
  FileDown,
  Save,
  RotateCcw,
  Maximize2,
  Rows3,
  Sun,
  Moon,
  Monitor,
  Keyboard,
  FolderOpen,
  CopyPlus,
  Check,
  X,
  Images,
  Merge,
  History,
  Type,
  ShieldCheck,
  RefreshCw,
  EyeOff,
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath, generateId } from '../utils/file'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { resolveStampImage, dynamicStampName } from '../utils/dynamicStampDraw'
import { mergeAppendPdfs, openImagesAsPdf } from '../utils/pageOps'
import { resolvePageRule } from '../../../core/pageRules'
import { findLockedStampIds } from '../../../core/pinGuard'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
const ExportOptionsModal = lazy(() =>
  import('./ExportOptionsModal').then((m) => ({ default: m.ExportOptionsModal }))
)
const AuditLedgerModal = lazy(() =>
  import('./AuditLedgerModal').then((m) => ({ default: m.AuditLedgerModal }))
)
const ShortcutsModal = lazy(() =>
  import('./ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
)
const TextStampModal = lazy(() =>
  import('./TextStampModal').then((m) => ({ default: m.TextStampModal }))
)
const VerifyPdfModal = lazy(() =>
  import('./VerifyPdfModal').then((m) => ({ default: m.VerifyPdfModal }))
)
import { useTheme } from '../hooks/useTheme'
import { useI18n } from '../hooks/useI18n'
import type { ThemeMode } from '../hooks/useTheme'
import type {
  StampPosition,
  PageStamp,
  CrossPageStampConfig,
  CrossPageStampInput,
  StampItem,
  WatermarkConfig,
  DynamicRenderContext,
} from '@shared/index'

/**
 * 从 store 状态解析出跨进程印章参数（普通章 + 骑缝章），供导出与批量共用。
 * 【FEAT-18】传入 indexOffset 时动态章按「当前日期 / 递增序号」实时重绘。
 */
export function resolveStampsForExport(
  indexOffset = 0,
  date: Date = new Date(),
  ctxData?: DynamicRenderContext
): {
  stamps: StampItem[]
  crossPageStamps: CrossPageStampInput[]
} {
  const state = useStampStore.getState()
  const { pageStamps, stampConfigs, crossPageStamps, pdfFile } = state
  const mergedCtx: DynamicRenderContext = {
    fileName: pdfFile?.fileName,
    pageCount: pdfFile?.pageCount,
    ...ctxData,
    indexOffset: ctxData?.indexOffset ?? indexOffset,
    date: ctxData?.date ?? date,
  }
  const stamps: StampItem[] = []

  for (const stampsOfPage of Object.values(pageStamps)) {
    for (const stamp of stampsOfPage) {
      const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
      if (!config) continue
      const pageCtx: DynamicRenderContext = {
        ...mergedCtx,
        pageIndex: stamp.position.pageIndex,
      }
      const resolved = resolveStampImage(config, indexOffset, date, pageCtx)
      if (!resolved.imageBase64) continue // 如页码章 skipFirst 跳过首页
      stamps.push({
        imageBase64: resolved.imageBase64,
        position: stamp.position,
      })
    }
  }

  // BUG-01：骑缝章配置一并转换为跨进程输入（动态章同样按偏移重绘）
  const crossPageInputs: CrossPageStampInput[] = []
  for (const cps of crossPageStamps) {
    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
    if (config) {
      crossPageInputs.push({
        imageBase64: resolveStampImage(config, indexOffset, date, mergedCtx).imageBase64,
        side: cps.side,
        heightPercent: cps.heightPercent,
        topPercent: cps.topPercent,
        // 【FEAT-01】页码范围与透明度一并导出
        opacity: cps.opacity,
        pageRangeMode: cps.pageRangeMode,
        startPage: cps.startPage,
        endPage: cps.endPage,
        blendMode: cps.blendMode,
      })
    }
  }

  return { stamps, crossPageStamps: crossPageInputs }
}

/**
 * 把模板中的印章/骑缝章/水印解析为跨进程参数（批量任务使用，支持 pageRule 展开）。
 * 【FEAT-18/26/27】第 i 个批量任务传 indexOffset=i 与 ctxData，动态编号/文字/二维码章逐份重绘。
 */
export function resolveTemplateForExport(
  template: {
    stamps: Array<Pick<PageStamp, 'stampConfigId' | 'position' | 'pageRule'>>
    crossPageStamps?: CrossPageStampConfig[]
    watermark?: WatermarkConfig
  },
  pageCount?: number,
  indexOffset = 0,
  date: Date = new Date(),
  ctxData?: DynamicRenderContext
): { stamps: StampItem[]; crossPageStamps: CrossPageStampInput[]; watermark?: WatermarkConfig } {
  const stampConfigs = useStampStore.getState().stampConfigs
  const mergedCtx: DynamicRenderContext = {
    pageCount,
    ...ctxData,
    indexOffset: ctxData?.indexOffset ?? indexOffset,
    date: ctxData?.date ?? date,
  }
  const stamps: StampItem[] = []
  for (const stamp of template.stamps) {
    const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
    if (!config) continue
    const targetPages =
      stamp.pageRule && pageCount && pageCount > 0
        ? resolvePageRule(stamp.pageRule, pageCount)
        : [stamp.position.pageIndex]
    const isPerPage = config.dynamicSpec?.kind === 'pageNumber'
    const sharedImg = isPerPage
      ? ''
      : resolveStampImage(config, indexOffset, date, mergedCtx).imageBase64
    for (const pageIndex of targetPages) {
      const imageBase64 = isPerPage
        ? resolveStampImage(config, indexOffset, date, { ...mergedCtx, pageIndex }).imageBase64
        : sharedImg
      if (!imageBase64) continue
      stamps.push({
        imageBase64,
        position: { ...stamp.position, pageIndex },
      })
    }
  }
  const crossPageStamps: CrossPageStampInput[] = []
  for (const cps of template.crossPageStamps || []) {
    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
    if (config) {
      crossPageStamps.push({
        imageBase64: resolveStampImage(config, indexOffset, date, mergedCtx).imageBase64,
        side: cps.side,
        heightPercent: cps.heightPercent,
        topPercent: cps.topPercent,
        // 【FEAT-01】页码范围与透明度一并导出
        opacity: cps.opacity,
        pageRangeMode: cps.pageRangeMode,
        startPage: cps.startPage,
        endPage: cps.endPage,
        blendMode: cps.blendMode,
      })
    }
  }
  const isImageWm = template.watermark?.mode === 'image'
  const watermark = template.watermark?.enabled
    ? isImageWm
      ? template.watermark.imageBase64
        ? { ...template.watermark }
        : undefined
      : template.watermark.text.trim()
        ? {
            ...template.watermark,
            tileImageBase64:
              template.watermark.tileImageBase64 || renderWatermarkTile(template.watermark),
          }
        : undefined
    : undefined
  return { stamps, crossPageStamps, watermark }
}

export function Toolbar() {
  const pdfFile = useStampStore((s) => s.pdfFile)
  const currentPage = useStampStore((s) => s.currentPage)
  const zoom = useStampStore((s) => s.zoom)
  const setCurrentPage = useStampStore((s) => s.setCurrentPage)
  const setZoom = useStampStore((s) => s.setZoom)
  const openDocumentTab = useStampStore((s) => s.openDocumentTab)
  const resetWorkspace = useStampStore((s) => s.resetWorkspace)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const previewViewport = useStampStore((s) => s.previewViewport)
  // 【FEAT-19】模板编辑态
  const editingTemplateId = useStampStore((s) => s.editingTemplateId)
  const templates = useStampStore((s) => s.templates)
  const boundaryHint = useStampStore((s) => s.boundaryHint)
  const exitTemplateEdit = useStampStore((s) => s.exitTemplateEdit)
  const redactionMode = useStampStore((s) => s.redactionMode)
  const setRedactionMode = useStampStore((s) => s.setRedactionMode)
  const redactionCount = useStampStore((s) => s.redactions.length)
  const editingTemplate = templates.find((t) => t.id === editingTemplateId) || null

  // 【FEAT-11】页码输入框临时值（回车跳转到指定页）
  const [pageInput, setPageInput] = useState('')
  // 【FEAT-12/13/14】导出选项弹窗（扁平化/水印/签名）
  const [showExportOptions, setShowExportOptions] = useState(false)
  // 【FEAT-15】暗黑模式 + 快捷键速查
  const { mode: themeMode, setMode: setThemeMode } = useTheme()
  // 【FEAT-40】客户端多语言
  const { t, toggle: toggleLang } = useI18n()
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showThemeMenu, setShowThemeMenu] = useState(false)
  const themeMenuRef = useRef<HTMLDivElement>(null)
  // 【FEAT-23】签章台账弹窗
  const [showAudit, setShowAudit] = useState(false)
  // 【FEAT-26】自由文字批注章弹窗
  const [showTextStamp, setShowTextStamp] = useState(false)
  // 【FEAT-32】签章与台账一键核验器弹窗
  const [showVerify, setShowVerify] = useState(false)
  // 【FEAT-33】检查更新中
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return
    setCheckingUpdate(true)
    try {
      const res = await window.electronAPI.checkUpdate()
      if (res.error) {
        toast.warning(res.error)
      } else if (res.hasUpdate && res.latestVersion) {
        const go = await confirmDialog({
          title: `发现新版本 v${res.latestVersion}`,
          message: `当前版本 v${res.currentVersion}，最新版本 v${res.latestVersion}。是否前往 GitHub Release 下载更新？`,
          confirmText: '前往下载',
        })
        if (go && res.releaseUrl) {
          void window.electronAPI.openExternalUrl(res.releaseUrl)
        }
      } else {
        toast.success(`当前已是最新版本（v${res.currentVersion}）`)
      }
    } finally {
      setCheckingUpdate(false)
    }
  }

  // 点击外部或按 Escape 自动关闭主题菜单
  useEffect(() => {
    if (!showThemeMenu) return
    const onMouseDown = (e: MouseEvent) => {
      if (themeMenuRef.current && !themeMenuRef.current.contains(e.target as Node)) {
        setShowThemeMenu(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowThemeMenu(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [showThemeMenu])

  // 【FEAT-15】按 ? 键（Shift+/）打开快捷键速查；输入态不拦截
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      e.preventDefault()
      setShowShortcuts(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** 【FEAT-11】适应宽度：按容器宽度 / 页面原始宽度计算 zoom（留 32px 内边距） */
  const handleFitWidth = () => {
    if (currentPageSizePt.widthPt <= 0) return
    setZoom((previewViewport.width - 32) / currentPageSizePt.widthPt)
  }

  /** 【FEAT-11】适应页面：取宽高两方向较小 zoom，保证整页可见 */
  const handleFitPage = () => {
    if (currentPageSizePt.widthPt <= 0 || currentPageSizePt.heightPt <= 0) return
    const zw = (previewViewport.width - 32) / currentPageSizePt.widthPt
    const zh = (previewViewport.height - 32) / currentPageSizePt.heightPt
    setZoom(Math.min(zw, zh))
  }

  /** 【FEAT-11】页码回车跳转（输入 1-based，转 0-based）；空输入失焦不跳转 */
  const commitPageJump = () => {
    if (!pdfFile || !pageInput.trim()) return
    const n = Number(pageInput)
    if (!Number.isFinite(n)) return
    const target = Math.max(1, Math.min(pdfFile.pageCount, Math.round(n))) - 1
    setCurrentPage(target)
    setPageInput('')
  }

  /** 选择PDF文件：使用主进程返回的真实 fileSize（BUG-12），【FEAT-37】多选直接打开为多标签页 */
  const handleSelectPdf = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (filePaths && filePaths.length > 0) {
      for (const fp of filePaths) {
        try {
          const { buffer, pageCount, fileSize } = await window.electronAPI.readPdf(fp)
          const fileName = fp.split(/[/\\]/).pop() || 'document.pdf'
          openDocumentTab(
            {
              filePath: fp,
              fileName,
              pageCount,
              fileSize,
            },
            buffer
          )
          void window.electronAPI.addRecentFile({
            filePath: fp,
            fileName,
            pageCount,
            fileSize,
          })
        } catch (err) {
          console.error('读取PDF失败:', err)
          toast.error('读取PDF失败：' + (err instanceof Error ? err.message : '未知错误'))
        }
      }
    }
  }

  /**
   * 打开导出选项弹窗（FEAT-12/13/14）
   * 完整的盖章→水印→扁平化→签名→保存流水线在 ExportOptionsModal 中执行。
   */
  const handleExport = () => {
    if (!pdfFile) return
    const state = useStampStore.getState()
    // 【FEAT-35】PIN 守卫：校验画布与骑缝章引用的全部印章是否已解锁
    const referencedIds = [
      ...Object.values(state.pageStamps).flat().map((s) => s.stampConfigId),
      ...state.crossPageStamps.map((c) => c.stampConfigId),
    ]
    const lockedIds = findLockedStampIds(referencedIds, state.stampConfigs, state.unlockedStampIds)
    if (lockedIds.length > 0) {
      const names = lockedIds
        .map((id) => state.stampConfigs.find((c) => c.id === id)?.name || id)
        .join('、')
      toast.warning(`以下受 PIN 保护的印章尚未解锁，请先在右侧印章库解锁后再导出：${names}`)
      return
    }
    const { stamps, crossPageStamps } = resolveStampsForExport()
    const watermark = state.watermark
    if (stamps.length === 0 && crossPageStamps.length === 0 && !(watermark.enabled && watermark.text.trim())) {
      toast.warning('请先放置印章、添加骑缝章或配置水印')
      return
    }
    setShowExportOptions(true)
  }

  /** 【FEAT-16】打开应用日志目录 */
  const handleOpenLogs = async () => {
    try {
      await window.electronAPI.openLogs()
    } catch {
      toast.error('打开日志目录失败')
    }
  }

  /** 【FEAT-20】合并追加 PDF 到当前文档末尾（自动刷新页数与缩略图） */
  const handleMergeAppend = async () => {
    if (!pdfFile) {
      toast.warning('请先打开一份参考 PDF，再追加合并')
      return
    }
    const paths = await window.electronAPI.selectPdf()
    if (!paths || paths.length === 0) return
    try {
      const total = await mergeAppendPdfs(paths)
      toast.success(`已追加 ${paths.length} 份 PDF，当前共 ${total} 页`)
    } catch (err) {
      toast.error('合并失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-21】选择图片直接转 PDF 并载入工作台 */
  const handleImagesToPdf = async () => {
    const paths = await window.electronAPI.selectImages()
    if (!paths || paths.length === 0) return
    try {
      await openImagesAsPdf(paths, 'a4-fit')
      toast.success(`已把 ${paths.length} 张图片转为 PDF（A4 适配）`)
    } catch (err) {
      toast.error('图片转 PDF 失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 保存当前配置为模板 */
  const handleSaveTemplate = async () => {
    const template = useStampStore.getState().saveAsTemplate('模板_' + new Date().toLocaleDateString())
    const success = await window.electronAPI.saveTemplate(template)
    if (success) {
      const list = await window.electronAPI.listTemplates()
      useStampStore.getState().setTemplates(list)
      toast.success('模板保存成功')
    } else {
      toast.error('模板保存失败')
    }
  }

  /** 【FEAT-19】以原模板 ID 原地覆盖更新（保留 isDefault 与 createdAt） */
  const handleUpdateTemplate = async () => {
    const updated = useStampStore.getState().buildTemplateUpdate()
    if (!updated) {
      toast.warning('当前不在模板编辑状态')
      return
    }
    const success = await window.electronAPI.saveTemplate(updated)
    if (!success) {
      toast.error('模板更新失败')
      return
    }
    const list = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(list)
    toast.success(`模板「${updated.name}」已更新`)
  }

  /** 【FEAT-19】另存为新模板（不改变原模板），并退出编辑态 */
  const handleSaveTemplateAsNew = async () => {
    const template = useStampStore.getState().saveAsTemplate(
      (editingTemplate?.name || '模板') + '_副本'
    )
    const success = await window.electronAPI.saveTemplate(template)
    if (!success) {
      toast.error('另存模板失败')
      return
    }
    const list = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(list)
    useStampStore.getState().exitTemplateEdit()
    toast.success(`已另存为新模板：${template.name}`)
  }

  /** BUG-04：重置工作区前二次确认，且只清 PDF/布局，保留印章库与模板 */
  const handleReset = async () => {
    const ok = await confirmDialog({
      title: '重置工作区',
      message: '将清空当前 PDF 与所有盖章布局，但保留印章库和已保存的模板。确定继续吗？',
      confirmText: '重置',
      danger: true,
    })
    if (ok) {
      resetWorkspace()
      toast.info('工作区已重置')
    }
  }

  return (
    <>
    <div className="h-12 bg-white dark:bg-card border-b border-gray-200 dark:border-border flex items-center px-4 gap-3 shrink-0">
      {/* 左侧: 文件操作 */}
      <div className="flex items-center gap-2">
        <button
          onClick={handleSelectPdf}
          className="px-3 py-1.5 bg-blue-500 text-white text-sm rounded-md hover:bg-blue-600 transition-colors flex items-center gap-1"
        >
          <FilePlus2 size={15} /> {t('toolbar.openPdf')}
        </button>
        {/* 【FEAT-21】图片直接转 PDF */}
        <button
          onClick={() => void handleImagesToPdf()}
          className="px-2 py-1.5 border border-gray-200 dark:border-border text-sm rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center gap-1"
          title="选择 JPG/PNG 等图片，自动排版为 A4 PDF 后直接盖章"
        >
          <Images size={15} /> 图片转PDF
        </button>
        {/* 【FEAT-20】合并追加外部 PDF 到当前文档末尾 */}
        {pdfFile && (
          <button
            onClick={() => void handleMergeAppend()}
            className="px-2 py-1.5 border border-gray-200 dark:border-border text-sm rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center gap-1"
            title="选择 PDF 追加到当前文档末尾（骑缝章可覆盖全部页面）"
          >
            <Merge size={15} /> 合并追加
          </button>
        )}
        {pdfFile && (
          <button
            onClick={handleExport}
            className="px-3 py-1.5 bg-green-500 text-white text-sm rounded-md hover:bg-green-600 transition-colors flex items-center gap-1"
          >
            <FileDown size={15} /> {t('toolbar.exportPdf')}
          </button>
        )}
      </div>

      {/* 中间: 文件信息 */}
      {pdfFile && (
        <div className="flex items-center gap-3 flex-1 justify-center">
          <span className="text-sm text-gray-600 truncate max-w-40" title={pdfFile.fileName}>
            {pdfFile.fileName}
          </span>

          {/* 【FEAT-11】页面导航：翻页按钮 + 可输入页码回车跳转 */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage(currentPage - 1)}
              disabled={currentPage <= 0}
              className="p-1 border rounded disabled:opacity-50 hover:bg-gray-50"
              title="上一页"
            >
              <ChevronLeft size={14} />
            </button>
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={commitPageJump}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitPageJump()
              }}
              placeholder={`${currentPage + 1}/${pdfFile.pageCount}`}
              className="w-16 text-sm text-center border rounded py-0.5"
              title="输入页码后回车跳转"
            />
            <button
              onClick={() => setCurrentPage(currentPage + 1)}
              disabled={currentPage >= pdfFile.pageCount - 1}
              className="p-1 border rounded disabled:opacity-50 hover:bg-gray-50"
              title="下一页"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          {/* 缩放控制 */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setZoom(zoom - 0.1)}
              className="p-1 border rounded hover:bg-gray-50"
              title="缩小"
            >
              <Minus size={14} />
            </button>
            <span className="text-sm min-w-12 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom(zoom + 0.1)}
              className="p-1 border rounded hover:bg-gray-50"
              title="放大"
            >
              <Plus size={14} />
            </button>
          </div>

          {/* 【FEAT-11】适应宽度 / 适应页面快捷缩放 */}
          <div className="flex items-center gap-1">
            <button
              onClick={handleFitWidth}
              className="p-1 border rounded hover:bg-gray-50"
              title="适应宽度"
            >
              <Rows3 size={14} />
            </button>
            <button
              onClick={handleFitPage}
              className="p-1 border rounded hover:bg-gray-50"
              title="适应页面"
            >
              <Maximize2 size={14} />
            </button>
          </div>
        </div>
      )}

      {/* 右侧: 主题 / 快捷键 / 模板 / 重置 */}
      <div className="flex items-center gap-2 ml-auto">
        {/* 【FEAT-15】主题三态切换 */}
        <div className="relative" ref={themeMenuRef}>
          <button
            onClick={() => setShowThemeMenu((v) => !v)}
            className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors"
            title="切换主题"
          >
            {themeMode === 'dark' ? <Moon size={15} /> : themeMode === 'light' ? <Sun size={15} /> : <Monitor size={15} />}
          </button>
          {showThemeMenu && (
            <div className="absolute right-0 top-9 z-40 w-32 bg-white dark:bg-card border border-gray-200 dark:border-border rounded-lg shadow-lg py-1">
              {([
                { key: 'light', label: '亮色', icon: Sun },
                { key: 'dark', label: '暗色', icon: Moon },
                { key: 'system', label: '跟随系统', icon: Monitor },
              ] as { key: ThemeMode; label: string; icon: typeof Sun }[]).map((item) => (
                <button
                  key={item.key}
                  onClick={() => {
                    setThemeMode(item.key)
                    setShowThemeMenu(false)
                  }}
                  className={`w-full px-3 py-1.5 text-sm flex items-center gap-2 hover:bg-gray-50 dark:hover:bg-secondary ${
                    themeMode === item.key ? 'text-blue-600 dark:text-blue-400' : 'text-gray-700 dark:text-foreground'
                  }`}
                >
                  <item.icon size={14} /> {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {/* 【FEAT-15】快捷键速查（? 键也可触发） */}
        <button
          onClick={() => setShowShortcuts(true)}
          className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors"
          title={`${t('toolbar.shortcuts')} (?)`}
        >
          <Keyboard size={15} />
        </button>
        {/* 【FEAT-16】打开日志目录 */}
        <button
          onClick={handleOpenLogs}
          className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors"
          title="打开日志目录"
        >
          <FolderOpen size={15} />
        </button>
        {/* 【FEAT-23】签章台账 */}
        <button
          onClick={() => setShowAudit(true)}
          className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors"
          title={t('toolbar.audit')}
        >
          <History size={15} />
        </button>
        {/* 【FEAT-32】PDF 签章与台账核验 */}
        <button
          onClick={() => setShowVerify(true)}
          className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors text-emerald-600"
          title={t('toolbar.verify')}
        >
          <ShieldCheck size={15} />
        </button>
        {/* 【FEAT-40】客户端语言切换（中 / EN） */}
        <button
          onClick={toggleLang}
          className="px-2 py-1 text-xs font-medium border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors"
          title="切换界面语言 / Switch Language"
        >
          {t('toolbar.langSwitch')}
        </button>
        {/* 【FEAT-33】检查更新 */}
        <button
          onClick={() => void handleCheckUpdate()}
          disabled={checkingUpdate}
          className="p-1.5 border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors disabled:opacity-50"
          title={t('toolbar.updates')}
        >
          <RefreshCw size={15} className={checkingUpdate ? 'animate-spin' : ''} />
        </button>
        {pdfFile && (
          <>
            {/* 【FEAT-60】涂黑脱敏模式开关 */}
            <button
              onClick={() => setRedactionMode(!redactionMode)}
              className={`px-2.5 py-1.5 text-sm border rounded-md transition-colors flex items-center gap-1 ${
                redactionMode
                  ? 'bg-gray-900 text-white border-gray-900 dark:bg-amber-500 dark:border-amber-500 dark:text-black'
                  : 'hover:bg-gray-50 dark:hover:bg-secondary'
              }`}
              title="在页面上拖拽绘制涂黑/涂白敏感信息脱敏遮罩"
            >
              <EyeOff size={14} /> 脱敏{redactionCount > 0 ? ` (${redactionCount})` : ''}
            </button>
            {/* 【FEAT-26】自由文字批注章 */}
            <button
              onClick={() => setShowTextStamp(true)}
              className="px-2.5 py-1.5 text-sm border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center gap-1"
              title="插入自由文字批注章（双击可二次编辑）"
            >
              <Type size={14} /> {t('toolbar.textStamp')}
            </button>
            <button
              onClick={handleSaveTemplate}
              className="px-3 py-1.5 text-sm border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center gap-1"
            >
              <Save size={14} /> {t('toolbar.saveTemplate')}
            </button>
            <button
              onClick={handleReset}
              className="px-3 py-1.5 text-sm border border-red-300 text-red-600 rounded-md hover:bg-red-50 transition-colors flex items-center gap-1"
            >
              <RotateCcw size={14} /> {t('toolbar.reset')}
            </button>
          </>
        )}
      </div>

      <Suspense fallback={null}>
        {/* 【FEAT-12/13/14】导出选项弹窗 */}
        {showExportOptions && <ExportOptionsModal onClose={() => setShowExportOptions(false)} />}
        {/* 【FEAT-15】快捷键速查弹窗 */}
        {showShortcuts && <ShortcutsModal open={showShortcuts} onOpenChange={setShowShortcuts} />}
        {/* 【FEAT-23】签章台账弹窗 */}
        {showAudit && <AuditLedgerModal onClose={() => setShowAudit(false)} />}
        {/* 【FEAT-32】签章与台账一键核验器 */}
        {showVerify && <VerifyPdfModal onClose={() => setShowVerify(false)} />}
        {/* 【FEAT-26】自由文字批注章弹窗 */}
        {showTextStamp && (
          <TextStampModal
            onClose={() => setShowTextStamp(false)}
            onPlace={({ base64, width, height, spec }) => {
              const store = useStampStore.getState()
              const cfgId = generateId()
              store.addStampConfig({
                id: cfgId,
                name: dynamicStampName(spec),
                imageBase64: base64,
                mimeType: 'image/png',
                defaultWidth: width,
                defaultHeight: height,
                category: '文字',
                createdAt: Date.now(),
                dynamicSpec: spec,
                renderedAt: Date.now(),
              })
              const normW = 0.24
              const aspect = height / Math.max(1, width)
              const pageAspect =
                store.currentPageSizePt.widthPt / Math.max(1, store.currentPageSizePt.heightPt)
              const normH = Math.min(0.4, normW * aspect * pageAspect)
              store.placeStamp(store.currentPage, {
                stampConfigId: cfgId,
                position: {
                  x: (1 - normW) / 2,
                  y: (1 - normH) / 2,
                  width: normW,
                  height: normH,
                  rotation: 0,
                  pageIndex: store.currentPage,
                  opacity: 1,
                  blendMode: 'multiply',
                },
              })
            }}
          />
        )}
      </Suspense>
    </div>

    {/* 【FEAT-19】模板编辑横幅：更新原模板 / 另存为新模板 / 退出编辑 */}
    {editingTemplateId && (
      <div className="h-9 px-4 flex items-center gap-2 shrink-0 bg-emerald-50 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-900 text-xs">
        <span className="font-medium text-emerald-700 dark:text-emerald-400">
          正在编辑模板：{editingTemplate?.name || editingTemplateId}
        </span>
        {boundaryHint && (
          <span className="text-amber-600 dark:text-amber-400 truncate max-w-[420px]" title={boundaryHint}>
            · {boundaryHint}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => void handleUpdateTemplate()}
            className="px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 flex items-center gap-1"
            title="用当前画布布局覆盖原模板（ID 与默认标记不变）"
          >
            <Check size={12} /> {t('toolbar.updateTemplate')}
          </button>
          <button
            onClick={() => void handleSaveTemplateAsNew()}
            className="px-2 py-1 rounded border border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 flex items-center gap-1"
          >
            <CopyPlus size={12} /> 另存为新模板
          </button>
          <button
            onClick={() => {
              exitTemplateEdit()
              toast.info('已退出模板编辑（画布布局保留）')
            }}
            className="px-2 py-1 rounded border border-gray-300 dark:border-border text-gray-600 dark:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary flex items-center gap-1"
          >
            <X size={12} /> 退出编辑
          </button>
        </div>
      </div>
    )}
    </>
  )
}
