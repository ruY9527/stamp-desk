/**
 * 批量处理面板组件
 * 支持批量导入 PDF、文件夹递归导入、输出策略、并发控制、取消、失败重试、CSV 报告导出，
 * 以及热文件夹自动监控（FEAT-08/09/10）。
 */

import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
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
  ShieldCheck,
  Layers3,
  FileSearch,
  Loader2,
  ChevronDown,
  ChevronRight,
  Wand2,
  SlidersHorizontal,
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { buildStampedFilePath, generateId } from '../utils/file'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { rasterizePdfPages } from '../utils/pdfRasterize'
import { searchKeywordAnchors } from '../utils/pdfTextSearch'
import { renderDynamicStamp, resolveStampImage } from '../utils/dynamicStampDraw'
import { mmSizeToNormalized } from '../../../core/pdfMath'
import { buildBatchReportCsv } from '../../../core/batchOutput'
import type { BatchReportRow } from '../../../core/batchOutput'
import { matchTemplateByFileName } from '../../../core/batchRouter'
import type { BatchRoutingRule, RoutingMatchType } from '../../../core/batchRouter'
import { parseCsvVarTable, resolveRowVarsForFile, type CsvVarTable } from '../../../core/csvMerge'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'

const BatchPreviewModal = lazy(() =>
  import('./BatchPreviewModal').then((m) => ({ default: m.BatchPreviewModal }))
)
import { nextSerialStartNumber } from '../../../core/dynamicStamp'
import { findLockedStampIds, collectTemplateStampIds } from '../../../core/pinGuard'
import { useI18n } from '../hooks/useI18n'
import { resolveStampsForExport, resolveTemplateForExport } from './Toolbar'
import type {
  BatchTask,
  BatchOutputOptions,
  BatchSecurityOptions,
  CertInfo,
  WatchConfig,
  WatchStatus,
  WatchRule,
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
  const { t } = useI18n()

  const [expanded, setExpanded] = useState(false)
  const [processing, setProcessing] = useState(false)

  // 【FEAT-08】输出策略状态
  const [outputOptions, setOutputOptions] = useState<BatchOutputOptions>({
    namePattern: '{name}_盖章',
    conflictStrategy: 'rename',
  })
  const [concurrency, setConcurrency] = useState(2)

  // 【FEAT-17】安全导出选项（扁平化 + P12 数字签名）
  const [showSecurity, setShowSecurity] = useState(false)
  const [flatten, setFlatten] = useState(false)
  const [flattenDpi, setFlattenDpi] = useState<150 | 200 | 300>(200)
  const [stripMetadata, setStripMetadata] = useState(false)
  const [signEnabled, setSignEnabled] = useState(false)
  const [certPath, setCertPath] = useState('')
  const [certPassword, setCertPassword] = useState('')
  const [signReason, setSignReason] = useState('StampDesk 电子盖章')
  const [signLocation, setSignLocation] = useState('StampDesk')
  const [certInfo, setCertInfo] = useState<CertInfo | null>(null)
  const [verifyingCert, setVerifyingCert] = useState(false)
  /** 【FEAT-17】渲染进程流水线的取消标志 */
  const cancelRef = useRef(false)

  // 【FEAT-22/56】多热文件夹规则状态 + safeStorage 自动签章
  const [watchExpanded, setWatchExpanded] = useState(false)
  const [rules, setRules] = useState<WatchRule[]>([])
  const [runningCount, setRunningCount] = useState(0)
  const [watchLogs, setWatchLogs] = useState<WatchLogEntry[]>([])
  /** 正在编辑的规则 ID（'new' 表示新建草稿） */
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [draft, setDraft] = useState<WatchRule | null>(null)
  const [draftCertPassword, setDraftCertPassword] = useState('')
  const [safeStorageAvailable, setSafeStorageAvailable] = useState(false)
  const [watchBusy, setWatchBusy] = useState(false)
  // 【FEAT-65】热文件夹 failed/ 隔离队列查看与重投状态
  const [failedDrawerRuleId, setFailedDrawerRuleId] = useState<string | null>(null)
  const [failedFiles, setFailedFiles] = useState<import('@shared/index').WatchFailedFile[]>([])
  const [loadingFailed, setLoadingFailed] = useState(false)

  const openFailedDrawer = async (ruleId: string) => {
    if (failedDrawerRuleId === ruleId) {
      setFailedDrawerRuleId(null)
      return
    }
    setFailedDrawerRuleId(ruleId)
    setLoadingFailed(true)
    try {
      const list = await window.electronAPI.listWatchFailed(ruleId)
      setFailedFiles(list)
    } catch {
      setFailedFiles([])
    } finally {
      setLoadingFailed(false)
    }
  }

  const handleRequeueFailed = async (ruleId: string, fileName: string) => {
    try {
      const ok = await window.electronAPI.requeueWatchFailed(ruleId, fileName)
      if (ok) {
        toast.success(`已重新投递：${fileName}`)
        const list = await window.electronAPI.listWatchFailed(ruleId)
        setFailedFiles(list)
      } else {
        toast.warning('未能重新投递，文件可能已移走')
      }
    } catch (err) {
      toast.error('重新投递失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  const handleClearFailed = async (ruleId: string) => {
    try {
      const n = await window.electronAPI.clearWatchFailed(ruleId)
      setFailedFiles([])
      toast.info(`已清理 ${n} 个隔离失败文件`)
    } catch {
      toast.error('清理隔离目录失败')
    }
  }
  /** 【FEAT-22/33】关闭窗口最小化到托盘 + 开机自启 */
  const [minimizeToTray, setMinimizeToTray] = useState(false)
  const [openAtLogin, setOpenAtLogin] = useState(false)
  /** 【FEAT-28】批量文件名路由规则 + 抽样可视化预检 */
  const [routingRules, setRoutingRules] = useState<BatchRoutingRule[]>([])
  const routingSaveTimerRef = useRef<number | null>(null)
  const [showRouting, setShowRouting] = useState(false)
  const [previewTask, setPreviewTask] = useState<{ task: BatchTask; indexOffset: number } | null>(null)
  /** 【FEAT-70】批量 CSV 变量合并表 */
  const [csvTable, setCsvTable] = useState<CsvVarTable | null>(null)
  const [csvFileName, setCsvFileName] = useState<string>('')

  const handleImportCsvVars = async () => {
    try {
      const filePath = await window.electronAPI.selectCsv()
      if (!filePath) return
      const text = await window.electronAPI.readTextFile(filePath)
      const parsed = parseCsvVarTable(text)
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        toast.warning('CSV 文件为空或未解析到有效数据行')
        return
      }
      setCsvTable(parsed)
      setCsvFileName(filePath.split(/[\\/]/).pop() || filePath)
      toast.success(
        `已导入变量清单：${parsed.rows.length} 行，变量列：${parsed.headers.map((h) => `{${h}}`).join(' ')}`
      )
    } catch (err) {
      toast.error('导入 CSV 失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  useEffect(() => {
    void window.electronAPI
      .isSafeStorageAvailable()
      .then((ok) => setSafeStorageAvailable(ok))
      .catch(() => setSafeStorageAvailable(false))
    return () => {
      if (routingSaveTimerRef.current !== null) {
        window.clearTimeout(routingSaveTimerRef.current)
      }
    }
  }, [])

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

  /** 【FEAT-22】拉取规则列表与运行状态 */
  const refreshRules = async (): Promise<void> => {
    const [list, status] = await Promise.all([
      window.electronAPI.listWatchRules(),
      window.electronAPI.getWatchStatus(),
    ])
    setRules(list)
    setRunningCount(status.runningCount)
  }

  // 【FEAT-10/22】监听热文件夹日志 + 初始化规则列表与托盘偏好
  useEffect(() => {
    const unsubscribe = window.electronAPI.onWatchLog((entry) => {
      setWatchLogs((prev) => [entry, ...prev].slice(0, 50))
      // 规则启停状态可能已变化，轻量刷新
      void window.electronAPI.getWatchStatus().then((status) => setRunningCount(status.runningCount))
    })
    void refreshRules()
    void window.electronAPI.getTraySetting().then((prefs) => {
      setMinimizeToTray(prefs.minimizeToTray)
      setOpenAtLogin(!!prefs.openAtLogin)
    })
    void window.electronAPI.listRoutingRules().then((list) => setRoutingRules(list || []))
    return unsubscribe
  }, [])

  /** 【FEAT-28】为文件名解析最佳模板 ID（优先路由规则，回退默认模板） */
  const resolveAutoTemplateForFile = (fileName: string): string | undefined => {
    const validIds = new Set(templates.map((t) => t.id))
    const matched = matchTemplateByFileName(fileName, routingRules, getAutoTemplateId(), validIds)
    return matched.templateId
  }

  /** 【FEAT-28】一键按路由规则为全部待处理任务重新分配模板 */
  const handleApplyRoutingToAll = () => {
    const validIds = new Set(templates.map((t) => t.id))
    let matchedCount = 0
    for (const task of batchTasks) {
      if (task.status === 'processing') continue
      const res = matchTemplateByFileName(task.pdfFile.fileName, routingRules, getAutoTemplateId(), validIds)
      if (res.matchedRuleName && res.templateId) {
        updateBatchTask(task.id, { templateId: res.templateId })
        matchedCount++
      }
    }
    toast.success(matchedCount > 0 ? `已按路由规则自动匹配 ${matchedCount} 份文档` : '没有命中任何路由规则')
  }

  const handleSaveRoutingRules = (next: BatchRoutingRule[], immediate = false) => {
    const normalized = next.map((r, i) => ({ ...r, priority: i + 1 }))
    setRoutingRules(normalized)
    if (routingSaveTimerRef.current !== null) {
      window.clearTimeout(routingSaveTimerRef.current)
      routingSaveTimerRef.current = null
    }
    if (immediate) {
      void window.electronAPI.saveRoutingRules(normalized)
      return
    }
    routingSaveTimerRef.current = window.setTimeout(() => {
      routingSaveTimerRef.current = null
      void window.electronAPI.saveRoutingRules(normalized)
    }, 300)
  }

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
    const watermark = wm.enabled
      ? wm.mode === 'image'
        ? wm.imageBase64
          ? { ...wm }
          : undefined
        : wm.text.trim()
          ? { ...wm, tileImageBase64: wm.tileImageBase64 || renderWatermarkTile(wm) }
          : undefined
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
        const fileName = filePath.split(/[/\\]/).pop() || 'document.pdf'
        addBatchTask({
          id: generateId(),
          pdfFile: {
            filePath,
            fileName,
            pageCount,
            fileSize, // BUG-12：真实文件大小
          },
          status: 'pending',
          progress: 0,
          templateId: resolveAutoTemplateForFile(fileName) ?? autoTemplateId,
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
          const fileName = filePath.split(/[/\\]/).pop() || 'document.pdf'
          addBatchTask({
            id: generateId(),
            pdfFile: {
              filePath,
              fileName,
              pageCount,
              fileSize,
            },
            status: 'pending',
            progress: 0,
            templateId: resolveAutoTemplateForFile(fileName),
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

  /** 【FEAT-09】失败与已取消任务重试：把 failed / cancelled 重置为 pending */
  const handleRetryFailed = () => {
    let count = 0
    for (const task of batchTasks) {
      if (task.status === 'failed' || task.status === 'cancelled') {
        updateBatchTask(task.id, { status: 'pending', progress: 0, error: undefined })
        count++
      }
    }
    if (count > 0) toast.success(`已重置 ${count} 个未完成任务，可重新处理`)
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

  /** 【FEAT-10/22】选择目录（草稿用） */
  const handleSelectDraftDir = async (which: 'watch' | 'output') => {
    const dir = await window.electronAPI.selectDirectory()
    if (!dir || !draft) return
    setDraft(which === 'watch' ? { ...draft, watchDir: dir } : { ...draft, outputDir: dir })
  }

  /** 【FEAT-22】新建规则草稿 */
  const handleNewRule = () => {
    setWatchExpanded(true)
    setEditingRuleId('new')
    setDraftCertPassword('')
    setDraft({
      id: `rule_${Date.now()}`,
      name: '',
      enabled: true,
      watchDir: '',
      outputDir: '',
      templateId: getAutoTemplateId() || '',
      moveToProcessed: false,
      namePattern: '{name}_盖章',
      conflictStrategy: 'rename',
    })
  }

  /** 【FEAT-22】编辑既有规则 */
  const handleEditRule = (rule: WatchRule) => {
    setEditingRuleId(rule.id)
    setDraftCertPassword('')
    setDraft({ ...rule })
  }

  /** 【FEAT-22/56】保存规则（输出目录留空时默认与监控目录相同；P12 口令经 safeStorage 加密后保存） */
  const handleSaveRule = async () => {
    if (!draft) return
    if (!draft.watchDir) {
      toast.warning('请先选择监控目录')
      return
    }
    if (!draft.templateId) {
      toast.warning('请先创建并关联一个模板，用于自动盖章')
      return
    }
    let encryptedCertPassword = draft.encryptedCertPassword
    if (draft.signEnabled) {
      if (!draft.certPath) {
        toast.warning('已开启自动 P12 签名，请先选择证书文件')
        return
      }
      if (!safeStorageAvailable) {
        toast.warning('当前系统不支持 safeStorage 安全密钥托管，无法启用热文件夹自动签名')
        return
      }
      if (draftCertPassword || !encryptedCertPassword) {
        try {
          await window.electronAPI.verifyCert(draft.certPath, draftCertPassword)
          encryptedCertPassword = draftCertPassword
            ? await window.electronAPI.encryptSecret(draftCertPassword)
            : undefined
        } catch (err) {
          toast.error('热文件夹证书验证失败：' + (err instanceof Error ? err.message : '密码错误或证书无效'))
          return
        }
      }
    } else {
      encryptedCertPassword = undefined
    }
    const resolvedOutputDir = draft.outputDir?.trim() || draft.watchDir
    setWatchBusy(true)
    try {
      const list = await window.electronAPI.saveWatchRule({
        ...draft,
        encryptedCertPassword,
        outputDir: resolvedOutputDir,
        name: draft.name.trim() || `${draft.watchDir.split(/[\\/]/).filter(Boolean).pop() || '热文件夹'} 自动盖章`,
      })
      setRules(list)
      setEditingRuleId(null)
      setDraft(null)
      setDraftCertPassword('')
      toast.success('规则已保存')
      void refreshRules()
    } catch (err) {
      toast.error('保存规则失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setWatchBusy(false)
    }
  }

  /** 【FEAT-22】单条规则启停 */
  const handleToggleRule = async (rule: WatchRule) => {
    setWatchBusy(true)
    try {
      const list = await window.electronAPI.toggleWatchRule(rule.id, !rule.enabled)
      setRules(list)
      void refreshRules()
      toast.success(rule.enabled ? `已停用：${rule.name}` : `已启用：${rule.name}`)
    } catch (err) {
      toast.error('切换规则失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setWatchBusy(false)
    }
  }

  /** 【FEAT-22】删除规则 */
  const handleDeleteRule = async (rule: WatchRule) => {
    const ok = await confirmDialog({
      title: '删除规则',
      message: `确定删除热文件夹规则「${rule.name}」？该目录将不再自动盖章。`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    const list = await window.electronAPI.deleteWatchRule(rule.id)
    setRules(list)
    if (editingRuleId === rule.id) {
      setDraft(null)
      setEditingRuleId(null)
    }
    void refreshRules()
    toast.info('规则已删除')
  }

  /** 【FEAT-22】托盘常驻开关 */
  const handleToggleTray = async (value: boolean) => {
    setMinimizeToTray(value)
    try {
      await window.electronAPI.setTraySetting({ minimizeToTray: value, trayPrompted: true })
      toast.success(value ? '已开启：关闭窗口后缩到系统托盘继续监控' : '已关闭托盘常驻')
    } catch {
      toast.error('保存托盘设置失败')
    }
  }

  /** 修改任务关联的模板 */
  const handleChangeTemplate = (taskId: string, templateId: string) => {
    updateBatchTask(taskId, { templateId: templateId || undefined })
  }

  /** 【FEAT-17】选择 P12/PFX 证书 */
  const handleSelectCert = async () => {
    const certFile = await window.electronAPI.selectCert()
    if (certFile) {
      setCertPath(certFile)
      setCertInfo(null)
    }
  }

  /** 【FEAT-17】验证证书密码并读取主体信息（验证通过后才允许签名） */
  const handleVerifyCert = async () => {
    if (!certPath) {
      toast.warning('请先选择 P12/PFX 证书文件')
      return
    }
    setVerifyingCert(true)
    try {
      const info = await window.electronAPI.verifyCert(certPath, certPassword)
      setCertInfo(info)
      toast.success('证书验证成功：' + info.subjectCN)
    } catch (err) {
      setCertInfo(null)
      toast.error(err instanceof Error ? err.message : '证书验证失败')
    } finally {
      setVerifyingCert(false)
    }
  }

  /** 单条批量任务（已解析印章参数） */
  interface TaskWithStamps {
    taskId: string
    pdfPath: string
    stamps: StampItem[]
    crossPageStamps?: CrossPageStampInput[]
    watermark?: WatermarkConfig
    outputPath: string
    /** 【FEAT-23】台账：使用的印章名（去重，含普通章/骑缝章/关键字章） */
    stampNames: string[]
    /** 本任务实际使用的印章配置 ID（用于精准推进编号章起始序号） */
    usedStampIds: string[]
    /** 【FEAT-23】台账：关联模板名 */
    templateName?: string
  }

  /**
   * 【FEAT-23】批量完成后写入签章台账（单文件 / 扁平化两条流水线共用）。
   * SHA-256 由主进程在写入时按源文件计算；watermarked 按单条任务独立记录。
   */
  const appendBatchAudit = async (
    tasks: TaskWithStamps[],
    extra: { flattened: boolean; signed: boolean }
  ): Promise<void> => {
    const state = useStampStore.getState()
    for (const item of tasks) {
      const task = state.batchTasks.find((t) => t.id === item.taskId)
      if (!task || (task.status !== 'completed' && task.status !== 'failed')) continue
      await window.electronAPI.appendAuditRecord({
        timestamp: Date.now(),
        source: 'batch',
        sourceFileName: task.pdfFile.fileName,
        sourceFilePath: task.pdfFile.filePath,
        outputPath: task.outputPath || '',
        pageCount: task.pageCount ?? task.pdfFile.pageCount,
        stampNames: item.stampNames,
        templateName: item.templateName,
        flattened: extra.flattened,
        signed: extra.signed,
        watermarked: !!item.watermark,
        status: task.status === 'completed' ? 'success' : 'failed',
        error: task.error,
      })
    }
  }

  /**
   * 【FEAT-17】渲染进程主导的扁平化流水线：
   * stampPdf(字节) → rasterizePdfPages(dpi) → flattenPdf →（可选）signPdf → writeBatchOutput
   * 逐任务串行/受限并发执行，每步耗时操作后均检查取消标志，取消后绝不落盘。
   */
  const runFlattenPipeline = async (tasks: TaskWithStamps[]): Promise<Set<string>> => {
    const queue = [...tasks]
    const succeededTaskIds = new Set<string>()
    let failedCount = 0
    let cancelledCount = 0

    const worker = async (): Promise<void> => {
      while (queue.length > 0) {
        const task = queue.shift()
        if (!task) return
        if (cancelRef.current) {
          cancelledCount++
          updateBatchTask(task.taskId, { status: 'cancelled', progress: 0, error: undefined })
          continue
        }
        const startedAt = Date.now()
        try {
          updateBatchTask(task.taskId, { status: 'processing', progress: 10, error: undefined })

          // 1) 盖章（含骑缝章与水印）
          let bytes = await window.electronAPI.stampPdf({
            filePath: task.pdfPath,
            stamps: task.stamps,
            crossPageStamps: task.crossPageStamps,
            watermark: task.watermark,
            ...(stripMetadata ? { stripMetadata: true } : {}),
          })
          if (cancelRef.current) {
            cancelledCount++
            updateBatchTask(task.taskId, { status: 'cancelled', progress: 0 })
            continue
          }
          updateBatchTask(task.taskId, { progress: 40 })

          // 2) 渲染进程按 DPI 栅格化 → 主进程合成扁平化 PDF
          const pages = await rasterizePdfPages(bytes, flattenDpi)
          if (cancelRef.current) {
            cancelledCount++
            updateBatchTask(task.taskId, { status: 'cancelled', progress: 0 })
            continue
          }
          bytes = await window.electronAPI.flattenPdf(pages, { dpi: flattenDpi, stripMetadata })
          if (cancelRef.current) {
            cancelledCount++
            updateBatchTask(task.taskId, { status: 'cancelled', progress: 0 })
            continue
          }
          updateBatchTask(task.taskId, { progress: 70 })

          // 3) 可选数字签名（仅证书已验证通过时）
          if (signEnabled && certInfo && certPath) {
            bytes = await window.electronAPI.signPdf({
              pdfBytes: bytes,
              certPath,
              password: certPassword,
              reason: signReason.trim() || undefined,
              location: signLocation.trim() || undefined,
            })
            if (cancelRef.current) {
              cancelledCount++
              updateBatchTask(task.taskId, { status: 'cancelled', progress: 0 })
              continue
            }
          }
          updateBatchTask(task.taskId, { progress: 85 })

          // 4) 主进程统一处理输出目录 / 文件名模板 / 冲突策略并落盘
          const written = await window.electronAPI.writeBatchOutput({
            bytes,
            sourcePath: task.pdfPath,
            outputOptions,
            index: tasks.indexOf(task),
          })
          updateBatchTask(task.taskId, {
            status: 'completed',
            progress: 100,
            outputPath: written.outputPath || undefined,
            pageCount: pages.length,
            durationMs: Date.now() - startedAt,
            error: undefined,
          })
          succeededTaskIds.add(task.taskId)
        } catch (err) {
          failedCount++
          updateBatchTask(task.taskId, {
            status: 'failed',
            progress: 0,
            error: err instanceof Error ? err.message : '未知错误',
            durationMs: Date.now() - startedAt,
          })
        }
      }
    }

    const workers = Math.max(1, Math.min(concurrency, tasks.length))
    await Promise.all(Array.from({ length: workers }, () => worker()))

    const successCount = succeededTaskIds.size
    if (cancelledCount > 0) {
      toast.info(`批量处理已停止：完成 ${successCount} 个，已取消 ${cancelledCount} 个`)
    } else if (failedCount > 0) {
      toast.warning(`批量处理完成：成功 ${successCount} 个，失败 ${failedCount} 个（可重试）`)
    } else if (successCount > 0) {
      toast.success(`批量处理完成，成功 ${successCount} 个文件（扁平化 ${flattenDpi} DPI）`)
    }
    return succeededTaskIds
  }

  /**
   * 【FEAT-18】批量成功后仅针对本次实际使用到的编号章，按各自成功次数询问推进起始序号，
   * 推进后同步重绘缓存图，确保缩略图与热文件夹缓存一致。
   */
  const maybeAdvanceSerialStart = async (
    tasks: TaskWithStamps[],
    succeededTaskIds: Set<string>
  ): Promise<void> => {
    if (succeededTaskIds.size === 0) return
    const usageCount = new Map<string, number>()
    for (const t of tasks) {
      if (!succeededTaskIds.has(t.taskId)) continue
      for (const id of new Set(t.usedStampIds)) {
        usageCount.set(id, (usageCount.get(id) || 0) + 1)
      }
    }
    const state = useStampStore.getState()
    const serialStamps = state.stampConfigs.filter(
      (c) => c.dynamicSpec?.kind === 'serial' && (usageCount.get(c.id) || 0) > 0
    )
    for (const stamp of serialStamps) {
      const spec = stamp.dynamicSpec
      if (!spec || spec.kind !== 'serial') continue
      const usedTimes = usageCount.get(stamp.id) || 0
      const next = nextSerialStartNumber(spec, usedTimes)
      const ok = await confirmDialog({
        title: '推进编号章起始序号',
        message: `本次有 ${usedTimes} 份成功文档使用了编号章「${stamp.name}」（已用到 ${next - 1}）。是否把起始序号推进为 ${next}，下次批量从该序号继续？`,
        confirmText: '推进',
      })
      if (ok) {
        const nextSpec = { ...spec, startNumber: next }
        let imgPatch: Partial<import('@shared/index').StampConfig> = {}
        try {
          const rendered = renderDynamicStamp(nextSpec, 0, new Date())
          if (rendered.base64) {
            imgPatch = {
              imageBase64: rendered.base64,
              defaultWidth: rendered.width,
              defaultHeight: rendered.height,
              renderedAt: Date.now(),
            }
          }
        } catch {
          // 重绘失败时仅更新规格
        }
        state.updateStampConfig(stamp.id, { dynamicSpec: nextSpec, ...imgPatch })
        toast.success(`编号章「${stamp.name}」起始序号已更新为 ${next}`)
      }
    }
  }

  /** 开始批量处理：BUG-01 骑缝章；FEAT-17 安全导出；FEAT-18/27/28 动态上下文与关键字定位 */
  const handleStartBatch = async () => {
    const pendingTasks = batchTasks.filter((t) => t.status === 'pending')
    if (pendingTasks.length === 0) return

    // 【FEAT-43】PIN 锁守卫：同步考虑模板缺失/空模板回退到当前画布的场景，防止绕过
    const {
      unlockedStampIds,
      pageStamps: curPageStamps,
      crossPageStamps: curCross,
    } = useStampStore.getState()
    const addWorkspaceStamps = (target: Set<string>) => {
      for (const list of Object.values(curPageStamps)) {
        for (const s of list) target.add(s.stampConfigId)
      }
      for (const c of curCross) target.add(c.stampConfigId)
    }
    const referencedIds = new Set<string>()
    for (const task of pendingTasks) {
      const tpl = task.templateId ? templates.find((t) => t.id === task.templateId) : undefined
      const tplHasContent =
        !!tpl &&
        (tpl.stamps.length > 0 ||
          (tpl.crossPageStamps?.length || 0) > 0 ||
          (tpl.keywordRules?.length || 0) > 0 ||
          Boolean(
            tpl.watermark?.enabled &&
              (tpl.watermark.mode === 'image' ? tpl.watermark.imageBase64 : tpl.watermark.text.trim())
          ))
      if (tpl && tplHasContent) {
        for (const id of collectTemplateStampIds(tpl)) referencedIds.add(id)
      } else {
        addWorkspaceStamps(referencedIds)
      }
    }
    const lockedIds = findLockedStampIds(referencedIds, stampConfigs, unlockedStampIds)
    if (lockedIds.length > 0) {
      toast.warning(t('batch.pinLockedWarning', { count: lockedIds.length }))
      return
    }

    // 安全导出前置校验：签名必须证书已验证
    if (signEnabled && (!certPath || !certInfo)) {
      toast.warning('已勾选数字签名，请先选择证书并点击「验证」')
      return
    }

    const tasksWithStamps: TaskWithStamps[] = []
    const runDate = new Date()
    let pendingIndex = 0

    for (const task of pendingTasks) {
      // 【FEAT-18】第 i 个任务（0 基）用于动态编号章递增
      const indexOffset = pendingIndex
      const tpl = task.templateId ? templates.find((t) => t.id === task.templateId) : undefined
      const tplHasContent =
        !!tpl &&
        (tpl.stamps.length > 0 ||
          (tpl.crossPageStamps?.length || 0) > 0 ||
          (tpl.keywordRules?.length || 0) > 0 ||
          Boolean(
            tpl.watermark?.enabled &&
              (tpl.watermark.mode === 'image' ? tpl.watermark.imageBase64 : tpl.watermark.text.trim())
          ))

      // 检查该任务实际用到的印章是否含二维码章，按需计算源文件 SHA-256
      const candidateIds = new Set<string>()
      if (tpl && tplHasContent) {
        for (const id of collectTemplateStampIds(tpl)) candidateIds.add(id)
      } else {
        addWorkspaceStamps(candidateIds)
      }
      let sha256: string | undefined
      if (stampConfigs.some((c) => candidateIds.has(c.id) && c.dynamicSpec?.kind === 'qr')) {
        try {
          sha256 = await window.electronAPI.hashPdfBytes({ filePath: task.pdfFile.filePath })
        } catch {
          sha256 = undefined
        }
      }

      const ctxData = {
        fileName: task.pdfFile.fileName,
        pageCount: task.pdfFile.pageCount,
        sha256,
        indexOffset,
        date: runDate,
        customVars: resolveRowVarsForFile(csvTable, task.pdfFile.fileName, indexOffset),
      }

      let stampSource: {
        stamps: StampItem[]
        crossPageStamps: CrossPageStampInput[]
        watermark?: WatermarkConfig
      } = {
        stamps: [],
        crossPageStamps: [],
      }
      const usedIdSet = new Set<string>()
      const stampNameSet = new Set<string>()
      let templateName: string | undefined

      const recordStampId = (id: string) => {
        usedIdSet.add(id)
        const cfg = stampConfigs.find((c) => c.id === id)
        if (cfg?.name) stampNameSet.add(cfg.name)
      }

      if (tpl && tplHasContent) {
        // 从模板获取印章（含骑缝章、相对页码规则展开、动态上下文与水印）
        const base = resolveTemplateForExport(tpl, task.pdfFile.pageCount, indexOffset, runDate, ctxData)
        stampSource = {
          stamps: [...base.stamps],
          crossPageStamps: [...base.crossPageStamps],
          watermark: base.watermark,
        }
        templateName = tpl.name
        for (const s of tpl.stamps) recordStampId(s.stampConfigId)
        for (const c of tpl.crossPageStamps || []) recordStampId(c.stampConfigId)

        // 【FEAT-03/28】展开模板中的关键字定位规则（与 BatchPreviewModal 预检保持完全一致）
        const kwRules = tpl.keywordRules || []
        if (kwRules.length > 0) {
          try {
            const { buffer } = await window.electronAPI.readPdf(task.pdfFile.filePath)
            const loadingTask = pdfjsLib.getDocument({ data: buffer.slice(0) })
            const doc = await loadingTask.promise
            try {
              const allHits = await searchKeywordAnchors(doc, kwRules)
              for (const rule of kwRules) {
                const cfg = stampConfigs.find((c) => c.id === rule.stampConfigId)
                if (!cfg) continue
                const hits = allHits.filter((h) => h.ruleId === rule.id)
                if (hits.length === 0) continue
                recordStampId(cfg.id)
                const img = resolveStampImage(cfg, indexOffset, runDate, ctxData).imageBase64
                for (const hit of hits) {
                  const page = await doc.getPage(hit.pageIndex + 1)
                  const vp = page.getViewport({ scale: 1 })
                  const aspect = (cfg.defaultHeight || 1) / Math.max(1, cfg.defaultWidth || 1)
                  const normSize = mmSizeToNormalized(rule.widthMm, rule.widthMm * aspect, vp.width, vp.height)
                  const off = mmSizeToNormalized(
                    Math.abs(rule.offsetXMm),
                    Math.abs(rule.offsetYMm),
                    vp.width,
                    vp.height
                  )
                  const dx = (rule.offsetXMm < 0 ? -1 : 1) * off.width
                  const dy = (rule.offsetYMm < 0 ? -1 : 1) * off.height
                  stampSource.stamps.push({
                    imageBase64: img,
                    position: {
                      x: Math.max(0, Math.min(1 - normSize.width, hit.relativeX - normSize.width / 2 + dx)),
                      y: Math.max(0, Math.min(1 - normSize.height, hit.relativeY - normSize.height / 2 + dy)),
                      width: normSize.width,
                      height: normSize.height,
                      rotation: rule.rotation || 0,
                      pageIndex: hit.pageIndex,
                      opacity: rule.opacity ?? 1,
                    },
                  })
                }
              }
            } finally {
              await doc.destroy()
            }
          } catch (err) {
            console.error('批量关键字定位失败:', task.pdfFile.fileName, err)
          }
        }
      }

      // 模板无印章/水印时回退到当前工作区配置
      if (
        stampSource.stamps.length === 0 &&
        stampSource.crossPageStamps.length === 0 &&
        !stampSource.watermark
      ) {
        const fallback = resolveStampsForExport(indexOffset, runDate, ctxData)
        stampSource = {
          stamps: fallback.stamps,
          crossPageStamps: fallback.crossPageStamps,
          watermark: getCurrentStamps().watermark,
        }
        usedIdSet.clear()
        stampNameSet.clear()
        for (const s of Object.values(curPageStamps).flat()) recordStampId(s.stampConfigId)
        for (const c of curCross) recordStampId(c.stampConfigId)
        templateName = undefined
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
        stampNames: Array.from(stampNameSet),
        usedStampIds: Array.from(usedIdSet),
        templateName,
      })
      pendingIndex++
    }

    setProcessing(true)
    cancelRef.current = false
    let succeededTaskIds = new Set<string>()
    try {
      if (flatten) {
        // 【FEAT-17】扁平化需要渲染进程 Canvas，走渲染进程主导流水线
        succeededTaskIds = await runFlattenPipeline(tasksWithStamps)
      } else {
        const security: BatchSecurityOptions | undefined =
          (signEnabled && certInfo && certPath) || stripMetadata
            ? {
                ...(signEnabled && certInfo && certPath
                  ? {
                      signEnabled: true,
                      certPath,
                      certPassword,
                      signReason: signReason.trim() || undefined,
                      signLocation: signLocation.trim() || undefined,
                    }
                  : {}),
                ...(stripMetadata ? { stripMetadata: true } : {}),
              }
            : undefined
        const results = await window.electronAPI.batchProcess(tasksWithStamps, {
          outputOptions,
          concurrency,
          security,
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
          if (result.success) succeededTaskIds.add(result.taskId)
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
        const successCount = succeededTaskIds.size
        if (cancelledCount > 0) {
          toast.info(`批量处理已停止：完成 ${successCount} 个，已取消 ${cancelledCount} 个`)
        } else if (successCount > 0) {
          toast.success(`批量处理完成，成功 ${successCount} 个文件`)
        }
      }

      // 【FEAT-18】完成后仅针对本次实际用到且成功的编号章按各自次数推进起始序号
      await maybeAdvanceSerialStart(tasksWithStamps, succeededTaskIds)

      // 【FEAT-23】写入签章台账（单条任务独立记录 watermarked 与完整印章名）
      await appendBatchAudit(tasksWithStamps, {
        flattened: flatten,
        signed: signEnabled && !!certInfo,
      })
    } catch (err) {
      console.error('批量处理失败:', err)
      toast.error('批量处理失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setProcessing(false)
      cancelRef.current = false
    }
  }

  const pendingCount = batchTasks.filter((t) => t.status === 'pending').length
  const completedCount = batchTasks.filter((t) => t.status === 'completed').length
  const failedCount = batchTasks.filter((t) => t.status === 'failed' || t.status === 'cancelled').length

  return (
    <div className="bg-white dark:bg-card border-t border-gray-200 dark:border-border">
      {/* 折叠头 */}
      <div
        className="h-10 px-4 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{t('batch.title')}</span>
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
            <Play size={12} /> {t('batch.addFiles')}
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              void handleAddFolder()
            }}
            className="px-2 py-1 text-xs border rounded hover:bg-gray-50 flex items-center gap-1"
            title="递归导入文件夹下所有 PDF"
          >
            <FolderOpen size={12} /> {t('batch.addFolder')}
          </button>
          {batchTasks.length > 0 && (
            <>
              {failedCount > 0 && !processing && (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleRetryFailed()
                  }}
                  className="px-2 py-1 text-xs border border-amber-300 text-amber-700 dark:text-amber-300 rounded hover:bg-amber-50 flex items-center gap-1"
                  title="一键重置所有失败/已取消任务为待处理"
                >
                  <RotateCcw size={12} /> {t('batch.retryFailed', { count: failedCount })}
                </button>
              )}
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
                    cancelRef.current = true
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
                disabled={processing}
                className="px-2 py-1 text-xs text-red-500 hover:underline disabled:opacity-40 flex items-center gap-1"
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
            {/* 【FEAT-70】CSV 变量清单合并 */}
            <div className="flex items-center gap-1 ml-2 pl-2 border-l border-gray-200 dark:border-border">
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleImportCsvVars()}
                className="text-xs border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 rounded px-2 py-0.5 hover:bg-indigo-100 disabled:opacity-40 flex items-center gap-1"
                title="导入 CSV 变量清单，在动态文字章/二维码章中用 {列名} 按文件名或行号自动替换"
              >
                <FileSpreadsheet size={12} />
                {csvTable ? `变量表: ${csvFileName} (${csvTable.rows.length}行)` : '导入 CSV 变量'}
              </button>
              {csvTable && (
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => {
                    setCsvTable(null)
                    setCsvFileName('')
                    toast.info('已清除 CSV 变量清单')
                  }}
                  className="p-0.5 rounded hover:bg-gray-200 text-gray-400 hover:text-red-500"
                  title="清除 CSV 变量清单"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* 【FEAT-17】安全导出：扁平化 + P12 数字签名（折叠子区） */}
          <div className="px-4 py-1.5 border-b border-gray-100 dark:border-border bg-gray-50 dark:bg-secondary/40">
            <button
              onClick={() => setShowSecurity((v) => !v)}
              className="flex items-center gap-1 text-xs text-gray-600 dark:text-muted-foreground hover:text-gray-800 dark:hover:text-foreground"
            >
              {showSecurity ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <ShieldCheck size={13} className="text-emerald-500" />
              安全导出（防篡改扁平化 / P12 数字签名）
              {(flatten || signEnabled) && (
                <span className="ml-1 px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 text-[10px]">
                  {[flatten ? `扁平化 ${flattenDpi}DPI` : '', signEnabled ? '数字签名' : '']
                    .filter(Boolean)
                    .join(' + ')}
                </span>
              )}
            </button>

            {showSecurity && (
              <div className="mt-2 space-y-2">
                {/* 扁平化 */}
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={flatten}
                      onChange={(e) => setFlatten(e.target.checked)}
                      disabled={processing}
                    />
                    <Layers3 size={12} className="text-amber-500" /> 防篡改扁平化
                  </label>
                  {flatten && (
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground">DPI</span>
                      {([150, 200, 300] as const).map((d) => (
                        <button
                          key={d}
                          onClick={() => setFlattenDpi(d)}
                          disabled={processing}
                          className={`px-1.5 py-0.5 text-[11px] rounded border ${
                            flattenDpi === d
                              ? 'bg-amber-500 text-white border-amber-500'
                              : 'bg-white dark:bg-card text-gray-600 dark:text-muted-foreground border-gray-200 dark:border-border'
                          }`}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  )}
                  <span className="text-[11px] text-gray-400">
                    每页栅格化为图像，文字不可选中/提取
                  </span>
                  <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-muted-foreground ml-2">
                    <input
                      type="checkbox"
                      checked={stripMetadata}
                      onChange={(e) => setStripMetadata(e.target.checked)}
                      disabled={processing}
                    />
                    清理敏感元数据
                  </label>
                </div>

                {/* 数字签名 */}
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={signEnabled}
                      onChange={(e) => setSignEnabled(e.target.checked)}
                      disabled={processing}
                    />
                    <ShieldCheck size={12} className="text-emerald-500" /> P12 数字签名
                  </label>
                  {signEnabled && (
                    <>
                      <button
                        onClick={() => void handleSelectCert()}
                        disabled={processing}
                        className="px-2 py-0.5 text-[11px] border rounded hover:bg-white dark:hover:bg-card flex items-center gap-1 dark:border-border"
                      >
                        <FileSearch size={11} /> {certPath ? certPath.split(/[/\\]/).pop() : '选择证书'}
                      </button>
                      <input
                        type="password"
                        value={certPassword}
                        onChange={(e) => {
                          setCertPassword(e.target.value)
                          setCertInfo(null)
                        }}
                        placeholder="证书密码"
                        disabled={processing}
                        className="px-2 py-0.5 text-[11px] border rounded w-32 dark:bg-secondary dark:border-border"
                      />
                      <button
                        onClick={() => void handleVerifyCert()}
                        disabled={verifyingCert || !certPath || processing}
                        className="px-2 py-0.5 text-[11px] bg-emerald-500 text-white rounded hover:bg-emerald-600 disabled:opacity-50 flex items-center gap-1"
                      >
                        {verifyingCert ? <Loader2 size={11} className="animate-spin" /> : '验证证书'}
                      </button>
                      {certInfo && (
                        <>
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                            {certInfo.subjectCN} · 有效至 {new Date(certInfo.validTo).toLocaleDateString()}
                          </span>
                          <input
                            value={signReason}
                            onChange={(e) => setSignReason(e.target.value)}
                            placeholder="签署原因"
                            disabled={processing}
                            className="px-2 py-0.5 text-[11px] border rounded w-32 dark:bg-secondary dark:border-border"
                          />
                          <input
                            value={signLocation}
                            onChange={(e) => setSignLocation(e.target.value)}
                            placeholder="签署地点"
                            disabled={processing}
                            className="px-2 py-0.5 text-[11px] border rounded w-24 dark:bg-secondary dark:border-border"
                          />
                        </>
                      )}
                      {!certInfo && (
                        <span className="text-[11px] text-gray-400">未验证前不会附加签名</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 【FEAT-09/28】任务工具栏：智能路由匹配 / 重试失败 / 导出报告 */}
          <div className="px-4 py-1.5 flex flex-wrap items-center gap-3 border-b border-gray-100 dark:border-border">
            <button
              onClick={() => setShowRouting((v) => !v)}
              className="text-xs text-purple-600 dark:text-purple-400 hover:underline flex items-center gap-1"
            >
              <SlidersHorizontal size={12} /> 文件名路由规则 ({routingRules.filter((r) => r.enabled).length})
            </button>
            {batchTasks.length > 0 && routingRules.length > 0 && (
              <button
                onClick={handleApplyRoutingToAll}
                disabled={processing}
                className="text-xs text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50 flex items-center gap-1"
              >
                <Wand2 size={12} /> 一键智能匹配
              </button>
            )}
            {batchTasks.length > 0 && (
              <>
                <button
                  onClick={handleRetryFailed}
                  disabled={processing}
                  className="text-xs text-blue-600 hover:underline disabled:opacity-50 flex items-center gap-1"
                >
                  <RotateCcw size={12} /> 重试失败/已取消
                </button>
                <button
                  onClick={() => void handleExportReport()}
                  className="text-xs text-blue-600 hover:underline flex items-center gap-1"
                >
                  <FileSpreadsheet size={12} /> 导出报告 (CSV)
                </button>
              </>
            )}
          </div>

          {/* 【FEAT-28】批量文件名 → 模板自动路由规则编辑器 */}
          {showRouting && (
            <div className="px-4 py-2 bg-purple-50/40 dark:bg-purple-950/20 border-b border-gray-100 dark:border-border space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-gray-600 dark:text-muted-foreground">
                  按文件名关键字/正则/通配符自动匹配模板（优先级从上到下）
                </span>
                <button
                  onClick={() =>
                    handleSaveRoutingRules(
                      [
                        ...routingRules,
                        {
                          id: generateId(),
                          name: `规则 ${routingRules.length + 1}`,
                          matchType: 'contains',
                          pattern: '合同,协议',
                          templateId: templates[0]?.id || '',
                          priority: routingRules.length + 1,
                          enabled: true,
                        },
                      ],
                      true
                    )
                  }
                  className="px-2 py-0.5 rounded bg-purple-600 text-white hover:bg-purple-700"
                >
                  + 添加规则
                </button>
              </div>
              {routingRules.length === 0 ? (
                <div className="text-gray-400 py-1">暂无路由规则，点击「+ 添加规则」创建</div>
              ) : (
                routingRules.map((r, idx) => (
                  <div key={r.id} className="flex items-center gap-1.5 flex-wrap">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) => {
                        const next = routingRules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x))
                        handleSaveRoutingRules(next, true)
                      }}
                    />
                    <input
                      value={r.name}
                      onChange={(e) => {
                        const next = routingRules.map((x) => (x.id === r.id ? { ...x, name: e.target.value } : x))
                        handleSaveRoutingRules(next)
                      }}
                      placeholder="规则名"
                      className="border rounded px-1.5 py-0.5 w-24 dark:bg-secondary dark:border-border"
                    />
                    <select
                      value={r.matchType}
                      onChange={(e) => {
                        const next = routingRules.map((x) =>
                          x.id === r.id ? { ...x, matchType: e.target.value as RoutingMatchType } : x
                        )
                        handleSaveRoutingRules(next, true)
                      }}
                      className="border rounded px-1 py-0.5 dark:bg-secondary dark:border-border"
                    >
                      <option value="contains">包含关键字</option>
                      <option value="glob">通配符</option>
                      <option value="regex">正则</option>
                    </select>
                    <input
                      value={r.pattern}
                      onChange={(e) => {
                        const next = routingRules.map((x) =>
                          x.id === r.id ? { ...x, pattern: e.target.value, priority: idx + 1 } : x
                        )
                        handleSaveRoutingRules(next)
                      }}
                      placeholder="合同,协议"
                      className="border rounded px-1.5 py-0.5 flex-1 min-w-[120px] dark:bg-secondary dark:border-border"
                    />
                    <span>→</span>
                    <select
                      value={r.templateId}
                      onChange={(e) => {
                        const next = routingRules.map((x) => (x.id === r.id ? { ...x, templateId: e.target.value } : x))
                        handleSaveRoutingRules(next, true)
                      }}
                      className="border rounded px-1 py-0.5 w-32 dark:bg-secondary dark:border-border"
                    >
                      <option value="">选择模板</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => handleSaveRoutingRules(routingRules.filter((x) => x.id !== r.id), true)}
                      className="text-red-500 hover:text-red-700"
                      title="删除规则"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 任务列表 */}
          {batchTasks.length > 0 && (
            <div className="max-h-60 overflow-auto">
              {batchTasks.map((task, taskIdx) => (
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

                  {/* 【FEAT-28】抽样可视化预检 */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      setPreviewTask({ task, indexOffset: taskIdx })
                    }}
                    title="抽样可视化预检（查看实际落章/关键字/动态编号效果）"
                    className="text-blue-500 hover:text-blue-700 flex-shrink-0"
                  >
                    <Eye size={14} />
                  </button>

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

          {/* 【FEAT-22】多热文件夹规则监控 + 托盘常驻 */}
          <div className="border-t border-gray-200 dark:border-border">
            <div
              className="h-9 px-4 flex items-center justify-between cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50"
              onClick={() => setWatchExpanded(!watchExpanded)}
            >
              <div className="flex items-center gap-2">
                <FolderInput size={14} className="text-gray-500" />
                <span className="text-sm font-medium">自动监控</span>
                <span
                  className={`text-xs px-1.5 py-0.5 rounded-full ${
                    runningCount > 0
                      ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
                      : 'bg-gray-100 text-gray-500 dark:bg-secondary dark:text-muted-foreground'
                  }`}
                >
                  {runningCount > 0 ? `运行中 ${runningCount} 条` : '已停止'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label
                  className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-muted-foreground"
                  onClick={(e) => e.stopPropagation()}
                  title="开机自动静默启动到系统托盘（需同时开启托盘常驻）"
                >
                  <input
                    type="checkbox"
                    checked={openAtLogin}
                    onChange={(e) => {
                      const val = e.target.checked
                      setOpenAtLogin(val)
                      void window.electronAPI.setTraySetting({
                        openAtLogin: val,
                        ...(val ? { minimizeToTray: true } : {}),
                      }).then((p) => {
                        setMinimizeToTray(p.minimizeToTray)
                        toast.success(val ? '已开启开机静默自启' : '已关闭开机自启')
                      })
                    }}
                  />
                  开机自启
                </label>
                <label
                  className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-muted-foreground"
                  onClick={(e) => e.stopPropagation()}
                  title="关闭主窗口时缩到系统托盘，后台继续自动盖章"
                >
                  <input
                    type="checkbox"
                    checked={minimizeToTray}
                    onChange={(e) => void handleToggleTray(e.target.checked)}
                  />
                  关闭窗口驻留托盘
                </label>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    handleNewRule()
                  }}
                  className="px-2 py-1 text-xs bg-blue-500 text-white rounded hover:bg-blue-600 flex items-center gap-1"
                >
                  <Play size={12} /> 新增规则
                </button>
              </div>
            </div>

            {watchExpanded && (
              <div className="px-4 py-2 border-t border-gray-100 dark:border-border bg-gray-50 dark:bg-secondary/40 space-y-2">
                {/* 规则列表 */}
                {rules.length === 0 && !draft && (
                  <div className="text-xs text-gray-400 text-center py-2">
                    暂无规则，点击「新增规则」可为不同目录绑定不同模板
                  </div>
                )}

                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-2 bg-white dark:bg-card border border-gray-200 dark:border-border rounded space-y-1"
                  >
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => void handleToggleRule(rule)}
                        disabled={watchBusy}
                        className={`w-8 h-4 rounded-full relative transition-colors disabled:opacity-50 ${
                          rule.enabled ? 'bg-green-500' : 'bg-gray-300 dark:bg-secondary'
                        }`}
                        title={rule.enabled ? '点击停用' : '点击启用'}
                      >
                        <span
                          className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-all ${
                            rule.enabled ? 'left-4' : 'left-0.5'
                          }`}
                        />
                      </button>
                      <span className="text-xs font-medium truncate flex-1" title={rule.name}>
                        {rule.name}
                      </span>
                      <button
                        onClick={() => void openFailedDrawer(rule.id)}
                        className="text-xs text-amber-600 hover:underline"
                        title="查看 failed/ 隔离目录中的异常文件并一键重投"
                      >
                        隔离队列
                      </button>
                      <button
                        onClick={() => handleEditRule(rule)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        编辑
                      </button>
                      <button
                        onClick={() => void handleDeleteRule(rule)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        删除
                      </button>
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-muted-foreground truncate">
                      监控：{rule.watchDir} → 输出：{rule.outputDir} · 模板：
                      {templates.find((t) => t.id === rule.templateId)?.name || '（已删除）'}
                      {rule.moveToProcessed ? ' · 移入 processed/' : ''}
                      {rule.flatten ? ` · 扁平化 ${rule.flattenDpi || 200}DPI` : ''}
                      {rule.signEnabled && rule.certPath ? ' · P12自动签章' : ''}
                      {rule.stripMetadata ? ' · 清理元数据' : ''}
                      {rule.includePattern ? ` · 含 ${rule.includePattern}` : ''}
                    </div>
                    {/* 【FEAT-65】热文件夹 failed/ 隔离文件可视化与一键重投 */}
                    {failedDrawerRuleId === rule.id && (
                      <div className="mt-1.5 pt-1.5 border-t border-amber-100 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/20 rounded p-2 space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-amber-800 dark:text-amber-300">
                            failed/ 隔离队列（{failedFiles.length}）
                          </span>
                          {failedFiles.length > 0 && (
                            <button
                              type="button"
                              onClick={() => void handleClearFailed(rule.id)}
                              className="text-red-500 hover:underline"
                            >
                              清空隔离
                            </button>
                          )}
                        </div>
                        {loadingFailed ? (
                          <div className="text-gray-400">正在读取隔离目录…</div>
                        ) : failedFiles.length === 0 ? (
                          <div className="text-gray-400">当前无隔离失败文件</div>
                        ) : (
                          failedFiles.map((ff) => (
                            <div
                              key={ff.fileName}
                              className="flex items-center justify-between gap-2 bg-white dark:bg-card px-2 py-1 rounded border border-amber-200/70 dark:border-border"
                            >
                              <div className="min-w-0">
                                <div className="font-medium truncate">{ff.fileName}</div>
                                <div className="text-red-500 truncate" title={ff.errorText}>
                                  {ff.errorText}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleRequeueFailed(rule.id, ff.fileName)}
                                className="px-2 py-0.5 bg-blue-500 text-white rounded hover:bg-blue-600 shrink-0"
                              >
                                重新投递
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {/* 规则编辑表单 */}
                {draft && (
                  <div className="p-2 bg-white dark:bg-card border-2 border-blue-300 dark:border-blue-800 rounded space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">规则名称</span>
                      <input
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        placeholder="如：合同章自动投递"
                        className="text-xs border rounded px-2 py-0.5 flex-1 dark:bg-secondary dark:border-border"
                      />
                      <label className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                        />
                        启用
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">监控目录</span>
                      <button
                        onClick={() => void handleSelectDraftDir('watch')}
                        className="text-xs border rounded px-2 py-0.5 flex-1 truncate hover:bg-gray-50 dark:hover:bg-secondary text-left dark:border-border"
                        title={draft.watchDir}
                      >
                        {draft.watchDir || '选择目录...'}
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">输出目录</span>
                      <button
                        onClick={() => void handleSelectDraftDir('output')}
                        className="text-xs border rounded px-2 py-0.5 flex-1 truncate hover:bg-gray-50 dark:hover:bg-secondary text-left dark:border-border"
                        title={draft.outputDir}
                      >
                        {draft.outputDir || '选择目录（默认与监控目录相同）'}
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">绑定模板</span>
                      <select
                        value={draft.templateId}
                        onChange={(e) => setDraft({ ...draft, templateId: e.target.value })}
                        className="text-xs border rounded px-1 py-0.5 flex-1 dark:bg-secondary dark:border-border"
                      >
                        <option value="">（请选择模板）</option>
                        {templates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.name}
                            {defaultTemplateId === tpl.id ? ' （默认）' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">文件名</span>
                      <input
                        value={draft.namePattern || ''}
                        onChange={(e) => setDraft({ ...draft, namePattern: e.target.value })}
                        placeholder="{name}_盖章"
                        title="支持 {name} {date} {time}"
                        className="text-xs border rounded px-2 py-0.5 w-36 dark:bg-secondary dark:border-border"
                      />
                      <span className="text-xs text-gray-500 dark:text-muted-foreground">同名</span>
                      <select
                        value={draft.conflictStrategy || 'rename'}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            conflictStrategy: e.target.value as 'rename' | 'overwrite' | 'skip',
                          })
                        }
                        className="text-xs border rounded px-1 py-0.5 dark:bg-secondary dark:border-border"
                      >
                        <option value="rename">重命名 (1)(2)</option>
                        <option value="overwrite">覆盖</option>
                        <option value="skip">跳过</option>
                      </select>
                      <label className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={!!draft.moveToProcessed}
                          onChange={(e) => setDraft({ ...draft, moveToProcessed: e.target.checked })}
                        />
                        移入 processed/
                      </label>
                    </div>
                    {/* 【FEAT-29】过滤 / 扁平化 / 隔离 / 系统通知 */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-gray-500 dark:text-muted-foreground w-16">文件过滤</span>
                      <input
                        value={draft.includePattern || ''}
                        onChange={(e) => setDraft({ ...draft, includePattern: e.target.value })}
                        placeholder="包含，如 *合同*.pdf"
                        className="text-xs border rounded px-2 py-0.5 w-36 dark:bg-secondary dark:border-border"
                      />
                      <input
                        value={draft.excludePattern || ''}
                        onChange={(e) => setDraft({ ...draft, excludePattern: e.target.value })}
                        placeholder="排除，如 *草稿*.pdf"
                        className="text-xs border rounded px-2 py-0.5 w-36 dark:bg-secondary dark:border-border"
                      />
                    </div>
                    <div className="flex items-center gap-3 flex-wrap pl-16 text-[11px] text-gray-600 dark:text-muted-foreground">
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={!!draft.recursive}
                          onChange={(e) => setDraft({ ...draft, recursive: e.target.checked })}
                        />
                        监控子目录
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={!!draft.flatten}
                          onChange={(e) => setDraft({ ...draft, flatten: e.target.checked })}
                        />
                        扁平化导出
                      </label>
                      {draft.flatten && (
                        <select
                          value={draft.flattenDpi || 200}
                          onChange={(e) =>
                            setDraft({ ...draft, flattenDpi: Number(e.target.value) as 150 | 200 | 300 })
                          }
                          className="border rounded px-1 py-0.5 dark:bg-secondary dark:border-border"
                        >
                          <option value={150}>150 DPI</option>
                          <option value={200}>200 DPI</option>
                          <option value={300}>300 DPI</option>
                        </select>
                      )}
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={draft.moveFailedToDir !== false}
                          onChange={(e) => setDraft({ ...draft, moveFailedToDir: e.target.checked })}
                        />
                        失败隔离 failed/
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={draft.notify !== false}
                          onChange={(e) => setDraft({ ...draft, notify: e.target.checked })}
                        />
                        桌面通知
                      </label>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={!!draft.stripMetadata}
                          onChange={(e) => setDraft({ ...draft, stripMetadata: e.target.checked })}
                        />
                        清理元数据
                      </label>
                      <label className="flex items-center gap-1" title="通过系统钥匙串/DPAPI 安全加密托管 P12 证书口令">
                        <input
                          type="checkbox"
                          checked={!!draft.signEnabled}
                          disabled={!safeStorageAvailable}
                          onChange={(e) => setDraft({ ...draft, signEnabled: e.target.checked })}
                        />
                        自动 P12 签名{!safeStorageAvailable ? '（系统不支持 safeStorage）' : ''}
                      </label>
                    </div>
                    {draft.signEnabled && (
                      <div className="pl-16 flex items-center gap-2 flex-wrap text-[11px]">
                        <button
                          type="button"
                          onClick={async () => {
                            const p = await window.electronAPI.selectCert()
                            if (p) setDraft({ ...draft, certPath: p, encryptedCertPassword: undefined })
                          }}
                          className="px-2 py-0.5 border rounded hover:bg-gray-50 dark:border-border flex items-center gap-1"
                        >
                          <FileSearch size={11} />
                          {draft.certPath ? draft.certPath.split(/[/\\]/).pop() : '选择 P12 证书'}
                        </button>
                        <input
                          type="password"
                          value={draftCertPassword}
                          onChange={(e) => setDraftCertPassword(e.target.value)}
                          placeholder={draft.encryptedCertPassword ? '已安全托管（留空保持不变）' : '输入证书密码'}
                          className="px-2 py-0.5 border rounded w-40 dark:bg-secondary dark:border-border"
                        />
                        <input
                          value={draft.signReason || ''}
                          onChange={(e) => setDraft({ ...draft, signReason: e.target.value })}
                          placeholder="签署原因（可选）"
                          className="px-2 py-0.5 border rounded w-28 dark:bg-secondary dark:border-border"
                        />
                        <input
                          value={draft.signLocation || ''}
                          onChange={(e) => setDraft({ ...draft, signLocation: e.target.value })}
                          placeholder="地点（可选）"
                          className="px-2 py-0.5 border rounded w-24 dark:bg-secondary dark:border-border"
                        />
                      </div>
                    )}
                    <div className="flex justify-end gap-2 pt-0.5">
                      <button
                        onClick={() => {
                          setDraft(null)
                          setEditingRuleId(null)
                        }}
                        className="px-2 py-0.5 text-xs border rounded hover:bg-gray-50 dark:border-border dark:hover:bg-secondary"
                      >
                        取消
                      </button>
                      <button
                        onClick={() => void handleSaveRule()}
                        disabled={watchBusy}
                        className="px-2 py-0.5 text-xs bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-50"
                      >
                        保存规则
                      </button>
                    </div>
                  </div>
                )}

                {/* 最近 50 条日志（带规则名徽标） */}
                <div className="border-t border-gray-200 dark:border-border pt-1">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs text-gray-500 dark:text-muted-foreground">
                      处理日志（最近 50 条）
                    </span>
                    <button
                      onClick={() => setWatchLogs([])}
                      disabled={watchLogs.length === 0}
                      className="text-[11px] text-gray-500 hover:text-red-500 disabled:opacity-30"
                    >
                      清空日志
                    </button>
                  </div>
                  <div className="max-h-28 overflow-auto bg-white dark:bg-card rounded border border-gray-100 dark:border-border">
                    {watchLogs.length === 0 ? (
                      <div className="px-2 py-3 text-center text-xs text-gray-400">暂无日志</div>
                    ) : (
                      watchLogs.map((log, i) => (
                        <div
                          key={i}
                          className="px-2 py-1 text-xs border-b border-gray-50 dark:border-border last:border-0 flex gap-2 items-center"
                        >
                          <span className="text-gray-400 flex-shrink-0">
                            {new Date(log.time).toLocaleTimeString('zh-CN', { hour12: false })}
                          </span>
                          <span className={log.status === 'success' ? 'text-green-600' : 'text-red-500'}>
                            {log.status === 'success' ? '✓' : '✗'}
                          </span>
                          {log.ruleName && (
                            <span className="text-[10px] px-1 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 flex-shrink-0">
                              {log.ruleName}
                            </span>
                          )}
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
      {/* 【FEAT-28】批量任务抽样可视化预检弹窗 */}
      <Suspense fallback={null}>
        {previewTask && (
          <BatchPreviewModal
            task={previewTask.task}
            indexOffset={previewTask.indexOffset}
            customVars={resolveRowVarsForFile(
              csvTable,
              previewTask.task.pdfFile.fileName,
              previewTask.indexOffset
            )}
            onClose={() => setPreviewTask(null)}
          />
        )}
      </Suspense>
    </div>
  )
}
