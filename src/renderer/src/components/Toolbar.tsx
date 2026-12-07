/**
 * 工具栏组件
 * 提供PDF选择、缩放、页面导航、模板管理等功能
 */

import { useEffect, useState } from 'react'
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
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath } from '../utils/file'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { resolvePageRule } from '../../../core/pageRules'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import { ExportOptionsModal } from './ExportOptionsModal'
import { ShortcutsModal } from './ShortcutsModal'
import { useTheme } from '../hooks/useTheme'
import type { ThemeMode } from '../hooks/useTheme'
import type {
  StampPosition,
  PageStamp,
  CrossPageStampConfig,
  CrossPageStampInput,
  StampItem,
  WatermarkConfig,
} from '@shared/index'

/** 从 store 状态解析出跨进程印章参数（普通章 + 骑缝章），供导出与批量共用 */
export function resolveStampsForExport(): {
  stamps: StampItem[]
  crossPageStamps: CrossPageStampInput[]
} {
  const state = useStampStore.getState()
  const { pageStamps, stampConfigs, crossPageStamps } = state
  const stamps: StampItem[] = []

  for (const stampsOfPage of Object.values(pageStamps)) {
    for (const stamp of stampsOfPage) {
      const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
      if (config) {
        stamps.push({ imageBase64: config.imageBase64, position: stamp.position })
      }
    }
  }

  // BUG-01：骑缝章配置一并转换为跨进程输入
  const crossPageInputs: CrossPageStampInput[] = []
  for (const cps of crossPageStamps) {
    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
    if (config) {
      crossPageInputs.push({
        imageBase64: config.imageBase64,
        side: cps.side,
        heightPercent: cps.heightPercent,
        topPercent: cps.topPercent,
        // 【FEAT-01】页码范围与透明度一并导出
        opacity: cps.opacity,
        pageRangeMode: cps.pageRangeMode,
        startPage: cps.startPage,
        endPage: cps.endPage,
      })
    }
  }

  return { stamps, crossPageStamps: crossPageInputs }
}

/** 把模板中的印章/骑缝章/水印解析为跨进程参数（批量任务使用，支持 pageRule 展开） */
export function resolveTemplateForExport(
  template: {
    stamps: Array<Pick<PageStamp, 'stampConfigId' | 'position' | 'pageRule'>>
    crossPageStamps?: CrossPageStampConfig[]
    watermark?: WatermarkConfig
  },
  pageCount?: number
): { stamps: StampItem[]; crossPageStamps: CrossPageStampInput[]; watermark?: WatermarkConfig } {
  const stampConfigs = useStampStore.getState().stampConfigs
  const stamps: StampItem[] = []
  for (const stamp of template.stamps) {
    const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
    if (!config) continue
    if (stamp.pageRule && pageCount && pageCount > 0) {
      for (const pageIndex of resolvePageRule(stamp.pageRule, pageCount)) {
        stamps.push({
          imageBase64: config.imageBase64,
          position: { ...stamp.position, pageIndex },
        })
      }
    } else {
      stamps.push({ imageBase64: config.imageBase64, position: stamp.position })
    }
  }
  const crossPageStamps: CrossPageStampInput[] = []
  for (const cps of template.crossPageStamps || []) {
    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
    if (config) {
      crossPageStamps.push({
        imageBase64: config.imageBase64,
        side: cps.side,
        heightPercent: cps.heightPercent,
        topPercent: cps.topPercent,
        // 【FEAT-01】页码范围与透明度一并导出
        opacity: cps.opacity,
        pageRangeMode: cps.pageRangeMode,
        startPage: cps.startPage,
        endPage: cps.endPage,
      })
    }
  }
  const watermark =
    template.watermark?.enabled && template.watermark.text.trim()
      ? {
          ...template.watermark,
          tileImageBase64: template.watermark.tileImageBase64 || renderWatermarkTile(template.watermark),
        }
      : undefined
  return { stamps, crossPageStamps, watermark }
}

