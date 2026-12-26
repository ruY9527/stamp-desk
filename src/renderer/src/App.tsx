/**
 * 应用主组件
 * 整合所有子模块，提供完整的PDF盖章工作流
 */

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileText, Clock, RotateCcw, Trash2, X } from 'lucide-react'
import { useStampStore } from './stores/useStampStore'
import { Toolbar } from './components/Toolbar'
import { TabBar } from './components/TabBar'
import { PdfPreview } from './components/PdfPreview'
import { StampPanel } from './components/StampPanel'
import { BatchPanel } from './components/BatchPanel'
import { ToastContainer, toast } from './components/Toast'
import { ConfirmDialogContainer, confirmDialog } from './components/ConfirmDialog'
import { PropertyBar } from './components/PropertyBar'
import { PageThumbnails } from './components/PageThumbnails'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { setAppLocale, useI18n } from './hooks/useI18n'
import { useTheme } from './hooks/useTheme'
import { openImagesAsPdf } from './utils/pageOps'
import type { RecentFileItem, WorkspaceDraft, SharedTemplatePackage, StampConfig, StampTemplate } from '@shared/index'

const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
)
const TemplateImportMapModal = lazy(() =>
  import('./components/TemplateImportMapModal').then((m) => ({ default: m.TemplateImportMapModal }))
)
const PdfComparePane = lazy(() =>
  import('./components/PdfComparePane').then((m) => ({ default: m.PdfComparePane }))
)

/**
 * 应用主组件
 * 布局: 顶部工具栏 + 左侧PDF预览 + 右侧印章面板
 */
