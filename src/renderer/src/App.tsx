/**
 * 应用主组件
 * 整合所有子模块，提供完整的PDF盖章工作流
 */

import { useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { useStampStore } from './stores/useStampStore'
import { Toolbar } from './components/Toolbar'
import { PdfPreview } from './components/PdfPreview'
import { StampPanel } from './components/StampPanel'
import { BatchPanel } from './components/BatchPanel'
import { ToastContainer, toast } from './components/Toast'
import { ConfirmDialogContainer } from './components/ConfirmDialog'
import { PropertyBar } from './components/PropertyBar'
import { PageThumbnails } from './components/PageThumbnails'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'

/**
 * 应用主组件
 * 布局: 顶部工具栏 + 左侧PDF预览 + 右侧印章面板
 */
export default function App() {
  const pdfFile = useStampStore((s) => s.pdfFile)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  // BUG-05：用 ref 区分「初始化尚未加载」与「用户确实删空了印章库」
  const stampsLoadedRef = useRef(false)
  const [isDragging, setIsDragging] = useState(false)

  // 【FEAT-04】全局快捷键（撤销/重做/复制粘贴/删除/方向键微调）
  useKeyboardShortcuts()

  // 初始化时加载模板列表和印章库
  useEffect(() => {
    window.electronAPI.listTemplates().then((templates) => {
      useStampStore.getState().setTemplates(templates)
      const defaultTpl = templates.find((t) => t.isDefault)
      if (defaultTpl) {
        useStampStore.getState().setDefaultTemplateId(defaultTpl.id)
      }
    })
    window.electronAPI.loadStamps().then((stamps) => {
      // BUG-05：即使返回空数组也要标记已加载，且同步到 store
      stampsLoadedRef.current = true
      useStampStore.getState().setStampConfigs(stamps || [])
    })
  }, [])

  // 印章库变化时自动保存：仅在初始化加载完成后写入，避免空库被旧值覆盖
  useEffect(() => {
    if (stampsLoadedRef.current) {
      window.electronAPI.saveStamps(stampConfigs)
    }
  }, [stampConfigs])

  /** BUG-12：统一的 PDF 打开逻辑，使用主进程返回的真实 fileSize */
  const openPdfFile = async (filePath: string, fileName?: string) => {
    try {
      const { buffer, pageCount, fileSize } = await window.electronAPI.readPdf(filePath)
      useStampStore.getState().setPdfBuffer(buffer)
      useStampStore.getState().setPdfFile({
        filePath,
        fileName: fileName || filePath.split(/[/\\]/).pop() || 'document.pdf',
        pageCount,
        fileSize, // BUG-12：使用真实字节数而非硬编码 0
      })
    } catch (err) {
      console.error('读取PDF失败:', err)
      toast.error('读取PDF失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** BUG-12：拖拽替换已打开的 PDF —— 处理函数提升到主容器 */
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const files = Array.from(e.dataTransfer.files)
    const pdfFileEntry = files.find((f) => f.name.toLowerCase().endsWith('.pdf'))
    if (pdfFileEntry) {
      // Electron 33+ 需要使用 webUtils 获取文件路径
      const filePath = window.electronAPI.getPathForFile(pdfFileEntry)
      if (filePath) {
        await openPdfFile(filePath, pdfFileEntry.name)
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

      {/* 主内容区域 */}
      <div className="flex-1 flex overflow-hidden">
        {/* 左侧: PDF预览区（【FEAT-11】含缩略图侧栏） */}
        <div className="flex-1 flex flex-col min-w-0">
          {pdfFile ? (
            <>
              {/* 【FEAT-02/04】选中印章时的属性栏（mm 尺寸/透明度/旋转/复制多页） */}
              <PropertyBar />
              <div className="flex-1 flex overflow-hidden min-h-0">
                {/* 【FEAT-11】缩略图侧栏 + 主预览 */}
                <PageThumbnails />
                <div className="flex-1 min-w-0 flex flex-col">
                  <PdfPreview />
                </div>
              </div>
            </>
          ) : (
            <EmptyState onOpen={openPdfFile} />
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
            松开以打开 / 替换 PDF
          </div>
        </div>
      )}

      {/* BUG-14：非阻塞 UI 容器，替代原生 alert/confirm */}
      <ToastContainer />
      <ConfirmDialogContainer />
    </div>
  )
}

/**
 * 空状态组件 - 未加载PDF时显示
 */
function EmptyState({ onOpen }: { onOpen: (filePath: string, fileName?: string) => Promise<void> }) {
  const handleClick = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (filePaths && filePaths.length > 0) {
      await onOpen(filePaths[0])
    }
  }

  return (
    <div className="flex-1 flex items-center justify-center">
      <div
        className="text-center p-12 border-2 border-dashed border-gray-300 rounded-2xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/50 transition-all max-w-md"
        onClick={handleClick}
      >
        <div className="mb-4 flex justify-center"><FileText size={72} strokeWidth={1.2} className="text-blue-400" /></div>
        <h2 className="text-xl font-semibold text-gray-700 mb-2">
          拖拽PDF文件到此处
        </h2>
        <p className="text-gray-500 mb-4">
          或点击选择PDF文件开始盖章
        </p>
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-blue-500 text-white rounded-lg text-sm font-medium">
          选择PDF文件
        </div>
      </div>
    </div>
  )
}
