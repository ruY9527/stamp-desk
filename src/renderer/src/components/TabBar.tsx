/**
 * 多标签页工作台与跨文档布局复制栏（FEAT-37 / FEAT-38）
 */
import { Columns2, Copy, ClipboardPaste, FileText, Plus, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import { useI18n } from '../hooks/useI18n'

interface TabBarProps {
  onOpenNewPdf: (filePath: string, fileName?: string) => Promise<void>
  /** 【FEAT-71】双文档并排对比开关 */
  compareMode?: boolean
  onToggleCompare?: () => void
}

export function TabBar({ onOpenNewPdf, compareMode, onToggleCompare }: TabBarProps) {
  const tabs = useStampStore((s) => s.tabs)
  const activeTabId = useStampStore((s) => s.activeTabId)
  const switchTab = useStampStore((s) => s.switchTab)
  const closeTab = useStampStore((s) => s.closeTab)
  const copyLayout = useStampStore((s) => s.copyLayout)
  const pasteLayout = useStampStore((s) => s.pasteLayout)
  const layoutClipboard = useStampStore((s) => s.layoutClipboard)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const crossPageStamps = useStampStore((s) => s.crossPageStamps)
  const { t } = useI18n()

  if (tabs.length === 0 && !pdfFile) return null

  const handleOpenAnother = async () => {
    const filePaths = await window.electronAPI.selectPdf()
    if (!filePaths || filePaths.length === 0) return
    for (const fp of filePaths) {
      await onOpenNewPdf(fp)
    }
  }

  const handleCloseTab = async (tabId: string, fileName: string, stampCount: number) => {
    if (stampCount > 0) {
      const ok = await confirmDialog({
        title: t('tab.closeConfirmTitle'),
        message: t('tab.closeConfirmMessage', { fileName, count: stampCount }),
        confirmText: t('common.close'),
        cancelText: t('common.cancel'),
      })
      if (!ok) return
    }
    closeTab(tabId)
  }

  const handleCopy = (scope: 'page' | 'all') => {
    const n = copyLayout(scope)
    if (n === 0) {
      toast.info(scope === 'page' ? '当前页没有可复制的印章' : '当前文档没有可复制的布局')
      return
    }
    toast.success(scope === 'page' ? `已复制本页 ${n} 枚印章` : `已复制整篇布局（共 ${n} 项）`)
  }

  const handlePaste = () => {
    const n = pasteLayout()
    if (n === 0) {
      toast.info('剪贴板为空，请先复制印章布局')
      return
    }
    toast.success(`已粘贴 ${n} 项印章布局到当前文档`)
  }

  return (
    <div className="h-9 bg-gray-100 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex items-center px-2 gap-1 text-xs shrink-0">
      <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId
          // 活动标签直接读实时 store 状态（含骑缝章），避免未切标签时角标陈旧、关闭绕过确认
          const sourcePageStamps = isActive ? pageStamps : tab.pageStamps || {}
          const sourceCross = isActive ? crossPageStamps : tab.crossPageStamps || []
          const count =
            Object.values(sourcePageStamps).reduce((acc, list) => acc + list.length, 0) +
            sourceCross.length
          return (
            <div
              key={tab.id}
              onClick={() => switchTab(tab.id)}
              className={`group flex items-center gap-1.5 max-w-[200px] px-2.5 py-1 rounded-md cursor-pointer border transition-colors shrink-0 ${
                isActive
                  ? 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 shadow-sm'
                  : 'bg-transparent border-transparent text-gray-600 dark:text-gray-400 hover:bg-gray-200/70 dark:hover:bg-gray-800/60'
              }`}
              title={tab.filePath || tab.fileName}
            >
              <FileText size={12} className={isActive ? 'text-blue-500 shrink-0' : 'text-gray-400 shrink-0'} />
              <span className="truncate">{tab.fileName}</span>
              {count > 0 && (
                <span className="text-[10px] px-1 rounded bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300">
                  {count}
                </span>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  void handleCloseTab(tab.id, tab.fileName, count)
                }}
                className="p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 opacity-60 group-hover:opacity-100"
                title={t('tab.close')}
              >
                <X size={11} />
              </button>
            </div>
          )
        })}

        <button
          onClick={() => void handleOpenAnother()}
          className="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-500 shrink-0"
          title={t('tab.newTab')}
        >
          <Plus size={14} />
        </button>
      </div>

      {/* 【FEAT-38 / FEAT-71】双文档并排对比 & 跨文档复制 / 粘贴印章布局 */}
      <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-gray-200 dark:border-gray-700">
        {tabs.length >= 2 && onToggleCompare && (
          <button
            onClick={onToggleCompare}
            className={`px-2 py-1 rounded flex items-center gap-1 transition-colors ${
              compareMode
                ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 font-medium'
                : 'hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300'
            }`}
            title="与另一标签页并排对比查看（支持同步翻页与缩放）"
          >
            <Columns2 size={12} /> 并排对比
          </button>
        )}
        <button
          onClick={() => handleCopy('page')}
          className="px-2 py-1 rounded hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 flex items-center gap-1"
          title="复制当前页印章布局"
        >
          <Copy size={12} /> {t('tab.copyPage')}
        </button>
        <button
          onClick={() => handleCopy('all')}
          className="px-2 py-1 rounded hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 flex items-center gap-1"
          title="复制整篇文档印章与骑缝章布局"
        >
          <Copy size={12} /> {t('tab.copyAll')}
        </button>
        <button
          onClick={handlePaste}
          disabled={!layoutClipboard}
          className="px-2 py-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-600 dark:text-blue-400 disabled:opacity-40 flex items-center gap-1"
          title="将已复制布局粘贴到当前文档"
        >
          <ClipboardPaste size={12} /> {t('tab.paste')}
        </button>
      </div>
    </div>
  )
}