export default function App() {
  const pdfFile = useStampStore((s) => s.pdfFile)
  const tabs = useStampStore((s) => s.tabs)
  const activeTabId = useStampStore((s) => s.activeTabId)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const crossPageStamps = useStampStore((s) => s.crossPageStamps)
  const watermark = useStampStore((s) => s.watermark)
  // BUG-05：用 ref 区分「初始化尚未加载」与「用户确实删空了印章库」
  const stampsLoadedRef = useRef(false)
  const draftInitRef = useRef(false)
  const [isDragging, setIsDragging] = useState(false)
  // 【FEAT-33】最近打开列表 & 未导出草稿恢复提示
  const [recentFiles, setRecentFiles] = useState<RecentFileItem[]>([])
  const [pendingDraft, setPendingDraft] = useState<WorkspaceDraft | null>(null)
  // 【FEAT-63】全局快捷命令面板（Ctrl/Cmd + K）与拖拽导入单模板分享包
  const [showCommandPalette, setShowCommandPalette] = useState(false)
  const [droppedTemplatePkg, setDroppedTemplatePkg] = useState<SharedTemplatePackage | null>(null)
  // 【FEAT-71】双文档并排对比模式
  const [compareMode, setCompareMode] = useState(false)
  const [compareTabId, setCompareTabId] = useState<string | null>(null)
  const { toggle: toggleLocale } = useI18n()
  const { mode: themeMode, setMode: setThemeMode } = useTheme()

  // 【FEAT-04】全局快捷键（撤销/重做/复制粘贴/删除/方向键微调）
  useKeyboardShortcuts()

  // 【FEAT-63】注册 Ctrl/Cmd + K 唤起全局快捷命令面板
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setShowCommandPalette((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // 初始化时加载模板列表和印章库
  useEffect(() => {
    window.electronAPI
      .listTemplates()
      .then((templates) => {
        useStampStore.getState().setTemplates(templates)
        const defaultTpl = templates.find((t) => t.isDefault)
        if (defaultTpl) {
          useStampStore.getState().setDefaultTemplateId(defaultTpl.id)
        }
      })
      .catch((err) => {
        console.error('加载模板列表失败:', err)
        toast.error('加载模板列表失败')
      })
    // 【FEAT-61】加载印章组合预设
    window.electronAPI
      .listStampGroups()
      .then((groups) => useStampStore.getState().setStampGroups(groups || []))
      .catch(() => {})
    window.electronAPI
      .loadStamps()
      .then((stamps) => {
        // BUG-05：即使返回空数组也要标记已加载，且同步到 store
        stampsLoadedRef.current = true
        useStampStore.getState().setStampConfigs(stamps || [])
        // 【FEAT-18】把动态日期章重绘为当天日期（主进程热文件夹复用该缓存图）
        useStampStore.getState().refreshDynamicStampImages()
      })
      .catch((err) => {
        console.error('加载印章库失败:', err)
        toast.error('加载本地印章库失败，为防止覆盖原数据，本次修改暂不自动写入磁盘')
      })
    // 【FEAT-33】加载最近打开列表与上次未导出草稿
    window.electronAPI
      .listRecentFiles()
      .then((list) => setRecentFiles(list || []))
      .catch(() => {})
    window.electronAPI
      .getTraySetting()
      .then((prefs) => {
        if (prefs?.locale) setAppLocale(prefs.locale, false)
      })
      .catch(() => {})
    window.electronAPI
      .loadDraft()
      .then((draft) => {
        if (draft) setPendingDraft(draft)
        draftInitRef.current = true
      })
      .catch(() => {
        draftInitRef.current = true
      })
    // 【FEAT-33】监听系统文件关联 / 命令行打开的 PDF
    const unsubOpen = window.electronAPI.onOpenExternalPdf((filePath) => {
      void openPdfFile(filePath)
    })
    return unsubOpen
  }, [])

  // 【FEAT-33/43】未导出布局变更防抖 2 秒自动保存多标签草稿；全部清空时主动删除旧草稿
  useEffect(() => {
    if (!draftInitRef.current) return
    const timer = setTimeout(() => {
      const state = useStampStore.getState()
      const allTabs = state.tabs
        .filter((t) => t.pdfFile && !t.pdfFile.filePath.startsWith('virtual:'))
        .map((t) =>
          t.id === state.activeTabId && state.pdfFile
            ? {
                pdfFilePath: state.pdfFile.filePath,
                pdfFileName: state.pdfFile.fileName,
                pageStamps: state.pageStamps,
                crossPageStamps: state.crossPageStamps,
                watermark: state.watermark,
              }
            : {
                pdfFilePath: t.pdfFile!.filePath,
                pdfFileName: t.pdfFile!.fileName,
                pageStamps: t.pageStamps,
                crossPageStamps: t.crossPageStamps,
                watermark: t.watermark,
              }
        )

      const hasTabWork = (t: {
        pageStamps: typeof pageStamps
        crossPageStamps: typeof crossPageStamps
        watermark: typeof watermark
      }) => {
        const count = Object.values(t.pageStamps || {}).reduce((acc, l) => acc + l.length, 0)
        return count > 0 || (t.crossPageStamps?.length || 0) > 0 || Boolean(t.watermark?.enabled)
      }

      const dirtyTabs = allTabs.filter(hasTabWork)
      if (dirtyTabs.length === 0) {
        // 仅在用户已有打开文档并清空所有布局时清掉磁盘草稿（空启动态有 pendingDraft 不误清）
        if (state.pdfFile || state.tabs.length > 0) {
          void window.electronAPI.clearDraft()
        }
        return
      }

      const activeTabDraft =
        state.pdfFile && !state.pdfFile.filePath.startsWith('virtual:')
          ? dirtyTabs.find((t) => t.pdfFilePath === state.pdfFile!.filePath) || dirtyTabs[0]
          : dirtyTabs[0]

      void window.electronAPI.saveDraft({
        pdfFilePath: activeTabDraft.pdfFilePath,
        pdfFileName: activeTabDraft.pdfFileName,
        pageStamps: activeTabDraft.pageStamps,
        crossPageStamps: activeTabDraft.crossPageStamps,
        watermark: activeTabDraft.watermark,
        tabs: allTabs,
        activeFilePath: activeTabDraft.pdfFilePath,
        savedAt: Date.now(),
      })
    }, 2000)
    return () => clearTimeout(timer)
  }, [pdfFile, tabs, activeTabId, pageStamps, crossPageStamps, watermark])

  // 印章库变化时自动保存：仅在初始化加载完成后写入，避免空库被旧值覆盖
  useEffect(() => {
    if (stampsLoadedRef.current) {
      window.electronAPI.saveStamps(stampConfigs)
    }
  }, [stampConfigs])

  /** BUG-12：统一的 PDF 打开逻辑，返回是否成功；使用主进程返回的真实 fileSize；同步记录最近打开 */
  const openPdfFile = async (filePath: string, fileName?: string): Promise<boolean> => {
    try {
      const { buffer, pageCount, fileSize } = await window.electronAPI.readPdf(filePath)
      const resolvedName = fileName || filePath.split(/[/\\]/).pop() || 'document.pdf'
      useStampStore.getState().openDocumentTab(
        {
          filePath,
          fileName: resolvedName,
          pageCount,
          fileSize, // BUG-12：使用真实字节数而非硬编码 0
        },
        buffer
      )
      const updated = await window.electronAPI.addRecentFile({
        filePath,
        fileName: resolvedName,
        pageCount,
        fileSize,
      })
      setRecentFiles(updated)
      return true
    } catch (err) {
      console.error('读取PDF失败:', err)
      toast.error('读取PDF失败：' + (err instanceof Error ? err.message : '未知错误'))
      return false
    }
  }

  /** 【FEAT-33/43】一键恢复上次未导出的工作区草稿（仅对成功打开的标签写回印章，防止串台） */
  const handleRestoreDraft = async () => {
    if (!pendingDraft) return
    const draft = pendingDraft
    setPendingDraft(null)
    if (draft.tabs && draft.tabs.length > 0) {
      let restored = 0
      for (const tabDraft of draft.tabs) {
        const opened = await openPdfFile(tabDraft.pdfFilePath, tabDraft.pdfFileName)
        if (!opened) continue
        useStampStore.setState({
          pageStamps: tabDraft.pageStamps || {},
          crossPageStamps: tabDraft.crossPageStamps || [],
          watermark: tabDraft.watermark || useStampStore.getState().watermark,
        })
        restored++
      }
      if (restored === 0) {
        toast.error('草稿中的 PDF 文件均无法打开，恢复失败')
        return
      }
      if (draft.activeFilePath) {
        const target = useStampStore
          .getState()
          .tabs.find((t) => t.filePath === draft.activeFilePath)
        if (target) useStampStore.getState().switchTab(target.id)
      }
      toast.success(`已恢复 ${restored} 个草稿标签页`)
      return
    }
    const opened = await openPdfFile(draft.pdfFilePath, draft.pdfFileName)
    if (!opened) {
      toast.error(`草稿文件不可用：${draft.pdfFileName}`)
      return
    }
    useStampStore.setState({
      pageStamps: draft.pageStamps || {},
      crossPageStamps: draft.crossPageStamps || [],
      watermark: draft.watermark || useStampStore.getState().watermark,
    })
    toast.success(`已恢复草稿：${draft.pdfFileName}`)
  }

  /** BUG-12：拖拽打开 PDF（支持多选 PDF 逐一新建标签页）
   *  【FEAT-21】拖入的全部是图片时，确认排版模式后自动转 PDF 载入
   */
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const files = Array.from(e.dataTransfer.files)
    // 【FEAT-63】拖入 .sdtemplate.json 单模板分享包直接唤起导入映射弹窗
    const tplFile = files.find((f) => f.name.toLowerCase().endsWith('.sdtemplate.json'))
    if (tplFile) {
      const fp = window.electronAPI.getPathForFile(tplFile)
      if (fp) {
        try {
          const res = await window.electronAPI.importTemplateShare(fp)
          if (res) setDroppedTemplatePkg(res.pkg)
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '模板分享包解析失败')
        }
      }
      return
    }
    const pdfEntries = files.filter((f) => f.name.toLowerCase().endsWith('.pdf'))
    if (pdfEntries.length > 0) {
      for (const entry of pdfEntries) {
        // Electron 33+ 需要使用 webUtils 获取文件路径
        const filePath = window.electronAPI.getPathForFile(entry)
        if (filePath) {
          await openPdfFile(filePath, entry.name)
        }
      }
      return
    }

    // 【FEAT-21】全为图片 → 询问 A4 适配 或 原始尺寸
    const imagePattern = /\.(png|jpe?g|webp|bmp)$/i
    if (files.length > 0 && files.every((f) => imagePattern.test(f.name))) {
      const paths = files
        .map((f) => window.electronAPI.getPathForFile(f))
        .filter((p): p is string => !!p)
      if (paths.length === 0) return
      const useA4 = await confirmDialog({
        title: '图片转 PDF',
        message: `检测到 ${paths.length} 张图片。选择「A4 适配」会自动排版到标准 A4 页面（推荐打印）；选择「原始尺寸」则按图片像素尺寸建立页面。`,
        confirmText: 'A4 适配',
        cancelText: '原始尺寸',
      })
      try {
        await openImagesAsPdf(paths, useA4 ? 'a4-fit' : 'image-size')
        toast.success(`已把 ${paths.length} 张图片转为 PDF，可直接盖章`)
      } catch (err) {
        toast.error('图片转 PDF 失败：' + (err instanceof Error ? err.message : '未知错误'))
      }
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    // 只有离开整个主容器时才取消高亮
    if (e.currentTarget.contains(e.relatedTarget as Node)) return
    setIsDragging(false)
  }

  return (
    <div
      className="h-screen flex flex-col bg-gray-50 dark:bg-background relative"
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      {/* 顶部工具栏 */}
      <Toolbar />

      {/* 【FEAT-37/38/71】多标签页、并排对比与跨文档布局复制栏 */}
      <TabBar
        onOpenNewPdf={async (fp, fn) => { await openPdfFile(fp, fn) }}
        compareMode={compareMode && tabs.length >= 2}
        onToggleCompare={() => setCompareMode((v) => !v)}
      />

      {/* 【FEAT-33】未导出草稿自动恢复提示横幅 */}
      {pendingDraft && !pdfFile && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between text-xs">
          <span className="text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
            <RotateCcw size={13} />
            检测到上次未导出的盖章草稿：<strong>{pendingDraft.pdfFileName}</strong>（
            {Object.values(pendingDraft.pageStamps || {}).reduce((a, b) => a + b.length, 0)} 枚印章，保存于{' '}
            {new Date(pendingDraft.savedAt).toLocaleString()}）
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void handleRestoreDraft()}
              className="px-2.5 py-1 rounded bg-amber-600 text-white hover:bg-amber-700"
            >
              立即恢复
            </button>
            <button
              onClick={() => {
                setPendingDraft(null)
                void window.electronAPI.clearDraft()
              }}
              className="p-1 text-amber-700 dark:text-amber-400 hover:bg-amber-100 rounded"
              title="忽略并清除草稿"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* 主内容区域 */}
      <div className="flex-1 flex overflow-hidden">
        {/* 左侧: PDF预览区（【FEAT-11】含缩略图侧栏） */}
        <div className="flex-1 flex flex-col min-w-0">
          {pdfFile ? (
            <>
              {/* 【FEAT-02/04】选中印章时的属性栏（mm 尺寸/透明度/旋转/复制多页） */}
              <PropertyBar />
              <div className="flex-1 flex overflow-hidden min-h-0">
                {/* 【FEAT-11】缩略图侧栏 + 主预览 + 【FEAT-71】并排对比窗格 */}
                <PageThumbnails />
                <div className="flex-1 min-w-0 flex overflow-hidden">
                  <div className="flex-1 min-w-0 flex flex-col">
                    <PdfPreview />
                  </div>
                  {compareMode && tabs.length >= 2 && (
                    <Suspense fallback={null}>
                      <PdfComparePane
                        compareTabId={compareTabId}
                        onSelectCompareTab={setCompareTabId}
                        onClose={() => setCompareMode(false)}
                      />
                    </Suspense>
                  )}
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              onOpen={openPdfFile}
              recentFiles={recentFiles}
              onClearRecent={async () => {
                await window.electronAPI.clearRecentFiles()
                setRecentFiles([])
              }}
            />
          )}
        </div>

        {/* 右侧: 印章面板 */}
        <div className="w-80 border-l border-gray-200 dark:border-border bg-white dark:bg-card flex flex-col">
          <StampPanel />
        </div>
      </div>

      {/* 批量处理面板 (底部) */}
      <BatchPanel />

      {/* BUG-12：拖拽高亮遮罩，覆盖整个窗口提示可替换 PDF */}
      {isDragging && (
        <div className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center bg-blue-500/10 border-4 border-dashed border-blue-500">
          <div className="bg-white/90 dark:bg-card/90 px-6 py-3 rounded-xl text-blue-600 font-semibold shadow-lg">
            松开以打开 PDF、图片转 PDF 或导入 .sdtemplate.json 模板包
          </div>
        </div>
      )}

      {/* 【FEAT-63】全局快捷命令面板 & 拖拽模板分享包导入弹窗 */}
      <Suspense fallback={null}>
        {showCommandPalette && (
          <CommandPalette
            onClose={() => setShowCommandPalette(false)}
            onOpenPdf={async () => {
              const paths = await window.electronAPI.selectPdf()
              if (paths && paths.length > 0) {
                for (const p of paths) await openPdfFile(p)
              }
            }}
            onToggleTheme={() => setThemeMode(themeMode === 'dark' ? 'light' : 'dark')}
            onToggleLocale={toggleLocale}
          />
        )}
        {droppedTemplatePkg && (
          <TemplateImportMapModal
            pkg={droppedTemplatePkg}
            localStamps={stampConfigs}
            existingTemplates={useStampStore.getState().templates}
            onClose={() => setDroppedTemplatePkg(null)}
            onConfirmImport={async (payload: { newStamps: StampConfig[]; template: StampTemplate }) => {
              try {
                if (payload.newStamps.length > 0) {
                  const nextStamps = [...useStampStore.getState().stampConfigs, ...payload.newStamps]
                  useStampStore.getState().setStampConfigs(nextStamps)
                  await window.electronAPI.saveStamps(nextStamps)
                }
                await window.electronAPI.saveTemplate(payload.template)
                const latest = await window.electronAPI.listTemplates()
                useStampStore.getState().setTemplates(latest)
                setDroppedTemplatePkg(null)
                toast.success(`已导入模板「${payload.template.name}」`)
              } catch (err) {
                toast.error('保存导入模板失败：' + (err instanceof Error ? err.message : '未知错误'))
              }
            }}
          />
        )}
      </Suspense>

      {/* BUG-14：非阻塞 UI 容器，替代原生 alert/confirm */}
      <ToastContainer />
      <ConfirmDialogContainer />
    </div>
  )
}