export function Toolbar() {
  const pdfFile = useStampStore((s) => s.pdfFile)
  const currentPage = useStampStore((s) => s.currentPage)
  const zoom = useStampStore((s) => s.zoom)
  const setCurrentPage = useStampStore((s) => s.setCurrentPage)
  const setZoom = useStampStore((s) => s.setZoom)
  const setPdfFile = useStampStore((s) => s.setPdfFile)
  const setPdfBuffer = useStampStore((s) => s.setPdfBuffer)
  const resetWorkspace = useStampStore((s) => s.resetWorkspace)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const previewViewport = useStampStore((s) => s.previewViewport)

  // 【FEAT-11】页码输入框临时值（回车跳转到指定页）
  const [pageInput, setPageInput] = useState('')
  // 【FEAT-12/13/14】导出选项弹窗（扁平化/水印/签名）
  const [showExportOptions, setShowExportOptions] = useState(false)
  // 【FEAT-15】暗黑模式 + 快捷键速查
  const { mode: themeMode, setMode: setThemeMode } = useTheme()
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showThemeMenu, setShowThemeMenu] = useState(false)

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

  /** 选择PDF文件：使用主进程返回的真实 fileSize（BUG-12） */
  const handleSelectPdf = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (filePaths && filePaths.length > 0) {
      try {
        const { buffer, pageCount, fileSize } = await window.electronAPI.readPdf(filePaths[0])
        setPdfBuffer(buffer)
        setPdfFile({
          filePath: filePaths[0],
          fileName: filePaths[0].split(/[/\\]/).pop() || 'document.pdf',
          pageCount,
          fileSize,
        })
      } catch (err) {
        console.error('读取PDF失败:', err)
        toast.error('读取PDF失败：' + (err instanceof Error ? err.message : '未知错误'))
      }
    }
  }

  /**
   * 打开导出选项弹窗（FEAT-12/13/14）
   * 完整的盖章→水印→扁平化→签名→保存流水线在 ExportOptionsModal 中执行。
   */
  const handleExport = () => {
    if (!pdfFile) return
    const { stamps, crossPageStamps } = resolveStampsForExport()
    const watermark = useStampStore.getState().watermark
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

  /** 保存当前配置为模板 */
  const handleSaveTemplate = async () => {
    const template = useStampStore.getState().saveAsTemplate('模板_' + new Date().toLocaleDateString())
    const success = await window.electronAPI.saveTemplate(template)
    if (success) {
      const templates = await window.electronAPI.listTemplates()
      useStampStore.getState().setTemplates(templates)
      toast.success('模板保存成功')
    } else {
      toast.error('模板保存失败')
    }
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
    <div className="h-12 bg-white dark:bg-card border-b border-gray-200 dark:border-border flex items-center px-4 gap-3 shrink-0">
      {/* 左侧: 文件操作 */}
      <div className="flex items-center gap-2">
        <button
          onClick={handleSelectPdf}
          className="px-3 py-1.5 bg-blue-500 text-white text-sm rounded-md hover:bg-blue-600 transition-colors flex items-center gap-1"
        >
          <FilePlus2 size={15} /> 打开PDF
        </button>
        {pdfFile && (
          <button
            onClick={handleExport}
            className="px-3 py-1.5 bg-green-500 text-white text-sm rounded-md hover:bg-green-600 transition-colors flex items-center gap-1"
          >
            <FileDown size={15} /> 导出PDF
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
        <div className="relative">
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
          title="快捷键速查 (?)"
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
        {pdfFile && (
          <>
            <button
              onClick={handleSaveTemplate}
              className="px-3 py-1.5 text-sm border rounded-md hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center gap-1"
            >
              <Save size={14} /> 保存模板
            </button>
            <button
              onClick={handleReset}
              className="px-3 py-1.5 text-sm border border-red-300 text-red-600 rounded-md hover:bg-red-50 transition-colors flex items-center gap-1"
            >
              <RotateCcw size={14} /> 重置
            </button>
          </>
        )}
      </div>

      {/* 【FEAT-12/13/14】导出选项弹窗 */}
      {showExportOptions && <ExportOptionsModal onClose={() => setShowExportOptions(false)} />}
      {/* 【FEAT-15】快捷键速查弹窗 */}
      <ShortcutsModal open={showShortcuts} onOpenChange={setShowShortcuts} />
    </div>
  )
}
