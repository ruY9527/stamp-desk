/**
 * 批量处理面板组件
 * 支持批量导入 PDF、文件夹递归导入、输出策略、并发控制、取消、失败重试、CSV 报告导出，
 * 以及热文件夹自动监控（FEAT-08/09/10）。
 */

import { useState, useEffect } from 'react'
import {
  FolderOpen,
  Play,
  Square,
  Trash2,
  RotateCcw,
  FileSpreadsheet,
  FolderInput,
  X,
  Eye,
  EyeOff,
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath, generateId } from '../utils/file'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { buildBatchReportCsv } from '../../../core/batchOutput'
import type { BatchReportRow } from '../../../core/batchOutput'
import { toast } from './Toast'
import { resolveStampsForExport, resolveTemplateForExport } from './Toolbar'
import type {
  BatchTask,
  BatchOutputOptions,
  WatchConfig,
  WatchStatus,
  WatchLogEntry,
  PageStamp,
  CrossPageStampInput,
  StampItem,
  WatermarkConfig,
} from '@shared/index'

export function BatchPanel() {
  const batchTasks = useStampStore((s) => s.batchTasks)
  const addBatchTask = useStampStore((s) => s.addBatchTask)
  const updateBatchTask = useStampStore((s) => s.updateBatchTask)
  const clearBatchTasks = useStampStore((s) => s.clearBatchTasks)
  const removeBatchTask = useStampStore((s) => s.removeBatchTask)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const templates = useStampStore((s) => s.templates)
  const defaultTemplateId = useStampStore((s) => s.defaultTemplateId)

  const [expanded, setExpanded] = useState(false)
  const [processing, setProcessing] = useState(false)

  // 【FEAT-08】输出策略状态
  const [outputOptions, setOutputOptions] = useState<BatchOutputOptions>({
    namePattern: '{name}_盖章',
    conflictStrategy: 'rename',
  })
  const [concurrency, setConcurrency] = useState(2)

  // 【FEAT-10】热文件夹监控状态
  const [watchExpanded, setWatchExpanded] = useState(false)
  const [watchStatus, setWatchStatus] = useState<WatchStatus>({ running: false, config: null })
  const [watchLogs, setWatchLogs] = useState<WatchLogEntry[]>([])
  const [watchDir, setWatchDir] = useState('')
  const [watchOutputDir, setWatchOutputDir] = useState('')
  const [watchTemplateId, setWatchTemplateId] = useState('')
  const [watchMoveProcessed, setWatchMoveProcessed] = useState(false)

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

  // 【FEAT-10】监听热文件夹日志 + 初始化监控状态（最近 50 条）
  useEffect(() => {
    const unsubscribe = window.electronAPI.onWatchLog((entry) => {
      setWatchLogs((prev) => [entry, ...prev].slice(0, 50))
    })
    void window.electronAPI.getWatchStatus().then((status) => {
      setWatchStatus(status)
      if (status.config) {
        setWatchDir(status.config.watchDir)
        setWatchOutputDir(status.config.outputDir)
        setWatchTemplateId(status.config.templateId)
        setWatchMoveProcessed(!!status.config.moveToProcessed)
      }
    })
    return unsubscribe
  }, [])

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

  /** 从当前工作区取出印章 + 骑缝章 + 水印（BUG-01 / FEAT-13） */
  const getCurrentStamps = (): {
    stamps: StampItem[]
    crossPageStamps: CrossPageStampInput[]
    watermark?: WatermarkConfig
  } => {
    const allStamps: PageStamp[] = Object.values(pageStamps).flat()
    const wm = useStampStore.getState().watermark
    const watermark =
      wm.enabled && wm.text.trim()
        ? { ...wm, tileImageBase64: wm.tileImageBase64 || renderWatermarkTile(wm) }
        : undefined
    return {
      stamps: resolveStamps(allStamps),
      crossPageStamps: resolveStampsForExport().crossPageStamps,
      watermark,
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

  /** 【FEAT-09】递归导入文件夹下所有 PDF（自动去重、跳过已入队） */
  const handleAddFolder = async () => {
    const dir = await window.electronAPI.selectDirectory()
    if (!dir) return
    try {
      const paths = await window.electronAPI.scanPdfFolder(dir)
      const existing = new Set(batchTasks.map((t) => t.pdfFile.filePath))
      let added = 0
      let failed = 0
      for (const filePath of paths) {
        if (existing.has(filePath)) continue
        existing.add(filePath)
        try {
          const { pageCount, fileSize } = await window.electronAPI.getPdfMeta(filePath)
          addBatchTask({
            id: generateId(),
            pdfFile: {
              filePath,
              fileName: filePath.split(/[/\\]/).pop() || 'document.pdf',
              pageCount,
              fileSize,
            },
            status: 'pending',
            progress: 0,
            templateId: getAutoTemplateId(),
          })
          added++
        } catch (err) {
          failed++
          console.error('跳过无法读取的 PDF:', filePath, err)
        }
      }
      setExpanded(true)
      if (failed > 0) {
        toast.warning(`已导入 ${added} 个 PDF，跳过 ${failed} 个加密或损坏文件`)
      } else {
        toast.success(`已从文件夹导入 ${added} 个 PDF`)
      }
    } catch (err) {
      toast.error('文件夹导入失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-09】失败任务重试：把 failed 重置为 pending */
  const handleRetryFailed = () => {
    let count = 0
    for (const task of batchTasks) {
      if (task.status === 'failed') {
        updateBatchTask(task.id, { status: 'pending', progress: 0, error: undefined })
        count++
      }
    }
    if (count > 0) toast.success(`已重置 ${count} 个失败任务，可重新处理`)
  }

  /** 【FEAT-09】导出批量报告 CSV（UTF-8 BOM） */
  const handleExportReport = async () => {
    const rows: BatchReportRow[] = batchTasks.map((t) => ({
      fileName: t.pdfFile.fileName,
      pageCount: t.pageCount ?? t.pdfFile.pageCount,
      status: t.status,
      outputPath: t.outputPath || '',
      error: t.error || '',
      durationMs: t.durationMs ?? 0,
    }))
    const csv = buildBatchReportCsv(rows)
    const saved = await window.electronAPI.saveBatchReport(csv, `批量处理报告-${new Date().toISOString().slice(0, 10)}.csv`)
    if (saved) toast.success('报告已导出')
  }

  /** 【FEAT-08】选择输出目录 */
  const handleSelectOutputDir = async () => {
    const dir = await window.electronAPI.selectDirectory()
    if (dir) setOutputOptions((prev) => ({ ...prev, outputDir: dir }))
  }

  /** 【FEAT-10】选择监控目录 / 输出目录 */
  const handleSelectWatchDir = async (which: 'watch' | 'output') => {
    const dir = await window.electronAPI.selectDirectory()
    if (!dir) return
    if (which === 'watch') setWatchDir(dir)
    else setWatchOutputDir(dir)
  }

  /** 【FEAT-10】启动/停止热文件夹监控 */
  const handleToggleWatch = async () => {
    if (watchStatus.running) {
      await window.electronAPI.stopWatch()
      setWatchStatus({ running: false, config: null })
      toast.success('已停止监控')
      return
    }
    if (!watchDir || !watchOutputDir) {
      toast.warning('请先选择监控目录和输出目录')
      return
    }
    const config: WatchConfig = {
      watchDir,
      outputDir: watchOutputDir,
      templateId: watchTemplateId || getAutoTemplateId() || '',
      moveToProcessed: watchMoveProcessed,
    }
    if (!config.templateId) {
      toast.warning('请先创建并关联一个模板，用于自动盖章')
      return
    }
    try {
      await window.electronAPI.startWatch(config)
      setWatchStatus({ running: true, config })
      toast.success('热文件夹监控已启动')
    } catch (err) {
      toast.error('启动监控失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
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
      watermark?: WatermarkConfig
      outputPath: string
    }
    const tasksWithStamps: TaskWithStamps[] = []

    for (const task of pendingTasks) {
      let stampSource: {
        stamps: StampItem[]
        crossPageStamps: CrossPageStampInput[]
        watermark?: WatermarkConfig
      } = {
        stamps: [],
        crossPageStamps: [],
      }

      if (task.templateId) {
        // 从模板获取印章（含骑缝章、相对页码规则展开与水印）
        const tpl = templates.find((t) => t.id === task.templateId)
        if (tpl) {
          stampSource = resolveTemplateForExport(tpl, task.pdfFile.pageCount)
        }
      }

      // 模板无印章/水印时回退到当前工作区配置
      if (
        stampSource.stamps.length === 0 &&
        stampSource.crossPageStamps.length === 0 &&
        !stampSource.watermark
      ) {
        stampSource = getCurrentStamps()
      }

      if (
        stampSource.stamps.length === 0 &&
        stampSource.crossPageStamps.length === 0 &&
        !stampSource.watermark
      ) {
        toast.warning(`文件 "${task.pdfFile.fileName}" 没有可用的印章或水印：请关联模板或在当前PDF上放置印章`)
        return
      }

      tasksWithStamps.push({
        taskId: task.id,
        pdfPath: task.pdfFile.filePath,
        stamps: stampSource.stamps,
        crossPageStamps: stampSource.crossPageStamps,
        watermark: stampSource.watermark,
        // BUG-06：安全输出路径，避免大写 .PDF / 路径含 .pdf 时覆盖源文件
        outputPath: buildStampedFilePath(task.pdfFile.filePath),
      })
    }

    setProcessing(true)
    try {
      const results = await window.electronAPI.batchProcess(tasksWithStamps, {
        outputOptions,
        concurrency,
      })
      // 用返回结果同步最终状态，区分 completed / cancelled / failed
      let cancelledCount = 0
      for (const result of results) {
        if (result.cancelled) {
          cancelledCount++
          updateBatchTask(result.taskId, {
            status: 'cancelled',
            progress: 0,
            error: undefined,
          })
          continue
        }
        updateBatchTask(result.taskId, {
          status: result.success ? 'completed' : 'failed',
          progress: result.success ? 100 : 0,
          outputPath: result.outputPath,
          error: result.error,
          durationMs: result.durationMs,
          pageCount: result.pageCount,
        })
        if (!result.success && result.error) {
          toast.error(`处理失败：${result.error}`)
        }
      }
      const successCount = results.filter((r) => r.success).length
      if (cancelledCount > 0) {
        toast.info(`批量处理已停止：完成 ${successCount} 个，已取消 ${cancelledCount} 个`)
      } else if (successCount > 0) {
        toast.success(`批量处理完成，成功 ${successCount} 个文件`)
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
    <div className="bg-white dark:bg-card border-t border-gray-200 dark:border-border">
      {/* 折叠头 */}
      <div
        className="h-10 px-4 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50"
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
            className="px-2 py-1 text-xs border rounded hover:bg-gray-50 flex items-center gap-1"
          >
            <Play size={12} /> 添加文件
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              void handleAddFolder()
            }}
            className="px-2 py-1 text-xs border rounded hover:bg-gray-50 flex items-center gap-1"
            title="递归导入文件夹下所有 PDF"
          >
            <FolderOpen size={12} /> 导入文件夹
          </button>
          {batchTasks.length > 0 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  void handleStartBatch()
                }}
                disabled={processing || pendingCount === 0}
                className="px-2 py-1 text-xs bg-green-500 text-white rounded hover:bg-green-600 disabled:opacity-50 flex items-center gap-1"
              >
                <Play size={12} /> {processing ? '处理中...' : '开始处理'}
              </button>
              {processing && (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    void window.electronAPI.cancelBatch()
                  }}
                  className="px-2 py-1 text-xs bg-red-500 text-white rounded hover:bg-red-600 flex items-center gap-1"
                >
                  <Square size={12} /> 停止
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  clearBatchTasks()
                }}
                className="px-2 py-1 text-xs text-red-500 hover:underline flex items-center gap-1"
              >
                <Trash2 size={12} /> 清空
              </button>
            </>
          )}
          <span className="text-xs text-gray-400 flex items-center gap-1">
            {expanded ? <EyeOff size={14} /> : <Eye size={14} />}
          </span>
        </div>
      </div>

      {/* 展开区域 */}
      {expanded && (
        <div className="border-t border-gray-100">
          {/* 【FEAT-08】输出策略设置栏 */}
          <div className="px-4 py-2 flex items-center gap-2 flex-wrap border-b border-gray-100 bg-gray-50">
            <FolderInput size={14} className="text-gray-500" />
            <span className="text-xs text-gray-500">输出目录</span>
            <button
              onClick={() => void handleSelectOutputDir()}
              className="text-xs border rounded px-2 py-0.5 max-w-48 truncate hover:bg-white"
              title={outputOptions.outputDir || '未设置（输出到源目录）'}
            >
              {outputOptions.outputDir || '源目录'}
            </button>
            <span className="text-xs text-gray-500 ml-2">文件名</span>
            <input
              value={outputOptions.namePattern}
              onChange={(e) => setOutputOptions((prev) => ({ ...prev, namePattern: e.target.value }))}
              className="text-xs border rounded px-2 py-0.5 w-40"
              title="支持 {name} {date} {time} {index}"
            />
            <span className="text-xs text-gray-500">同名</span>
            <select
              value={outputOptions.conflictStrategy}
              onChange={(e) =>
                setOutputOptions((prev) => ({
                  ...prev,
                  conflictStrategy: e.target.value as BatchOutputOptions['conflictStrategy'],
                }))
              }
              className="text-xs border rounded px-1 py-0.5"
            >
              <option value="rename">重命名 (1)(2)</option>
              <option value="overwrite">覆盖</option>
              <option value="skip">跳过</option>
            </select>
            <span className="text-xs text-gray-500 ml-2">并发</span>
            <select
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              className="text-xs border rounded px-1 py-0.5"
              disabled={processing}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>

          {/* 【FEAT-09】任务工具栏：重试失败 / 导出报告 */}
          {batchTasks.length > 0 && (
            <div className="px-4 py-1.5 flex items-center gap-2 border-b border-gray-100">
              <button
                onClick={handleRetryFailed}
                disabled={processing}
                className="text-xs text-blue-600 hover:underline disabled:opacity-50 flex items-center gap-1"
              >
                <RotateCcw size={12} /> 重试失败任务
              </button>
              <button
                onClick={() => void handleExportReport()}
                className="text-xs text-blue-600 hover:underline flex items-center gap-1"
              >
                <FileSpreadsheet size={12} /> 导出报告 (CSV)
              </button>
            </div>
          )}

          {/* 任务列表 */}
          {batchTasks.length > 0 && (
            <div className="max-h-60 overflow-auto">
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
                    {task.status === 'cancelled' && (
                      <div className="w-3 h-3 bg-gray-400 rounded-full" />
                    )}
                  </div>

                  {/* 文件名 + 页数 */}
                  <span className="text-sm flex-1 truncate min-w-0" title={task.pdfFile.filePath}>
                    {task.pdfFile.fileName}
                    <span className="text-xs text-gray-400 ml-1">{task.pdfFile.pageCount}页</span>
                  </span>

                  {/* 模板选择 */}
                  {task.status === 'pending' && (
                    <select
                      value={task.templateId || ''}
                      onChange={(e) => handleChangeTemplate(task.id, e.target.value)}
                      className="text-xs border border-gray-200 rounded px-1 py-0.5 max-w-32 truncate flex-shrink-0"
                    >
                      <option value="">当前印章</option>
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                          {defaultTemplateId === tpl.id ? ' （默认）' : ''}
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
                      完成{task.durationMs != null ? ` · ${(task.durationMs / 1000).toFixed(1)}s` : ''} · 打开文件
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
                  ) : task.status === 'cancelled' ? (
                    <span className="text-xs text-gray-400 flex-shrink-0">已取消</span>
                  ) : (
                    <span className="text-xs text-gray-400 w-16 text-right flex-shrink-0">
                      {task.progress}%
                    </span>
                  )}

                  {/* 【FEAT-09】单条删除（处理中不可删） */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      removeBatchTask(task.id)
                    }}
                    disabled={task.status === 'processing' || processing}
                    title="删除任务"
                    className="text-gray-400 hover:text-red-500 disabled:opacity-30 flex-shrink-0"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* 空状态 */}
          {batchTasks.length === 0 && (
            <div className="px-4 py-4 text-center text-sm text-gray-400">
              暂无批量任务，点击"添加文件"或"导入文件夹"导入 PDF
            </div>
          )}

          {/* 【FEAT-10】热文件夹监控面板 */}
          <div className="border-t border-gray-200">
            <div
              className="h-9 px-4 flex items-center justify-between cursor-pointer hover:bg-gray-50"
              onClick={() => setWatchExpanded(!watchExpanded)}
            >
              <div className="flex items-center gap-2">
                <FolderInput size={14} className="text-gray-500" />
                <span className="text-sm font-medium">自动监控</span>
                <span
                  className={`text-xs px-1.5 py-0.5 rounded-full ${
                    watchStatus.running ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                  }`}
                >
                  {watchStatus.running ? '运行中' : '已停止'}
                </span>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  void handleToggleWatch()
                }}
                className={`px-2 py-1 text-xs rounded text-white flex items-center gap-1 ${
                  watchStatus.running ? 'bg-red-500 hover:bg-red-600' : 'bg-blue-500 hover:bg-blue-600'
                }`}
              >
                {watchStatus.running ? <Square size={12} /> : <Play size={12} />}
                {watchStatus.running ? '停止' : '启动'}
              </button>
            </div>

            {watchExpanded && (
              <div className="px-4 py-2 border-t border-gray-100 bg-gray-50 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500 w-16">监控目录</span>
                  <button
                    onClick={() => void handleSelectWatchDir('watch')}
                    className="text-xs border rounded px-2 py-0.5 max-w-64 truncate hover:bg-white"
                    title={watchDir}
                  >
                    {watchDir || '选择目录...'}
                  </button>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500 w-16">输出目录</span>
                  <button
                    onClick={() => void handleSelectWatchDir('output')}
                    className="text-xs border rounded px-2 py-0.5 max-w-64 truncate hover:bg-white"
                    title={watchOutputDir}
                  >
                    {watchOutputDir || '选择目录...'}
                  </button>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500 w-16">绑定模板</span>
                  <select
                    value={watchTemplateId}
                    onChange={(e) => setWatchTemplateId(e.target.value)}
                    className="text-xs border rounded px-1 py-0.5 max-w-64"
                  >
                    <option value="">（使用默认模板）</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-xs text-gray-500 ml-2">
                    <input
                      type="checkbox"
                      checked={watchMoveProcessed}
                      onChange={(e) => setWatchMoveProcessed(e.target.checked)}
                    />
                    处理后移入 processed/
                  </label>
                </div>

                {/* 最近 50 条日志 */}
                <div className="border-t border-gray-200 pt-1">
                  <div className="text-xs text-gray-500 mb-1">处理日志（最近 50 条）</div>
                  <div className="max-h-28 overflow-auto bg-white rounded border border-gray-100">
                    {watchLogs.length === 0 ? (
                      <div className="px-2 py-3 text-center text-xs text-gray-400">暂无日志</div>
                    ) : (
                      watchLogs.map((log, i) => (
                        <div key={i} className="px-2 py-1 text-xs border-b border-gray-50 last:border-0 flex gap-2">
                          <span className="text-gray-400 flex-shrink-0">
                            {new Date(log.time).toLocaleTimeString('zh-CN', { hour12: false })}
                          </span>
                          <span className={log.status === 'success' ? 'text-green-600' : 'text-red-500'}>
                            {log.status === 'success' ? '✓' : '✗'}
                          </span>
                          <span className="truncate" title={log.message}>
                            {log.fileName} {log.message}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