/**
 * 空状态组件 - 未加载PDF时显示
 */
function EmptyState({
  onOpen,
  recentFiles,
  onClearRecent,
}: {
  onOpen: (filePath: string, fileName?: string) => Promise<unknown>
  recentFiles: RecentFileItem[]
  onClearRecent: () => Promise<void>
}) {
  const handleClick = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (filePaths && filePaths.length > 0) {
      await onOpen(filePaths[0])
    }
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 gap-6 overflow-auto">
      <div
        className="text-center p-10 border-2 border-dashed border-gray-300 dark:border-border rounded-2xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-950/20 transition-all max-w-md w-full"
        onClick={handleClick}
      >
        <div className="mb-4 flex justify-center"><FileText size={64} strokeWidth={1.2} className="text-blue-400" /></div>
        <h2 className="text-xl font-semibold text-gray-700 dark:text-foreground mb-2">
          拖拽PDF或图片到此处
        </h2>
        <p className="text-gray-500 dark:text-muted-foreground mb-4 text-sm">
          或点击选择PDF文件开始盖章
        </p>
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-blue-500 text-white rounded-lg text-sm font-medium">
          选择PDF文件
        </div>
      </div>

      {/* 【FEAT-33】最近打开文档列表 */}
      {recentFiles.length > 0 && (
        <div className="w-full max-w-md bg-white dark:bg-card border border-gray-200 dark:border-border rounded-xl p-3 shadow-sm">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-medium text-gray-600 dark:text-muted-foreground flex items-center gap-1">
              <Clock size={13} /> 最近打开
            </span>
            <button
              onClick={() => void onClearRecent()}
              className="text-[11px] text-gray-400 hover:text-red-500 flex items-center gap-0.5"
            >
              <Trash2 size={11} /> 清空
            </button>
          </div>
          <div className="space-y-1 max-h-44 overflow-auto">
            {recentFiles.map((item) => (
              <button
                key={item.filePath}
                onClick={() => void onOpen(item.filePath, item.fileName)}
                className="w-full text-left px-2 py-1.5 rounded hover:bg-gray-50 dark:hover:bg-secondary flex items-center justify-between gap-2 text-xs transition-colors"
                title={item.filePath}
              >
                <span className="truncate font-medium text-gray-700 dark:text-foreground">
                  {item.fileName}
                </span>
                <span className="text-[11px] text-gray-400 shrink-0">
                  {item.pageCount} 页
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
