/**
 * 批量处理面板组件
 * 支持批量导入PDF文件，按模板或当前印章批量盖章
 */

import { useState, useEffect } from 'react'
import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath, generateId } from '../utils/file'
import { toast } from './Toast'
import { resolveStampsForExport, resolveTemplateForExport } from './Toolbar'
import type {
  BatchTask,
  StampPosition,
  PageStamp,
  CrossPageStampInput,
  StampItem,
} from '@shared/index'

export function BatchPanel() {
  const batchTasks = useStampStore((s) => s.batchTasks)
  const addBatchTask = useStampStore((s) => s.addBatchTask)
  const updateBatchTask = useStampStore((s) => s.updateBatchTask)
  const clearBatchTasks = useStampStore((s) => s.clearBatchTasks)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const templates = useStampStore((s) => s.templates)
  const defaultTemplateId = useStampStore((s) => s.defaultTemplateId)

  const [expanded, setExpanded] = useState(false)
  const [processing, setProcessing] = useState(false)

  // 监听批量处理进度
  useEffect(() => {
    const unsubscribe = window.electronAPI.onBatchProgress((progress) => {
      updateBatchTask(progress.taskId, {
        progress: progress.progress,
        status: progress.status as BatchTask['status'],
        outputPath: progress.outputPath,
        error: progress.error,
      })
    })
    return unsubscribe
  }, [updateBatchTask])

  /** 获取应该自动关联的模板ID */
  const getAutoTemplateId = (): string | undefined => {
    if (defaultTemplateId) return defaultTemplateId
    if (templates.length === 1) return templates[0].id
    return undefined
  }

  /** 将 PageStamp[] 转换为导出用的印章参数 */
  const resolveStamps = (stamps: PageStamp[]): StampItem[] => {
    const result: StampItem[] = []
    for (const stamp of stamps) {
      const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
      if (config) {
        result.push({ imageBase64: config.imageBase64, position: stamp.position })
      }
    }
    return result
  }

  /** 从当前工作区取出印章 + 骑缝章（BUG-01） */
  const getCurrentStamps = (): { stamps: StampItem[]; crossPageStamps: CrossPageStampInput[] } => {
    const allStamps: PageStamp[] = Object.values(pageStamps).flat()
    return {
      stamps: resolveStamps(allStamps),
      crossPageStamps: resolveStampsForExport().crossPageStamps,
    }
  }

  /** 添加批量任务(选择多个PDF)：BUG-09 改用 getPdfMeta，不传完整 Buffer */
  const handleAddTasks = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (!filePaths) return

    const autoTemplateId = getAutoTemplateId()

    for (const filePath of filePaths) {
      try {
        // BUG-09：仅取轻量元数据，避免把完整 Buffer 跨进程传输造成 OOM
        const { pageCount, fileSize } = await window.electronAPI.getPdfMeta(filePath)
        addBatchTask({
          id: generateId(),
          pdfFile: {
            filePath,
            fileName: filePath.split(/[/\\]/).pop() || 'document.pdf',
            pageCount,
            fileSize, // BUG-12：真实文件大小
          },
          status: 'pending',
          progress: 0,
          templateId: autoTemplateId,
        })
      } catch (err) {
        console.error('读取PDF元数据失败:', filePath, err)
        toast.error('读取 PDF 失败：' + (filePath.split(/[/\\]/).pop() || ''))
      }
    }
    setExpanded(true)
  }

  /** 修改任务关联的模板 */
  const handleChangeTemplate = (taskId: string, templateId: string) => {
    updateBatchTask(taskId, { templateId: templateId || undefined })
  }

  /** 开始批量处理：BUG-01 骑缝章随任务传递 */
  const handleStartBatch = async () => {
    const pendingTasks = batchTasks.filter((t) => t.status === 'pending')
    if (pendingTasks.length === 0) return

    interface TaskWithStamps {
      taskId: string
      pdfPath: string
      stamps: StampItem[]
      crossPageStamps?: CrossPageStampInput[]
      outputPath: string
    }
    const tasksWithStamps: TaskWithStamps[] = []

    for (const task of pendingTasks) {
      let stampSource: { stamps: StampItem[]; crossPageStamps: CrossPageStampInput[] } = {
        stamps: [],
        crossPageStamps: [],
      }

      if (task.templateId) {
        // 从模板获取印章（含骑缝章）
        const tpl = templates.find((t) => t.id === task.templateId)
        if (tpl) {
          stampSource = resolveTemplateForExport(tpl)
        }
      }

      // 模板无印章时回退到当前工作区印章
      if (stampSource.stamps.length === 0 && stampSource.crossPageStamps.length === 0) {
        stampSource = getCurrentStamps()
      }

      if (stampSource.stamps.length === 0 && stampSource.crossPageStamps.length === 0) {
        toast.warning(`文件 "${task.pdfFile.fileName}" 没有可用的印章：请关联模板或在当前PDF上放置印章`)
        return
      }

      tasksWithStamps.push({
        taskId: task.id,
        pdfPath: task.pdfFile.filePath,
        stamps: stampSource.stamps,
        crossPageStamps: stampSource.crossPageStamps,
        // BUG-06：安全输出路径，避免大写 .PDF / 路径含 .pdf 时覆盖源文件
        outputPath: buildStampedFilePath(task.pdfFile.filePath),
      })
    }

    setProcessing(true)
    try {
      const results = await window.electronAPI.batchProcess(tasksWithStamps)
      // 用返回结果同步最终状态，避免进度事件丢失导致任务卡在 processing
      for (const result of results) {
        updateBatchTask(result.taskId, {
          status: result.success ? 'completed' : 'failed',
          progress: 100,
          outputPath: result.outputPath,
          error: result.error,
        })
        if (!result.success && result.error) {
          toast.error(`处理失败：${result.error}`)
        }
      }
      if (results.some((r) => r.success)) {
        toast.success(`批量处理完成，成功 ${results.filter((r) => r.success).length} 个文件`)
      }
    } catch (err) {
      console.error('批量处理失败:', err)
      toast.error('批量处理失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setProcessing(false)
    }
  }

  const pendingCount = batchTasks.filter((t) => t.status === 'pending').length
  const completedCount = batchTasks.filter((t) => t.status === 'completed').length

  return (
    <div className="bg-white border-t border-gray-200">
      {/* 折叠头 */}
      <div
        className="h-10 px-4 flex items-center justify-between cursor-pointer hover:bg-gray-50"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">批量处理</span>
          {batchTasks.length > 0 && (
            <span className="text-xs text-gray-400">
              {completedCount}/{batchTasks.length} 完成
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation()
              void handleAddTasks()
            }}
            className="px-2 py-1 text-xs border rounded hover:bg-gray-50"
          >
            添加文件
          </button>
          {batchTasks.length > 0 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  void handleStartBatch()
                }}
                disabled={processing || pendingCount === 0}
                className="px-2 py-1 text-xs bg-green-500 text-white rounded hover:bg-green-600 disabled:opacity-50"
              >
                {processing ? '处理中...' : '开始处理'}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  clearBatchTasks()
                }}
                className="px-2 py-1 text-xs text-red-500 hover:underline"
              >
                清空
              </button>
            </>
          )}
          <span className="text-xs text-gray-400">{expanded ? '▼' : '▲'}</span>
        </div>
      </div>

      {/* 展开的任务列表 */}
      {expanded && batchTasks.length > 0 && (
        <div className="max-h-60 overflow-auto border-t border-gray-100">
          {batchTasks.map((task) => (
            <div
              key={task.id}
              className="px-4 py-2 flex items-center gap-3 border-b border-gray-50 last:border-0"
            >
              {/* 状态图标 */}
              <div className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                {task.status === 'pending' && (
                  <div className="w-3 h-3 border border-gray-300 rounded-full" />
                )}
                {task.status === 'processing' && (
                  <div className="w-3 h-3 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                )}
                {task.status === 'completed' && (
                  <div className="w-3 h-3 bg-green-500 rounded-full" />
                )}
                {task.status === 'failed' && (
                  <div className="w-3 h-3 bg-red-500 rounded-full" />
                )}
              </div>

              {/* 文件名 */}
              <span className="text-sm flex-1 truncate min-w-0">{task.pdfFile.fileName}</span>

              {/* 模板选择 */}
              {task.status === 'pending' && (
                <select
                  value={task.templateId || ''}
                  onChange={(e) => handleChangeTemplate(task.id, e.target.value)}
                  className="text-xs border border-gray-200 rounded px-1 py-0.5 max-w-32 truncate flex-shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <option value="">当前印章</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                      {defaultTemplateId === tpl.id ? ' ★' : ''}
                    </option>
                  ))}
                </select>
              )}

              {/* 进度/结果 */}
              {task.status === 'completed' && task.outputPath ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    void window.electronAPI.showItemInFolder(task.outputPath!)
                  }}
                  className="text-xs text-green-600 hover:underline flex-shrink-0 max-w-48 truncate"
                  title={task.outputPath}
                >
                  完成 · 打开文件
                </button>
              ) : task.status === 'failed' ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    toast.error(task.error || '未知错误')
                  }}
                  className="text-xs text-red-500 hover:underline flex-shrink-0"
                  title={task.error}
                >
                  失败 · 查看错误
                </button>
              ) : (
                <span className="text-xs text-gray-400 w-16 text-right flex-shrink-0">
                  {task.progress}%
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 空状态 */}
      {expanded && batchTasks.length === 0 && (
        <div className="px-4 py-6 text-center text-sm text-gray-400">
          暂无批量任务，点击"添加文件"导入PDF
        </div>
      )}
    </div>
  )
}
