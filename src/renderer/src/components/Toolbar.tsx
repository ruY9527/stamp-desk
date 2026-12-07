/**
 * 工具栏组件
 * 提供PDF选择、缩放、页面导航、模板管理等功能
 */

import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath } from '../utils/file'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import type {
  StampPosition,
  CrossPageStampConfig,
  CrossPageStampInput,
  StampItem,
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
      })
    }
  }

  return { stamps, crossPageStamps: crossPageInputs }
}

/** 把模板中的印章/骑缝章解析为跨进程参数（批量任务使用） */
export function resolveTemplateForExport(template: {
  stamps: Array<{ stampConfigId: string; position: StampPosition }>
  crossPageStamps?: CrossPageStampConfig[]
}): { stamps: StampItem[]; crossPageStamps: CrossPageStampInput[] } {
  const stampConfigs = useStampStore.getState().stampConfigs
  const stamps: StampItem[] = []
  for (const stamp of template.stamps) {
    const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
    if (config) stamps.push({ imageBase64: config.imageBase64, position: stamp.position })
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
      })
    }
  }
  return { stamps, crossPageStamps }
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

  /** 导出盖章后的PDF（BUG-01 骑缝章 / BUG-06 安全文件名 / BUG-14 Toast） */
  const handleExport = async () => {
    if (!pdfFile) return

    const { stamps, crossPageStamps } = resolveStampsForExport()

    if (stamps.length === 0 && crossPageStamps.length === 0) {
      toast.warning('请先放置印章或添加骑缝章')
      return
    }

    try {
      // 传文件路径给主进程，避免 ArrayBuffer 跨 IPC 传输 detach
      const result = await window.electronAPI.stampPdf({
        filePath: pdfFile.filePath,
        stamps,
        crossPageStamps,
      })

      // BUG-06：用 buildStampedFilePath 正确处理大写 .PDF 与路径含 .pdf 的情况
      const stampedPath = buildStampedFilePath(pdfFile.filePath)
      const defaultName = stampedPath.split(/[/\\]/).pop() || 'output.pdf'
      const saved = await window.electronAPI.saveFile(result, defaultName)
      if (saved) {
        toast.success('导出成功：' + saved.split(/[/\\]/).pop())
      }
    } catch (err) {
      console.error('导出失败:', err)
      toast.error('导出失败：' + (err instanceof Error ? err.message : '未知错误'))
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
    <div className="h-12 bg-white border-b border-gray-200 flex items-center px-4 gap-3 shrink-0">
      {/* 左侧: 文件操作 */}
      <div className="flex items-center gap-2">
        <button
          onClick={handleSelectPdf}
          className="px-3 py-1.5 bg-blue-500 text-white text-sm rounded-md hover:bg-blue-600 transition-colors"
        >
          打开PDF
        </button>
        {pdfFile && (
          <button
            onClick={handleExport}
            className="px-3 py-1.5 bg-green-500 text-white text-sm rounded-md hover:bg-green-600 transition-colors"
          >
            导出PDF
          </button>
        )}
      </div>

      {/* 中间: 文件信息 */}
      {pdfFile && (
        <div className="flex items-center gap-4 flex-1 justify-center">
          <span className="text-sm text-gray-600 truncate max-w-48" title={pdfFile.fileName}>
            {pdfFile.fileName}
          </span>

          {/* 页面导航 */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage(currentPage - 1)}
              disabled={currentPage <= 0}
              className="px-2 py-1 text-sm border rounded disabled:opacity-50 hover:bg-gray-50"
            >
              ‹
            </button>
            <span className="text-sm min-w-16 text-center">
              {currentPage + 1} / {pdfFile.pageCount}
            </span>
            <button
              onClick={() => setCurrentPage(currentPage + 1)}
              disabled={currentPage >= pdfFile.pageCount - 1}
              className="px-2 py-1 text-sm border rounded disabled:opacity-50 hover:bg-gray-50"
            >
              ›
            </button>
          </div>

          {/* 缩放控制 */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setZoom(zoom - 0.1)}
              className="px-2 py-1 text-sm border rounded hover:bg-gray-50"
            >
              −
            </button>
            <span className="text-sm min-w-12 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom(zoom + 0.1)}
              className="px-2 py-1 text-sm border rounded hover:bg-gray-50"
            >
              +
            </button>
          </div>
        </div>
      )}

      {/* 右侧: 模板和重置 */}
      <div className="flex items-center gap-2 ml-auto">
        {pdfFile && (
          <>
            <button
              onClick={handleSaveTemplate}
              className="px-3 py-1.5 text-sm border rounded-md hover:bg-gray-50 transition-colors"
            >
              保存模板
            </button>
            <button
              onClick={handleReset}
              className="px-3 py-1.5 text-sm border border-red-300 text-red-600 rounded-md hover:bg-red-50 transition-colors"
            >
              重置
            </button>
          </>
        )}
      </div>
    </div>
  )
}
