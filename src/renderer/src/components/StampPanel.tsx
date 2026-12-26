/**
 * 印章面板组件
 * 管理印章库、模板、骑缝章配置
 */

import { lazy, Suspense, useEffect, useState } from 'react'
import {
  Pencil,
  Scissors,
  Download,
  Upload,
  Sparkles,
  Search,
  X,
  CalendarDays,
  PenLine,
  Star,
  Lock,
  Unlock,
  Hash,
  Share2,
  Pin,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { arrayBufferToBase64, generateId, toImageDataUrl, detectImageMimeType, ensurePdfCompatibleImage } from '../utils/file'
import { clamp } from '../utils/coordinate'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import type { DynamicStampPlacePayload } from './DateStampModal'
import { useI18n } from '../hooks/useI18n'

const StampCutoutModal = lazy(() =>
  import('./StampCutoutModal').then((m) => ({ default: m.StampCutoutModal }))
)
const StampGeneratorModal = lazy(() =>
  import('./StampGeneratorModal').then((m) => ({ default: m.StampGeneratorModal }))
)
const DateStampModal = lazy(() =>
  import('./DateStampModal').then((m) => ({ default: m.DateStampModal }))
)
const PageNumberStampModal = lazy(() =>
  import('./PageNumberStampModal').then((m) => ({ default: m.PageNumberStampModal }))
)
const TemplateImportMapModal = lazy(() =>
  import('./TemplateImportMapModal').then((m) => ({ default: m.TemplateImportMapModal }))
)
const SignaturePadModal = lazy(() =>
  import('./SignaturePadModal').then((m) => ({ default: m.SignaturePadModal }))
)
const PinLockModal = lazy(() =>
  import('./PinLockModal').then((m) => ({ default: m.PinLockModal }))
)
const WatermarkPanel = lazy(() =>
  import('./WatermarkPanel').then((m) => ({ default: m.WatermarkPanel }))
)
import { dynamicStampBadge } from '../../../core/dynamicStamp'
import { isStampPinProtected } from '../../../core/stampPin'
import { buildSharedTemplatePackage, type SharedTemplatePackage } from '../../../core/templateShare'
import { expandStampGroupToPage } from '../../../core/stampGroup'
import { findLockedStampIds } from '../../../core/pinGuard'
import type { StampConfig, CrossPageStampConfig, StampTemplate, StampGroup } from '@shared/index'

/** 【FEAT-07/49/54】预设分类筛选标签（含置顶收藏、文字、防伪、页码分类） */
const CATEGORY_FILTERS = ['全部', '已置顶', '公章', '财务', '签名', '文字', '防伪', '页码', '未分类']

/** 【FEAT-07】按名称关键词自动推断分类 */
function categoryForName(name: string): string {
  if (/公章|公司|合同|章/.test(name)) return '公章'
  if (/财务|发票|银行|税/.test(name)) return '财务'
  if (/签名|签字|手写|姓名/.test(name)) return '签名'
  return '未分类'
}

/** 【FEAT-07】点击分类标签时循环切换到下一个分类 */
function nextCategory(current: string | undefined): string {
  const order = ['公章', '财务', '签名', '文字', '防伪', '页码', '未分类']
  const idx = order.indexOf(current || '未分类')
  return order[(idx + 1) % order.length]
}

interface CutoutTarget {
  base64: string
  mimeType: string
  name: string
  replaceId?: string
}

export function StampPanel() {
  const { t } = useI18n()
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const selectedStampId = useStampStore((s) => s.selectedStampId)
  const selectStamp = useStampStore((s) => s.selectStamp)
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const setStampConfigs = useStampStore((s) => s.setStampConfigs)
  const updateStampConfig = useStampStore((s) => s.updateStampConfig)
  const removeStampConfig = useStampStore((s) => s.removeStampConfig)
  const templates = useStampStore((s) => s.templates)
  const setTemplates = useStampStore((s) => s.setTemplates)
  const loadFromTemplate = useStampStore((s) => s.loadFromTemplate)
  const beginTemplateEdit = useStampStore((s) => s.beginTemplateEdit)
  const deleteTemplate = useStampStore((s) => s.deleteTemplate)
  const defaultTemplateId = useStampStore((s) => s.defaultTemplateId)
  const setDefaultTemplateId = useStampStore((s) => s.setDefaultTemplateId)
  const crossPageStamps = useStampStore((s) => s.crossPageStamps)
  const addCrossPageStamp = useStampStore((s) => s.addCrossPageStamp)
  const removeCrossPageStamp = useStampStore((s) => s.removeCrossPageStamp)
  const updateCrossPageStamp = useStampStore((s) => s.updateCrossPageStamp)
  const pushHistory = useStampStore((s) => s.pushHistory)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const placeStamp = useStampStore((s) => s.placeStamp)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const unlockedStampIds = useStampStore((s) => s.unlockedStampIds)
  const unlockStamp = useStampStore((s) => s.unlockStamp)
  const lockStamp = useStampStore((s) => s.lockStamp)
  const stampGroups = useStampStore((s) => s.stampGroups)
  const removeStampGroup = useStampStore((s) => s.removeStampGroup)

  const [activeTab, setActiveTab] = useState<'stamps' | 'templates' | 'crosspage' | 'watermark'>('stamps')
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [editingTemplateName, setEditingTemplateName] = useState('')
  const [viewingTemplateId, setViewingTemplateId] = useState<string | null>(null)
  // 【FEAT-07】搜索 / 分类筛选 / 重命名 / 弹窗状态
  const [searchText, setSearchText] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('全部')
  const [renamingStampId, setRenamingStampId] = useState<string | null>(null)
  const [renamingStampName, setRenamingStampName] = useState('')
  const [cutoutTarget, setCutoutTarget] = useState<CutoutTarget | null>(null)
  const [showGenerator, setShowGenerator] = useState(false)
  // 【FEAT-72】加密备份导出/导入密码弹窗状态
  const [bundlePwdModal, setBundlePwdModal] = useState<{
    mode: 'export' | 'import'
    filePath?: string
  } | null>(null)
  const [bundlePwd, setBundlePwd] = useState('')
  const [bundlePwdConfirm, setBundlePwdConfirm] = useState('')
  const [bundleBusy, setBundleBusy] = useState(false)
  // 【FEAT-13/49】日期章 / 页码章 / 手写签名弹窗
  const [showDateStamp, setShowDateStamp] = useState(false)
  const [showPageNumberStamp, setShowPageNumberStamp] = useState(false)
  const [showSignaturePad, setShowSignaturePad] = useState(false)
  // 【FEAT-35】PIN 锁弹窗状态
  const [pinModal, setPinModal] = useState<{ mode: 'unlock' | 'configure'; stamp: StampConfig } | null>(null)
  // 【FEAT-50】单模板分享包导入弹窗
  const [importingSharePkg, setImportingSharePkg] = useState<SharedTemplatePackage | null>(null)

  /** 【FEAT-50】导出单模板分享包（完整或脱敏） */
  const handleExportTemplateShare = async (tpl: StampTemplate, includeStamps: boolean) => {
    try {
      const pkg = buildSharedTemplatePackage(tpl, stampConfigs, { includeStamps })
      const suffix = includeStamps ? '完整包' : '脱敏布局包'
      const saved = await window.electronAPI.exportTemplateShare(pkg, `${tpl.name}_${suffix}`)
      if (saved) {
        toast.success(`模板分享包已导出：${saved.split(/[/\\]/).pop()}`)
      }
    } catch (err) {
      toast.error('导出模板分享包失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-50】打开并解析单模板分享包 */
  const handleOpenTemplateShare = async () => {
    try {
      const res = await window.electronAPI.importTemplateShare()
      if (!res) return
      setImportingSharePkg(res.pkg)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入模板分享包失败')
    }
  }

  /** 【FEAT-50】确认导入单模板分享包 */
  const handleConfirmTemplateShareImport = async (payload: {
    newStamps: StampConfig[]
    template: StampTemplate
  }) => {
    try {
      if (payload.newStamps.length > 0) {
        const nextStamps = [...stampConfigs, ...payload.newStamps]
        setStampConfigs(nextStamps)
        await window.electronAPI.saveStamps(nextStamps)
      }
      await window.electronAPI.saveTemplate(payload.template)
      const latestTemplates = await window.electronAPI.listTemplates()
      setTemplates(latestTemplates)
      setImportingSharePkg(null)
      toast.success(
        `已导入模板「${payload.template.name}」` +
          (payload.newStamps.length > 0 ? `（含 ${payload.newStamps.length} 枚新印章）` : '')
      )
    } catch (err) {
      toast.error('保存导入模板失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-61】一键整组放置印章组合到当前页 */
  const handlePlaceStampGroup = (group: StampGroup) => {
    if (!pdfFile) {
      toast.warning('请先打开 PDF 文档后再放置印章组合')
      return
    }
    const locked = findLockedStampIds(
      group.items.map((i) => i.stampConfigId),
      stampConfigs,
      unlockedStampIds
    )
    if (locked.length > 0) {
      toast.warning('组合内含受 PIN 保护的未解锁印章，请先解锁后再放置')
      return
    }
    const pageIdx = currentPageSafe()
    const expanded = expandStampGroupToPage(group, pageIdx)
    for (const item of expanded) {
      placeStamp(pageIdx, item)
    }
    toast.success(`已整组放置「${group.name}」（${expanded.length} 枚）`)
  }

  /** 【FEAT-54】切换印章置顶状态 */
  const handleTogglePinStamp = (config: StampConfig) => {
    updateStampConfig(config.id, { pinned: !config.pinned })
  }

  /** 【FEAT-54】调整印章顺序（在当前排序中上移或下移一位） */
  const handleMoveStampOrder = (stampId: string, delta: -1 | 1) => {
    const ordered = [...stampConfigs].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    })
    const idx = ordered.findIndex((c) => c.id === stampId)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= ordered.length) return
    const swapped = [...ordered]
    const [moved] = swapped.splice(idx, 1)
    swapped.splice(target, 0, moved)
    const normalized = swapped.map((c, i) => ({ ...c, sortOrder: i }))
    setStampConfigs(normalized)
    void window.electronAPI.saveStamps(normalized)
  }

  // 查看的模板若被删除，安全退出详情页（不在 render 期直接 setState）
  useEffect(() => {
    if (viewingTemplateId && !templates.some((t) => t.id === viewingTemplateId)) {
      setViewingTemplateId(null)
    }
  }, [viewingTemplateId, templates])

  /** 添加印章(从文件选择)：BUG-07 按真实 MIME 解码，非 PNG/JPG 自动转 PNG 确保主进程导出兼容 */
  const handleAddStamp = async () => {
    const filePath = await window.electronAPI.selectStamp()
    if (!filePath) return

    try {
      const buffer = await window.electronAPI.readFile(filePath)
      const rawBase64 = arrayBufferToBase64(buffer)
      const detectedMime = detectImageMimeType(rawBase64)
      const normalized = await ensurePdfCompatibleImage(rawBase64, detectedMime)

      const name = filePath.split(/[/\\]/).pop() || '印章'
      const config: StampConfig = {
        id: generateId(),
        name,
        imageBase64: normalized.base64,
        imagePath: filePath,
        mimeType: normalized.mimeType,
        defaultWidth: normalized.width,
        defaultHeight: normalized.height,
        // 【FEAT-07/02】按名称关键词自动推断分类
        category: categoryForName(name),
        createdAt: Date.now(),
      }

      addStampConfig(config)
      toast.success(`已添加印章：${config.name}`)
    } catch (err) {
      console.error('添加印章失败:', err)
      toast.error('添加印章失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-05】选择图片进入抠图弹窗（不直接保存原图） */
  const handleAddStampForCutout = async () => {
    const filePath = await window.electronAPI.selectStamp()
    if (!filePath) return
    try {
      const buffer = await window.electronAPI.readFile(filePath)
      const base64 = arrayBufferToBase64(buffer)
      const mimeType = detectImageMimeType(base64)
      setCutoutTarget({
        base64,
        mimeType,
        name: filePath.split(/[/\\]/).pop() || '实拍印章',
      })
    } catch (err) {
      toast.error('读取图片失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 【FEAT-07 / FEAT-72】导出印章库 + 模板备份（弹出加密密码选项，留空则为明文 JSON） */
  const handleExportBundle = () => {
    setBundlePwd('')
    setBundlePwdConfirm('')
    setBundlePwdModal({ mode: 'export' })
  }

  const executeExportBundle = async (password?: string) => {
    setBundleBusy(true)
    try {
      const saved = await window.electronAPI.exportBundle(password)
      if (saved) {
        toast.success(password ? `加密备份已导出：${saved}` : `备份已导出：${saved}`)
      }
      setBundlePwdModal(null)
      setBundlePwd('')
      setBundlePwdConfirm('')
    } catch (err) {
      toast.error('导出失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      setBundleBusy(false)
    }
  }

  /** 【FEAT-07 / FEAT-72】导入备份（自动检测加密包并提示输入解密密码，按 ID 合并去重） */
  const handleImportBundle = async () => {
    const filePath = await window.electronAPI.selectBundle()
    if (!filePath) return
    try {
      const encrypted = await window.electronAPI.isBundleEncrypted(filePath)
      if (encrypted) {
        setBundlePwd('')
        setBundlePwdModal({ mode: 'import', filePath })
        return
      }
      await executeImportBundle(filePath)
    } catch (err) {
      toast.error('导入失败：' + (err instanceof Error ? err.message : '文件格式错误'))
    }
  }

  const executeImportBundle = async (filePath: string, password?: string) => {
    setBundleBusy(true)
    try {
      const result = await window.electronAPI.importBundle(filePath, password)
      const [freshStamps, freshTemplates] = await Promise.all([
        window.electronAPI.loadStamps(),
        window.electronAPI.listTemplates(),
      ])
      setStampConfigs(freshStamps)
      setTemplates(freshTemplates)
      setBundlePwdModal(null)
      setBundlePwd('')
      toast.success(`导入完成：新增 ${result.stamps} 枚印章、${result.templates} 个模板`)
    } catch (err) {
      toast.error('导入失败：' + (err instanceof Error ? err.message : '密码错误或文件格式无效'))
    } finally {
      setBundleBusy(false)
    }
  }

  /** 【FEAT-07】开始重命名印章 */
  const handleStartRenameStamp = (config: StampConfig) => {
    setRenamingStampId(config.id)
    setRenamingStampName(config.name)
  }

  /** 【FEAT-07】保存印章重命名 */
  const handleSaveRenameStamp = (id: string) => {
    const name = renamingStampName.trim()
    if (name) updateStampConfig(id, { name })
    setRenamingStampId(null)
  }

  /** 【FEAT-07】从已有印章进入抠图（覆盖原图） */
  const handleCutoutExisting = (config: StampConfig) => {
    setCutoutTarget({
      base64: config.imageBase64,
      mimeType: config.mimeType || 'image/png',
      name: config.name,
      replaceId: config.id,
    })
  }

  /** 删除模板（BUG-14：非阻塞确认） */
  const handleDeleteTemplate = async (templateId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const ok = await confirmDialog({
      title: '删除模板',
      message: '确定删除此模板？此操作不可撤销。',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    await window.electronAPI.deleteTemplate(templateId)
    deleteTemplate(templateId)
    toast.info('模板已删除')
  }

  /** 开始重命名模板 */
  const handleStartRename = (tpl: { id: string; name: string }, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingTemplateId(tpl.id)
    setEditingTemplateName(tpl.name)
  }

  /** 切换默认模板 */
  const handleToggleDefault = async (templateId: string) => {
    const newDefaultId = defaultTemplateId === templateId ? null : templateId
    setDefaultTemplateId(newDefaultId)
    // 同步更新模板的 isDefault 字段并持久化
    const currentTemplates = useStampStore.getState().templates
    for (const t of currentTemplates) {
      const updated = { ...t, isDefault: t.id === newDefaultId }
      await window.electronAPI.saveTemplate(updated)
    }
    const fresh = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(fresh)
  }

  /** 保存重命名 */
  const handleSaveRename = async (templateId: string) => {
    if (!editingTemplateName.trim()) {
      setEditingTemplateId(null)
      return
    }
    const tpl = templates.find((t) => t.id === templateId)
    if (!tpl) return
    const updated = { ...tpl, name: editingTemplateName.trim() }
    await window.electronAPI.saveTemplate(updated)
    const fresh = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(fresh)
    setEditingTemplateId(null)
  }

  /** 【FEAT-13/18】日期章 / 编号章放置到当前页：先建配置再按 40mm 物理宽度放置到右下 */
  const handleDateStampPlace = (payload: DynamicStampPlacePayload) => {
    const { base64, width, height, spec } = payload
    const config: StampConfig = {
      id: generateId(),
      name: `动态章_${Date.now()}`,
      imageBase64: base64,
      mimeType: 'image/png',
      defaultWidth: width,
      defaultHeight: height,
      defaultWidthMm: 40,
      category: spec.kind === 'qr' ? '防伪' : spec.kind === 'text' ? '文字' : '公章',
      createdAt: Date.now(),
      // 【FEAT-18/26/27】放置到画布的动态章同样保留动态规格，导出时按当天/序号/哈希重绘
      ...(spec.kind !== 'date' || spec.useCurrentDate
        ? { dynamicSpec: spec, renderedAt: Date.now() }
        : {}),
    }
    addStampConfig(config)
    const pageW = currentPageSizePt.widthPt || 595.28
    const pageH = currentPageSizePt.heightPt || 841.89
    // 40mm 对应物理宽度，换算为页面归一化比例
    const normW = Math.min(0.4, (40 * 2.83464567) / pageW)
    const normH = (normW * pageW * (height / width)) / pageH
    placeStamp(currentPageSafe(), {
      stampConfigId: config.id,
      position: {
        x: clamp(0.95 - normW, 0, 1),
        y: clamp(0.92 - normH, 0, 1),
        width: normW,
        height: normH,
        rotation: 0,
        pageIndex: currentPageSafe(),
        opacity: 1,
      },
    })
  }

  /** 当前页码（未打开 PDF 时为 0） */
  const currentPageSafe = () => useStampStore.getState().currentPage

  /** 【FEAT-19】载入已有模板进入可视化编辑（需先打开参考 PDF） */
  const handleLoadTemplateForEdit = (tpl: { id: string; name: string }) => {
    const full = templates.find((t) => t.id === tpl.id)
    if (!full) return
    if (!pdfFile) {
      toast.warning('请先打开一份参考 PDF，再进入模板编辑')
      return
    }
    beginTemplateEdit(full)
    setViewingTemplateId(null)
    toast.success(`已载入模板「${full.name}」，微调后点击顶部「更新原模板」`)
  }

  /** 添加骑缝章（BUG-01：补唯一 id，参数走编辑控件） */
  const handleAddCrossPageStamp = () => {
    if (!selectedStampId || !pdfFile) return
    const config: CrossPageStampConfig = {
      id: generateId(),
      stampConfigId: selectedStampId,
      side: 'right',
      heightPercent: 0.3,
      topPercent: 0.35,
    }
    addCrossPageStamp(config)
    setActiveTab('crosspage')
  }

  /** BUG-01 / FEAT-01：更新骑缝章参数（夹取到 0-1，页码夹取到合法范围，滑块拖动可不重复压栈） */
  const handleUpdateCrossPage = (
    id: string,
    patch: Partial<CrossPageStampConfig>,
    recordHistory = true
  ) => {
    const maxPage = pdfFile ? pdfFile.pageCount - 1 : 0
    const normalized: Partial<CrossPageStampConfig> = { ...patch }
    if (patch.heightPercent != null && Number.isFinite(patch.heightPercent)) {
      normalized.heightPercent = clamp(patch.heightPercent, 0.05, 1)
    }
    if (patch.topPercent != null && Number.isFinite(patch.topPercent)) {
      normalized.topPercent = clamp(patch.topPercent, 0, 1)
    }
    if (patch.opacity != null && Number.isFinite(patch.opacity)) {
      normalized.opacity = clamp(patch.opacity, 0.1, 1)
    }
    if (patch.startPage != null && Number.isFinite(patch.startPage)) {
      normalized.startPage = Math.round(clamp(patch.startPage, 0, maxPage))
    }
    if (patch.endPage != null && Number.isFinite(patch.endPage)) {
      normalized.endPage = Math.round(clamp(patch.endPage, 0, maxPage))
    }
    updateCrossPageStamp(id, normalized, recordHistory)
  }

  return (
    <div className="flex flex-col h-full">
      {/* Tab 切换 */}
      <div className="flex border-b border-gray-200">
        {[
          { key: 'stamps', label: t('panel.stamps') },
          { key: 'templates', label: t('panel.templates') },
          { key: 'crosspage', label: t('panel.crosspage') },
          { key: 'watermark', label: t('panel.watermark') },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key as typeof activeTab)}
            className={`flex-1 py-2 text-xs font-medium transition-colors ${
              activeTab === tab.key
                ? 'text-blue-600 border-b-2 border-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 内容 */}
      <div className="flex-1 overflow-auto p-3">
        {/* 印章库 */}
        {activeTab === 'stamps' && (
          <div className="space-y-3">
            {/* 【FEAT-07】搜索框 */}
            <div className="relative">
              <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={t('panel.searchPlaceholder')}
                className="w-full pl-7 pr-7 py-1.5 text-xs border border-gray-200 rounded-lg outline-none focus:border-blue-400"
              />
              {searchText && (
                <button onClick={() => setSearchText('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400">
                  <X size={13} />
                </button>
              )}
            </div>

            {/* 【FEAT-07】分类筛选标签 */}
            <div className="flex flex-wrap gap-1">
              {CATEGORY_FILTERS.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2 py-0.5 text-xs rounded-full border transition-colors ${
                    categoryFilter === cat
                      ? 'bg-blue-500 text-white border-blue-500'
                      : 'bg-white text-gray-500 border-gray-200 hover:border-blue-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* 【FEAT-06/05】添加 / 生成 / 抠图 入口 */}
            <div className="grid grid-cols-3 gap-1.5">
              <button onClick={handleAddStamp} className="py-1.5 text-xs border border-dashed border-gray-300 rounded text-gray-500 hover:border-blue-400 hover:text-blue-500">
                {t('panel.addImage')}
              </button>
              <button onClick={() => setShowGenerator(true)} className="py-1.5 text-xs border border-blue-200 rounded text-blue-600 hover:bg-blue-50 flex items-center justify-center gap-0.5">
                <Sparkles size={12} /> {t('panel.generate')}
              </button>
              <button
                onClick={handleAddStampForCutout}
                className="py-1.5 text-xs border border-emerald-200 rounded text-emerald-600 hover:bg-emerald-50 flex items-center justify-center gap-0.5"
              >
                <Scissors size={12} /> {t('panel.cutout')}
              </button>
            </div>

            {/* 【FEAT-13/49】日期章 / 页码章 / 手写签名入口 */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={() => setShowDateStamp(true)}
                className="py-1.5 text-xs border border-amber-200 rounded text-amber-600 hover:bg-amber-50 flex items-center justify-center gap-0.5"
              >
                <CalendarDays size={12} /> {t('panel.dateStamp')}
              </button>
              <button
                onClick={() => setShowPageNumberStamp(true)}
                className="py-1.5 text-xs border border-indigo-200 rounded text-indigo-600 hover:bg-indigo-50 flex items-center justify-center gap-0.5"
              >
                <Hash size={12} /> {t('panel.pageNumberStamp')}
              </button>
              <button
                onClick={() => setShowSignaturePad(true)}
                className="py-1.5 text-xs border border-purple-200 rounded text-purple-600 hover:bg-purple-50 flex items-center justify-center gap-0.5"
              >
                <PenLine size={12} /> {t('panel.signaturePad')}
              </button>
            </div>

            {/* 【FEAT-07】备份导出 / 导入 */}
            <div className="flex gap-1.5">
              <button onClick={handleExportBundle} className="flex-1 py-1.5 text-xs border border-gray-200 rounded text-gray-600 hover:bg-gray-50 flex items-center justify-center gap-1">
                <Download size={12} /> {t('panel.exportBackup')}
              </button>
              <button onClick={handleImportBundle} className="flex-1 py-1.5 text-xs border border-gray-200 rounded text-gray-600 hover:bg-gray-50 flex items-center justify-center gap-1">
                <Upload size={12} /> {t('panel.importBackup')}
              </button>
            </div>

            {/* 【FEAT-61】印章组合预设（多选保存的落款套件） */}
            {stampGroups.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-gray-100 dark:border-border">
                <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                  落款组合套件（{stampGroups.length}）
                </div>
                <div className="space-y-1">
                  {stampGroups.map((grp) => (
                    <div
                      key={grp.id}
                      className="flex items-center justify-between gap-1 px-2 py-1.5 rounded border border-indigo-100 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handlePlaceStampGroup(grp)}
                        className="flex-1 text-left truncate hover:text-indigo-700 font-medium"
                        title="点击一键整组落章到当前页"
                      >
                        {grp.name} ({grp.items.length}枚)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeStampGroup(grp.id)
                          toast.info(`已删除组合：${grp.name}`)
                        }}
                        className="text-gray-400 hover:text-red-500 p-0.5"
                        title="删除组合"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 印章网格（按置顶优先 + 自定义顺序 + 搜索 + 分类过滤） */}
            <div className="grid grid-cols-2 gap-2">
              {[...stampConfigs]
                .sort((a, b) => {
                  if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
                  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
                })
                .filter((c) => (searchText ? c.name.toLowerCase().includes(searchText.toLowerCase()) : true))
                .filter((c) => {
                  if (categoryFilter === '全部') return true
                  if (categoryFilter === '已置顶') return Boolean(c.pinned)
                  const cat = c.category || '未分类'
                  return cat === categoryFilter || (categoryFilter === '未分类' && !c.category)
                })
                .map((config) => {
                  const pinProtected = isStampPinProtected(config)
                  const isUnlocked = unlockedStampIds.includes(config.id)
                  const isLocked = pinProtected && !isUnlocked
                  return (
                  <div
                    key={config.id}
                    onClick={() => {
                      if (isLocked) {
                        setPinModal({ mode: 'unlock', stamp: config })
                        return
                      }
                      selectStamp(selectedStampId === config.id ? null : config.id)
                    }}
                    className={`relative p-2 border rounded-lg cursor-pointer transition-all group ${
                      selectedStampId === config.id
                        ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200'
                        : config.pinned
                          ? 'border-amber-300 bg-amber-50/30 hover:border-amber-400'
                          : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    {renamingStampId === config.id ? (
                      <input
                        value={renamingStampName}
                        onChange={(e) => setRenamingStampName(e.target.value)}
                        onBlur={() => handleSaveRenameStamp(config.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveRenameStamp(config.id)
                          if (e.key === 'Escape') setRenamingStampId(null)
                        }}
                        onClick={(e) => e.stopPropagation()}
                        autoFocus
                        className="w-full text-xs border border-blue-400 rounded px-1 outline-none"
                      />
                    ) : (
                      <img
                        src={toImageDataUrl(config.imageBase64, config.mimeType)}
                        alt={config.name}
                        className="w-full aspect-square object-contain"
                        draggable={false}
                      />
                    )}
                    <p className="text-xs text-gray-600 mt-1 truncate">{config.name}</p>
                    {/* 【FEAT-18】动态章徽标 */}
                    {dynamicStampBadge(config.dynamicSpec) && (
                      <span className="absolute top-1 left-1 text-[10px] leading-none px-1 py-0.5 rounded bg-amber-100 text-amber-700 border border-amber-200">
                        {dynamicStampBadge(config.dynamicSpec)}
                      </span>
                    )}
                    {/* 【FEAT-35】PIN 保护徽标 */}
                    {pinProtected && (
                      <span
                        className={`absolute bottom-1 right-1 p-0.5 rounded border ${
                          isLocked
                            ? 'bg-amber-100 text-amber-700 border-amber-200'
                            : 'bg-emerald-50 text-emerald-600 border-emerald-200'
                        }`}
                        title={isLocked ? '已锁定，点击使用前需输入 PIN' : '当前会话已解锁'}
                      >
                        {isLocked ? <Lock size={10} /> : <Unlock size={10} />}
                      </span>
                    )}
                    {/* 【FEAT-07】分类标签 */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        if (isLocked) {
                          setPinModal({ mode: 'unlock', stamp: config })
                          toast.warning('该印章受 PIN 保护，请先解锁后再修改分类')
                          return
                        }
                        updateStampConfig(config.id, { category: nextCategory(config.category) })
                      }}
                      className="absolute bottom-1 left-1 text-[10px] px-1 py-0.5 rounded bg-gray-100 text-gray-500 hover:bg-blue-100"
                      title="点击切换分类"
                    >
                      {config.category || '未分类'}
                    </button>
                    {/* 操作按钮组：置顶 / 顺序 / PIN锁 / 重命名 / 抠图 / 删除 */}
                    <div className="absolute top-1 right-1 flex flex-wrap justify-end gap-0.5 max-w-[92%] opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleTogglePinStamp(config)
                        }}
                        className={`w-5 h-5 rounded-full text-xs flex items-center justify-center shadow ${
                          config.pinned ? 'bg-amber-500 text-white' : 'bg-white text-amber-500'
                        }`}
                        title={config.pinned ? '取消置顶' : '置顶常用印章'}
                      >
                        <Pin size={10} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleMoveStampOrder(config.id, -1)
                        }}
                        className="w-5 h-5 bg-white text-gray-600 rounded-full text-xs flex items-center justify-center shadow"
                        title="前移一位"
                      >
                        <ArrowUp size={10} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleMoveStampOrder(config.id, 1)
                        }}
                        className="w-5 h-5 bg-white text-gray-600 rounded-full text-xs flex items-center justify-center shadow"
                        title="后移一位"
                      >
                        <ArrowDown size={10} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          if (pinProtected && isUnlocked) {
                            lockStamp(config.id)
                            toast.info(`已重新锁定：${config.name}`)
                          } else {
                            setPinModal({ mode: 'configure', stamp: config })
                          }
                        }}
                        className="w-5 h-5 bg-white text-amber-600 rounded-full text-xs flex items-center justify-center shadow"
                        title={pinProtected && isUnlocked ? '重新锁定' : '设置/管理 PIN 锁'}
                      >
                        {pinProtected && isUnlocked ? <Unlock size={11} /> : <Lock size={11} />}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          if (isLocked) {
                            setPinModal({ mode: 'unlock', stamp: config })
                            toast.warning('该印章受 PIN 保护，请先解锁后再重命名')
                            return
                          }
                          handleStartRenameStamp(config)
                        }}
                        className="w-5 h-5 bg-white text-blue-500 rounded-full text-xs flex items-center justify-center shadow"
                        title="重命名"
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          if (isLocked) {
                            setPinModal({ mode: 'unlock', stamp: config })
                            toast.warning('该印章受 PIN 保护，请先解锁后再抠图')
                            return
                          }
                          handleCutoutExisting(config)
                        }}
                        className="w-5 h-5 bg-white text-emerald-500 rounded-full text-xs flex items-center justify-center shadow"
                        title="抠图去底"
                      >
                        <Scissors size={11} />
                      </button>
                      <button
                        onClick={async (e) => {
                          e.stopPropagation()
                          if (isLocked) {
                            setPinModal({ mode: 'unlock', stamp: config })
                            toast.warning('该印章受 PIN 保护，请先解锁后再删除')
                            return
                          }
                          const referencingTemplates = templates.filter(
                            (tpl) =>
                              tpl.stamps.some((s) => s.stampConfigId === config.id) ||
                              (tpl.crossPageStamps || []).some((c) => c.stampConfigId === config.id) ||
                              (tpl.keywordRules || []).some((k) => k.stampConfigId === config.id)
                          )
                          if (referencingTemplates.length > 0) {
                            const names = referencingTemplates.map((t) => `"${t.name}"`).join('、')
                            toast.warning(`无法删除，该印章被以下模板引用：${names}；请先删除相关模板`)
                            return
                          }
                          const curState = useStampStore.getState()
                          const usedInWorkspace =
                            Object.values(curState.pageStamps).flat().some((s) => s.stampConfigId === config.id) ||
                            curState.crossPageStamps.some((c) => c.stampConfigId === config.id) ||
                            curState.tabs.some(
                              (t) =>
                                Object.values(t.pageStamps).flat().some((s) => s.stampConfigId === config.id) ||
                                t.crossPageStamps.some((c) => c.stampConfigId === config.id)
                            )
                          const ok = await confirmDialog({
                            title: '删除印章',
                            message: usedInWorkspace
                              ? `印章「${config.name}」当前已放置在打开的文档中，删除将一并移除已放置的实例。确定删除吗？`
                              : `确定永久删除印章「${config.name}」吗？`,
                            confirmText: '删除',
                            danger: true,
                          })
                          if (!ok) return
                          removeStampConfig(config.id)
                          toast.info('印章已删除')
                        }}
                        className="w-5 h-5 bg-red-500 text-white rounded-full text-xs flex items-center justify-center shadow"
                        title="删除"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>
                  )
                })}
            </div>

            {stampConfigs.length === 0 && (
              <p className="text-xs text-gray-400 text-center py-4">印章库为空，请先添加或生成印章</p>
            )}
            {stampConfigs.length > 0 && (
              <p className="text-xs text-gray-400 text-center">点击选中印章，然后在PDF上点击放置</p>
            )}
          </div>
        )}

        {/* 模板列表 */}
        {activeTab === 'templates' && !viewingTemplateId && (
          <div className="space-y-2">
            {/* 【FEAT-50】导入单模板分享包入口 */}
            <button
              onClick={() => void handleOpenTemplateShare()}
              className="w-full py-1.5 text-xs border border-dashed border-blue-300 text-blue-600 rounded-lg hover:bg-blue-50 flex items-center justify-center gap-1"
            >
              <Upload size={12} /> {t('panel.importTemplateShare')}
            </button>
            {templates.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">
                暂无保存的模板
              </p>
            ) : (
              templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer group"
                  onClick={() => setViewingTemplateId(tpl.id)}
                >
                  {editingTemplateId === tpl.id ? (
                    <input
                      type="text"
                      value={editingTemplateName}
                      onChange={(e) => setEditingTemplateName(e.target.value)}
                      onBlur={() => handleSaveRename(tpl.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveRename(tpl.id)
                        if (e.key === 'Escape') setEditingTemplateId(null)
                      }}
                      onClick={(e) => e.stopPropagation()}
                      autoFocus
                      className="w-full text-sm font-medium border border-blue-400 rounded px-1 py-0.5 outline-none"
                    />
                  ) : (
                    <p className="text-sm font-medium">{tpl.name}</p>
                  )}
                  <div className="flex items-center justify-between mt-1">
                    <p className="text-xs text-gray-400">
                      {tpl.stamps.length} 个印章
                      {tpl.crossPageStamps && tpl.crossPageStamps.length > 0 &&
                        ` · ${tpl.crossPageStamps.length} 个骑缝章`} ·{' '}
                      {new Date(tpl.createdAt).toLocaleDateString()}
                      {defaultTemplateId === tpl.id && (
                        <span className="ml-1 inline-flex items-center gap-0.5 text-amber-600">
                          <Star size={11} fill="currentColor" /> 默认
                        </span>
                      )}
                    </p>
                    <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      {/* 【FEAT-19】载入编辑：回显到画布后可原地更新 */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          handleLoadTemplateForEdit(tpl)
                        }}
                        className="text-xs text-emerald-600 hover:underline"
                        title="载入到画布进行可视化微调"
                      >
                        载入编辑
                      </button>
                      <button
                        onClick={(e) => handleStartRename(tpl, e)}
                        className="text-xs text-blue-500 hover:underline"
                      >
                        重命名
                      </button>
                      <button
                        onClick={(e) => handleDeleteTemplate(tpl.id, e)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* 模板详情 */}
        {activeTab === 'templates' && viewingTemplateId && (() => {
          const tpl = templates.find((t) => t.id === viewingTemplateId)
          if (!tpl) return null
          // 按页码分组
          const stampsByPage: Record<number, typeof tpl.stamps> = {}
          for (const stamp of tpl.stamps) {
            const page = stamp.position.pageIndex
            if (!stampsByPage[page]) stampsByPage[page] = []
            stampsByPage[page].push(stamp)
          }
          const sortedPages = Object.keys(stampsByPage).map(Number).sort((a, b) => a - b)

          return (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setViewingTemplateId(null)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  ← 返回
                </button>
                <h3 className="text-sm font-semibold flex-1 truncate">{tpl.name}</h3>
              </div>

              <div className="text-xs text-gray-400">
                {tpl.stamps.length} 个印章
                {tpl.crossPageStamps && tpl.crossPageStamps.length > 0 &&
                  ` · ${tpl.crossPageStamps.length} 个骑缝章`} · 创建于 {new Date(tpl.createdAt).toLocaleString()}
              </div>

              {sortedPages.map((pageIdx) => (
                <div key={pageIdx} className="space-y-2">
                  <h4 className="text-xs font-medium text-gray-500">第 {pageIdx + 1} 页</h4>
                  {stampsByPage[pageIdx].map((stamp) => {
                    const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
                    return (
                      <div
                        key={stamp.id}
                        className="flex items-center gap-2 p-2 border border-gray-100 rounded bg-gray-50"
                      >
                        {config ? (
                          <img
                            src={toImageDataUrl(config.imageBase64, config.mimeType)}
                            alt={config.name}
                            className="w-10 h-10 object-contain flex-shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 bg-gray-200 rounded flex items-center justify-center text-xs text-gray-400 flex-shrink-0">
                            ?
                          </div>
                        )}
                        <div className="text-xs text-gray-600 min-w-0">
                          <p className="truncate">{config?.name || '已删除的印章'}</p>
                          <p className="text-gray-400">
                            位置: ({Math.round(stamp.position.x * 100)}%, {Math.round(stamp.position.y * 100)}%)
                            {stamp.position.rotation !== 0 && ` · 旋转${stamp.position.rotation}°`}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}

              {/* BUG-01：模板详情中展示骑缝章配置 */}
              {(tpl.crossPageStamps || []).length > 0 && (
                <div className="space-y-1">
                  <h4 className="text-xs font-medium text-gray-500">骑缝章</h4>
                  {tpl.crossPageStamps!.map((cps) => {
                    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
                    return (
                      <div key={cps.id} className="text-xs text-gray-600 p-2 border border-gray-100 rounded bg-gray-50">
                        {config?.name || '已删除的印章'} · {cps.side === 'left' ? '左侧' : '右侧'} ·
                        高度 {Math.round(cps.heightPercent * 100)}%
                      </div>
                    )
                  })}
                </div>
              )}

              <button
                onClick={() => handleToggleDefault(tpl.id)}
                className={`w-full py-2 text-sm rounded-lg transition-colors ${
                  defaultTemplateId === tpl.id
                    ? 'bg-amber-100 text-amber-700 border border-amber-300 hover:bg-amber-200'
                    : 'border border-gray-300 text-gray-600 hover:bg-gray-50'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  <Star size={12} fill={defaultTemplateId === tpl.id ? 'currentColor' : 'none'} />
                  {defaultTemplateId === tpl.id ? '默认模板 (点击取消)' : '设为默认模板'}
                </span>
              </button>

              <button
                onClick={() => {
                  loadFromTemplate(tpl)
                  setViewingTemplateId(null)
                  toast.success(`已应用模板：${tpl.name}`)
                }}
                className="w-full py-2 bg-blue-500 text-white text-sm rounded-lg hover:bg-blue-600 transition-colors"
              >
                应用模板
              </button>

              {/* 【FEAT-19】载入编辑：在画布上微调后原地更新 */}
              <button
                onClick={() => handleLoadTemplateForEdit(tpl)}
                className="w-full py-2 border border-emerald-300 text-emerald-700 text-sm rounded-lg hover:bg-emerald-50 transition-colors"
              >
                载入编辑（微调后更新原模板）
              </button>

              {/* 【FEAT-50】单模板独立分享包导出（完整 / 脱敏） */}
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  onClick={() => void handleExportTemplateShare(tpl, true)}
                  className="py-1.5 text-xs border border-blue-200 text-blue-600 rounded-lg hover:bg-blue-50 flex items-center justify-center gap-1"
                  title="含引用印章图，自动剔除 PIN 锁"
                >
                  <Share2 size={12} /> 导出完整包
                </button>
                <button
                  onClick={() => void handleExportTemplateShare(tpl, false)}
                  className="py-1.5 text-xs border border-amber-200 text-amber-700 rounded-lg hover:bg-amber-50 flex items-center justify-center gap-1"
                  title="仅导出布局/规则/水印，不含公章原图"
                >
                  <Share2 size={12} /> 导出脱敏包
                </button>
              </div>
            </div>
          )
        })()}

        {/* 骑缝章配置 */}
        {activeTab === 'crosspage' && (
          <div className="space-y-3">
            <button
              onClick={handleAddCrossPageStamp}
              disabled={!selectedStampId || !pdfFile}
              className="w-full py-2 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-500 hover:border-blue-400 hover:text-blue-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              + 添加骑缝章
            </button>

            {!selectedStampId && stampConfigs.length > 0 && (
              <p className="text-xs text-amber-600 bg-amber-50 p-2 rounded">
                请先在印章库中选中一个印章
              </p>
            )}

            {crossPageStamps.map((cps) => {
              const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
              const maxPage = pdfFile ? pdfFile.pageCount - 1 : 0
              return (
                <div
                  key={cps.id}
                  className="p-3 border border-gray-200 rounded-lg space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium truncate">
                      {config?.name || '未知印章'}
                    </span>
                    <button
                      onClick={() => {
                        removeCrossPageStamp(cps.id)
                        toast.info('骑缝章已移除')
                      }}
                      className="text-red-500 text-xs hover:underline"
                    >
                      删除
                    </button>
                  </div>

                  {/* BUG-01：位置（左/右） */}
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="w-14">位置</span>
                    <select
                      value={cps.side}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { side: e.target.value as 'left' | 'right' })
                      }
                      className="flex-1 border border-gray-200 rounded px-1 py-0.5 text-xs"
                    >
                      <option value="right">右侧</option>
                      <option value="left">左侧</option>
                    </select>
                  </label>

                  {/* BUG-01：印章高度百分比 */}
                  <label className="block text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>印章高度</span>
                      <span>{Math.round(cps.heightPercent * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.01}
                      value={cps.heightPercent}
                      onMouseDown={pushHistory}
                      onTouchStart={pushHistory}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { heightPercent: Number(e.target.value) }, false)
                      }
                      className="w-full"
                    />
                  </label>

                  {/* BUG-01：距离顶部百分比 */}
                  <label className="block text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>距顶部</span>
                      <span>{Math.round(cps.topPercent * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={cps.topPercent}
                      onMouseDown={pushHistory}
                      onTouchStart={pushHistory}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { topPercent: Number(e.target.value) }, false)
                      }
                      className="w-full"
                    />
                  </label>

                  {/* 【FEAT-01】透明度 */}
                  <label className="block text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>透明度</span>
                      <span>{Math.round((cps.opacity ?? 1) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={cps.opacity ?? 1}
                      onMouseDown={pushHistory}
                      onTouchStart={pushHistory}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { opacity: Number(e.target.value) }, false)
                      }
                      className="w-full"
                    />
                  </label>

                  {/* 【FEAT-01】页码范围模式 */}
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="w-14">应用范围</span>
                    <select
                      value={cps.pageRangeMode ?? (
                        cps.startPage != null || cps.endPage != null ? 'custom' : 'all'
                      )}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, {
                          pageRangeMode: e.target.value as CrossPageStampConfig['pageRangeMode'],
                        })
                      }
                      className="flex-1 border border-gray-200 rounded px-1 py-0.5 text-xs"
                    >
                      <option value="all">全部页</option>
                      <option value="skipFirst">跳过首页</option>
                      <option value="skipFirstAndLast">跳过首尾页</option>
                      <option value="custom">自定义</option>
                    </select>
                  </label>

                  {/* 【FEAT-01】自定义页码范围（UI 按 1 基显示，存储为 0 基，仅 custom 模式显示） */}
                  {(cps.pageRangeMode ?? (cps.startPage != null || cps.endPage != null ? 'custom' : 'all')) === 'custom' && (
                    <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-muted-foreground">
                      <span className="w-14">页码范围</span>
                      <input
                        type="number"
                        min={1}
                        max={maxPage + 1}
                        value={(cps.startPage ?? 0) + 1}
                        onChange={(e) => {
                          const v = Number(e.target.value)
                          if (Number.isFinite(v) && v >= 1) {
                            handleUpdateCrossPage(cps.id, { startPage: Math.max(0, v - 1) })
                          }
                        }}
                        className="w-14 border border-gray-200 dark:border-border rounded px-1 py-0.5 text-xs bg-transparent"
                        title="起始页（从 1 开始）"
                      />
                      <span>至</span>
                      <input
                        type="number"
                        min={1}
                        max={maxPage + 1}
                        value={(cps.endPage ?? maxPage) + 1}
                        onChange={(e) => {
                          const v = Number(e.target.value)
                          if (Number.isFinite(v) && v >= 1) {
                            handleUpdateCrossPage(cps.id, { endPage: Math.max(0, v - 1) })
                          }
                        }}
                        className="w-14 border border-gray-200 dark:border-border rounded px-1 py-0.5 text-xs bg-transparent"
                        title="结束页（从 1 开始）"
                      />
                    </div>
                  )}
                </div>
              )
            })}

            {crossPageStamps.length > 0 && (
              <p className="text-xs text-gray-400">
                骑缝章将在导出PDF时按页切片自动应用到所选页面
              </p>
            )}
          </div>
        )}
        {/* 【FEAT-13】水印设置 */}
        {activeTab === 'watermark' && (
          <Suspense fallback={<div className="text-xs text-gray-400 py-4 text-center">Loading…</div>}>
            <WatermarkPanel />
          </Suspense>
        )}
      </div>

      <Suspense fallback={null}>
        {/* 【FEAT-05/06】抠图 / 生成器弹窗 */}
        {cutoutTarget && (
          <StampCutoutModal source={cutoutTarget} onClose={() => setCutoutTarget(null)} />
        )}
        {showGenerator && <StampGeneratorModal onClose={() => setShowGenerator(false)} />}
        {/* 【FEAT-13/49】日期章 / 页码章 / 手写签名弹窗 */}
        {showDateStamp && (
          <DateStampModal onClose={() => setShowDateStamp(false)} onPlace={handleDateStampPlace} />
        )}
        {showPageNumberStamp && (
          <PageNumberStampModal onClose={() => setShowPageNumberStamp(false)} />
        )}
        {showSignaturePad && <SignaturePadModal onClose={() => setShowSignaturePad(false)} />}
        {/* 【FEAT-50】单模板分享包导入弹窗 */}
        {importingSharePkg && (
          <TemplateImportMapModal
            pkg={importingSharePkg}
            localStamps={stampConfigs}
            existingTemplates={templates}
            onClose={() => setImportingSharePkg(null)}
            onConfirmImport={(payload) => void handleConfirmTemplateShareImport(payload)}
          />
        )}
        {/* 【FEAT-35】印章 PIN 锁弹窗 */}
        {pinModal && (
          <PinLockModal
            mode={pinModal.mode}
            stamp={pinModal.stamp}
            onClose={() => setPinModal(null)}
            onUnlocked={(stampId) => {
              unlockStamp(stampId)
              selectStamp(stampId)
              toast.success(`已解锁：${pinModal.stamp.name}`)
            }}
            onUpdatePin={(stampId, patch) => {
              updateStampConfig(stampId, patch)
              if (patch.pinHash) {
                lockStamp(stampId)
                toast.success('已设置印章 PIN 锁')
              } else {
                unlockStamp(stampId)
                toast.info('已移除印章 PIN 锁')
              }
            }}
          />
        )}
      </Suspense>

      {/* 【FEAT-72】AES-256-GCM 加密备份导出 / 解密导入密码弹窗 */}
      {bundlePwdModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
          onClick={() => !bundleBusy && setBundlePwdModal(null)}
        >
          <div
            className="bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl w-[400px] max-w-[92vw] p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-semibold">
              {bundlePwdModal.mode === 'export' ? '导出印章库与模板备份' : '输入加密备份解密密码'}
            </div>
            <p className="text-xs text-gray-500 dark:text-muted-foreground">
              {bundlePwdModal.mode === 'export'
                ? '设置密码将使用 AES-256-GCM + PBKDF2 离线加密为 .sdbundle.enc；留空则导出普通 JSON。'
                : '检测到该备份文件已使用 AES-256-GCM 加密，请输入导出时设置的密码进行解密导入。'}
            </p>
            <input
              type="password"
              autoFocus
              value={bundlePwd}
              onChange={(e) => setBundlePwd(e.target.value)}
              placeholder={bundlePwdModal.mode === 'export' ? '备份密码（可选，留空不加密）' : '请输入解密密码'}
              className="w-full px-3 py-1.5 text-sm border border-gray-200 dark:border-border dark:bg-secondary rounded-md"
            />
            {bundlePwdModal.mode === 'export' && bundlePwd.length > 0 && (
              <input
                type="password"
                value={bundlePwdConfirm}
                onChange={(e) => setBundlePwdConfirm(e.target.value)}
                placeholder="再次确认备份密码"
                className="w-full px-3 py-1.5 text-sm border border-gray-200 dark:border-border dark:bg-secondary rounded-md"
              />
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={bundleBusy}
                onClick={() => setBundlePwdModal(null)}
                className="px-3 py-1.5 text-xs border border-gray-300 dark:border-border rounded-md hover:bg-gray-50 dark:hover:bg-secondary"
              >
                取消
              </button>
              {bundlePwdModal.mode === 'export' ? (
                <button
                  type="button"
                  disabled={bundleBusy}
                  onClick={() => {
                    if (bundlePwd.length > 0 && bundlePwd !== bundlePwdConfirm) {
                      toast.warning('两次输入的密码不一致')
                      return
                    }
                    void executeExportBundle(bundlePwd || undefined)
                  }}
                  className="px-3 py-1.5 text-xs bg-blue-500 text-white rounded-md hover:bg-blue-600 disabled:opacity-50"
                >
                  {bundlePwd ? '加密导出 (.sdbundle.enc)' : '导出 JSON'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={bundleBusy || !bundlePwd}
                  onClick={() => {
                    if (bundlePwdModal.filePath) {
                      void executeImportBundle(bundlePwdModal.filePath, bundlePwd)
                    }
                  }}
                  className="px-3 py-1.5 text-xs bg-blue-500 text-white rounded-md hover:bg-blue-600 disabled:opacity-50"
                >
                  解密并导入
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
