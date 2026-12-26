/**
 * 【FEAT-63】全局快捷命令面板（Ctrl/Cmd + K）
 *
 * 零外部依赖：支持关键词模糊过滤、上下方向键选择、回车执行，
 * 快速触发常用操作、套用已保存模板、一键放置印章组合。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, Command, FileText, Layers, Sparkles, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { expandStampGroupToPage } from '../../../core/stampGroup'
import { findLockedStampIds } from '../../../core/pinGuard'
import { toast } from './Toast'

export interface CommandItem {
  id: string
  group: string
  label: string
  keywords?: string
  shortcut?: string
  run: () => void
}

interface CommandPaletteProps {
  onClose: () => void
  onOpenPdf: () => void
  onToggleTheme: () => void
  onToggleLocale: () => void
}

export function CommandPalette({
  onClose,
  onOpenPdf,
  onToggleTheme,
  onToggleLocale,
}: CommandPaletteProps) {
  const templates = useStampStore((s) => s.templates)
  const stampGroups = useStampStore((s) => s.stampGroups)
  const pdfFile = useStampStore((s) => s.pdfFile)
  const currentPage = useStampStore((s) => s.currentPage)
  const loadFromTemplate = useStampStore((s) => s.loadFromTemplate)
  const placeStamp = useStampStore((s) => s.placeStamp)
  const setRedactionMode = useStampStore((s) => s.setRedactionMode)
  const redactionMode = useStampStore((s) => s.redactionMode)
  const undo = useStampStore((s) => s.undo)
  const redo = useStampStore((s) => s.redo)

  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'open-pdf',
        group: '常用操作',
        label: '打开 PDF 文档',
        keywords: 'open pdf file 打开',
        run: onOpenPdf,
      },
      {
        id: 'toggle-redaction',
        group: '常用操作',
        label: redactionMode ? '退出涂黑脱敏模式' : '进入涂黑脱敏模式',
        keywords: 'redact mask 脱敏 涂黑 打码',
        run: () => {
          if (!pdfFile) {
            toast.warning('请先打开 PDF 文档')
            return
          }
          setRedactionMode(!redactionMode)
        },
      },
      {
        id: 'undo',
        group: '常用操作',
        label: '撤销上一步操作',
        keywords: 'undo 撤销',
        shortcut: 'Ctrl+Z',
        run: undo,
      },
      {
        id: 'redo',
        group: '常用操作',
        label: '重做操作',
        keywords: 'redo 重做',
        shortcut: 'Ctrl+Shift+Z',
        run: redo,
      },
      {
        id: 'toggle-theme',
        group: '外观与偏好',
        label: '切换亮色 / 暗色主题',
        keywords: 'theme dark light 主题 暗色',
        run: onToggleTheme,
      },
      {
        id: 'toggle-locale',
        group: '外观与偏好',
        label: '切换中 / 英文界面语言',
        keywords: 'language locale english chinese 语言 英文',
        run: onToggleLocale,
      },
    ]

    for (const tpl of templates) {
      list.push({
        id: `tpl-${tpl.id}`,
        group: '套用模板',
        label: `应用模板：${tpl.name}`,
        keywords: `template 模板 ${tpl.name}`,
        run: () => {
          if (!pdfFile) {
            toast.warning('请先打开 PDF 文档后再套用模板')
            return
          }
          loadFromTemplate(tpl)
          toast.success(`已应用模板：${tpl.name}`)
        },
      })
    }

    for (const grp of stampGroups) {
      list.push({
        id: `grp-${grp.id}`,
        group: '印章组合',
        label: `整组落章：${grp.name}（${grp.items.length} 枚）`,
        keywords: `group 组合 套件 ${grp.name}`,
        run: () => {
          const st = useStampStore.getState()
          if (!st.pdfFile) {
            toast.warning('请先打开 PDF 文档')
            return
          }
          const locked = findLockedStampIds(
            grp.items.map((i) => i.stampConfigId),
            st.stampConfigs,
            st.unlockedStampIds
          )
          if (locked.length > 0) {
            toast.warning('组合内含受 PIN 保护的未解锁印章，请先解锁')
            return
          }
          const expanded = expandStampGroupToPage(grp, currentPage)
          for (const item of expanded) {
            placeStamp(currentPage, item)
          }
          toast.success(`已放置印章组合：${grp.name}`)
        },
      })
    }

    return list
  }, [
    templates,
    stampGroups,
    pdfFile,
    currentPage,
    redactionMode,
    onOpenPdf,
    onToggleTheme,
    onToggleLocale,
    setRedactionMode,
    loadFromTemplate,
    placeStamp,
    undo,
    redo,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q) ||
        (i.keywords || '').toLowerCase().includes(q)
    )
  }, [items, query])

  useEffect(() => {
    setSelectedIdx(0)
  }, [query])

  const execute = (item: CommandItem | undefined) => {
    if (!item) return
    onClose()
    item.run()
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[14vh] bg-black/45" onClick={onClose}>
      <div
        className="w-[520px] max-w-[92vw] bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl border border-gray-200 dark:border-border overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-gray-200 dark:border-border">
          <Search size={15} className="text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose()
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                execute(filtered[selectedIdx])
              }
            }}
            placeholder="输入命令、模板名或印章组合名…"
            className="flex-1 bg-transparent outline-none text-sm"
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-secondary text-gray-500">
            ESC
          </kbd>
          <button onClick={onClose} className="p-0.5 text-gray-400 hover:text-gray-700">
            <X size={15} />
          </button>
        </div>

        <div className="max-h-[52vh] overflow-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">未找到匹配的命令</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(item)}
                className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                  idx === selectedIdx
                    ? 'bg-blue-500 text-white'
                    : 'hover:bg-gray-50 dark:hover:bg-secondary/60'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {item.group === '套用模板' ? (
                    <FileText size={13} className="shrink-0 opacity-80" />
                  ) : item.group === '印章组合' ? (
                    <Layers size={13} className="shrink-0 opacity-80" />
                  ) : item.group === '外观与偏好' ? (
                    <Sparkles size={13} className="shrink-0 opacity-80" />
                  ) : (
                    <Command size={13} className="shrink-0 opacity-80" />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <span className={`text-[10px] shrink-0 ${idx === selectedIdx ? 'text-blue-100' : 'text-gray-400'}`}>
                  {item.shortcut || item.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
