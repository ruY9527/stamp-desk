/**
 * 本地签章台账弹窗（FEAT-23）
 *
 * - 展示单文件 / 批量 / 热文件夹三条链路自动写入的盖章记录；
 * - 支持关键字（文件名/印章名/模板名/输出路径）、来源、日期范围筛选；
 * - 点击「定位」在文件管理器中显示输出文件；
 * - 「导出台账 (CSV)」使用 src/core/auditExport 生成的 UTF-8 BOM 文本，Excel 直开不乱码。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  Search,
  RefreshCw,
  FileSpreadsheet,
  FolderSearch,
  Trash2,
  ShieldCheck,
  Layers3,
  Droplets,
  Loader2,
  ShieldAlert,
  BarChart3,
} from 'lucide-react'
import { filterAuditRecords, AUDIT_SOURCE_LABELS, formatAuditTime } from '../../../core/auditExport'
import type { AuditRecord, AuditSource } from '../../../core/auditExport'
import { verifyAuditChain, summarizeAuditRecords } from '../../../core/auditChain'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import { useI18n } from '../hooks/useI18n'

/** 来源筛选项 */
const SOURCE_OPTIONS: Array<{ value: AuditSource | 'all'; label: string }> = [
  { value: 'all', label: '全部来源' },
  { value: 'single', label: '单文件' },
  { value: 'batch', label: '批量' },
  { value: 'watch', label: '热文件夹' },
  { value: 'cli', label: '命令行 CLI' },
]

/** 日期字符串（YYYY-MM-DD）→ 当天 00:00 的时间戳 */
function dayStart(value: string): number | undefined {
  if (!value) return undefined
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return undefined
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
}

/** 日期字符串 → 当天 23:59:59.999 的时间戳 */
function dayEnd(value: string): number | undefined {
  if (!value) return undefined
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return undefined
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
}

export function AuditLedgerModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const [records, setRecords] = useState<AuditRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [source, setSource] = useState<AuditSource | 'all'>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [exporting, setExporting] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const mountedRef = useRef(true)
  const reloadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const safeClose = () => {
    if (!exporting) onClose()
  }

  /** 加载全部台账（主进程默认返回最新 2000 条） */
  const reload = async (): Promise<void> => {
    const seq = ++reloadSeqRef.current
    setLoading(true)
    try {
      const list = await window.electronAPI.queryAuditRecords({})
      if (!mountedRef.current || seq !== reloadSeqRef.current) return
      setRecords(list)
    } catch (err) {
      if (!mountedRef.current || seq !== reloadSeqRef.current) return
      toast.error('读取台账失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      if (mountedRef.current && seq === reloadSeqRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    void reload()
  }, [])

  /** 前端即时筛选（与 CSV 导出共用同一纯函数，结果一致） */
  const filtered = useMemo(
    () =>
      filterAuditRecords(records, {
        keyword,
        source,
        from: dayStart(fromDate),
        to: dayEnd(toDate),
      }),
    [records, keyword, source, fromDate, toDate]
  )

  /** 导出 CSV（UTF-8 BOM） */
  const handleExport = async (): Promise<void> => {
    if (filtered.length === 0) {
      toast.warning('当前筛选结果为空，无可导出记录')
      return
    }
    setExporting(true)
    try {
      const saved = await window.electronAPI.exportAuditCsv(
        filtered,
        `签章台账-${new Date().toISOString().slice(0, 10)}.csv`
      )
      if (saved) toast.success('台账已导出：' + saved.split(/[/\\]/).pop())
    } catch (err) {
      toast.error('导出失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      if (mountedRef.current) setExporting(false)
    }
  }

  /** 清空台账（二次确认） */
  const handleClear = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: '清空签章台账',
      message: `将删除全部 ${records.length} 条本地签章记录（含已归档文件之外的当前台账）。此操作不可撤销，是否继续？`,
      confirmText: '清空',
      danger: true,
    })
    if (!ok) return
    try {
      const done = await window.electronAPI.clearAuditRecords()
      if (!mountedRef.current) return
      if (done) {
        setRecords([])
        toast.info('台账已清空')
      } else {
        toast.error('清空台账失败')
      }
    } catch (err) {
      toast.error('清空台账失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  const successCount = filtered.filter((r) => r.status === 'success').length
  // 【FEAT-64】防篡改哈希链自检与近 30 天用印统计
  const chainResult = useMemo(() => verifyAuditChain(records), [records])
  const stats30 = useMemo(() => summarizeAuditRecords(records, 30), [records])
  const brokenIdSet = useMemo(() => new Set(chainResult.brokenIds), [chainResult.brokenIds])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={safeClose}>
      <div
        className="w-[900px] max-h-[86vh] flex flex-col bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏 */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200 dark:border-border">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{t('audit.title')}</h2>
            <span className="text-xs text-gray-400">
              共 {filtered.length} 条 · 成功 {successCount} 条
            </span>
            {chainResult.checkedCount > 0 && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                  chainResult.intact
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
                }`}
                title={
                  chainResult.intact
                    ? `已校验 ${chainResult.checkedCount} 条哈希链记录，未发现篡改或删行`
                    : `检测到 ${chainResult.brokenIds.length} 条记录哈希不匹配或断链！`
                }
              >
                {chainResult.intact ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />}
                {chainResult.intact
                  ? `链式完整 (${chainResult.checkedCount})`
                  : `发现 ${chainResult.brokenIds.length} 处异常`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowStats((v) => !v)}
              className={`px-2 py-1 text-xs rounded border flex items-center gap-1 ${
                showStats
                  ? 'bg-blue-50 text-blue-600 border-blue-300 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground hover:bg-gray-50'
              }`}
              title="查看近 30 天用印统计看板"
            >
              <BarChart3 size={13} /> 统计
            </button>
            <button
              onClick={() => void reload()}
              disabled={loading || exporting}
              className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground disabled:opacity-40"
              title="刷新"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              onClick={safeClose}
              disabled={exporting}
              className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground disabled:opacity-40"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* 【FEAT-64】近 30 天用印统计轻看板（纯 CSS 可视化，零图表库依赖） */}
        {showStats && (
          <div className="px-5 py-3 border-b border-gray-200 dark:border-border bg-blue-50/40 dark:bg-secondary/30 grid grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <div className="text-gray-500 dark:text-muted-foreground">近 30 天用印概览</div>
              <div className="text-lg font-bold text-gray-800 dark:text-foreground">
                {stats30.total} <span className="text-xs font-normal text-gray-500">次</span>
              </div>
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                成功率 {stats30.successRate}%（成功 {stats30.successCount} / 失败 {stats30.failedCount}）
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-gray-500 dark:text-muted-foreground">按来源分布</div>
              <div className="grid grid-cols-2 gap-1 text-[11px]">
                <span>单文件：{stats30.bySource.single}</span>
                <span>批量：{stats30.bySource.batch}</span>
                <span>热文件夹：{stats30.bySource.watch}</span>
                <span>CLI：{stats30.bySource.cli}</span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-gray-500 dark:text-muted-foreground">高频印章 Top 5</div>
              {stats30.topStamps.length === 0 ? (
                <div className="text-gray-400 text-[11px]">暂无统计数据</div>
              ) : (
                <div className="space-y-1">
                  {stats30.topStamps.map((s) => (
                    <div key={s.name} className="flex items-center gap-1.5 text-[11px]">
                      <span className="truncate w-24" title={s.name}>{s.name}</span>
                      <div className="flex-1 h-1.5 bg-gray-200 dark:bg-secondary rounded overflow-hidden">
                        <div
                          className="h-full bg-blue-500 rounded"
                          style={{
                            width: `${Math.max(8, Math.round((s.count / Math.max(1, stats30.topStamps[0].count)) * 100))}%`,
                          }}
                        />
                      </div>
                      <span className="text-gray-500 w-6 text-right">{s.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 筛选区 */}
        <div className="px-5 py-2.5 flex items-center gap-2 flex-wrap border-b border-gray-100 dark:border-border bg-gray-50 dark:bg-secondary/40">
          <div className="relative">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="文件名 / 印章名 / 模板名"
              className="pl-7 pr-2 py-1 text-xs border border-gray-200 dark:border-border rounded w-56 bg-white dark:bg-secondary"
            />
          </div>
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as AuditSource | 'all')}
            className="py-1 px-1 text-xs border border-gray-200 dark:border-border rounded bg-white dark:bg-secondary"
          >
            {SOURCE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-gray-500 dark:text-muted-foreground">日期</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="py-1 px-1 text-xs border border-gray-200 dark:border-border rounded bg-white dark:bg-secondary"
          />
          <span className="text-xs text-gray-400">至</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="py-1 px-1 text-xs border border-gray-200 dark:border-border rounded bg-white dark:bg-secondary"
          />
          {(keyword || source !== 'all' || fromDate || toDate) && (
            <button
              onClick={() => {
                setKeyword('')
                setSource('all')
                setFromDate('')
                setToDate('')
              }}
              className="text-xs text-blue-600 hover:underline"
            >
              清除筛选
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => void handleExport()}
              disabled={exporting}
              className="px-2.5 py-1 text-xs bg-emerald-500 text-white rounded hover:bg-emerald-600 disabled:opacity-50 flex items-center gap-1"
            >
              {exporting ? <Loader2 size={12} className="animate-spin" /> : <FileSpreadsheet size={12} />}
              {t('audit.exportCsv')}
            </button>
            <button
              onClick={() => void handleClear()}
              disabled={records.length === 0 || loading || exporting}
              className="px-2.5 py-1 text-xs border border-red-200 text-red-600 rounded hover:bg-red-50 disabled:opacity-40 flex items-center gap-1 dark:border-red-900 dark:hover:bg-red-950/40"
            >
              <Trash2 size={12} /> {t('audit.clear')}
            </button>
          </div>
        </div>

        {/* 记录列表 */}
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="py-16 text-center text-sm text-gray-400 flex items-center justify-center gap-2">
              <Loader2 size={15} className="animate-spin" /> 正在读取台账…
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-sm text-gray-400">
              暂无记录。完成一次单文件导出、批量处理或热文件夹自动盖章后会自动生成台账。
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-gray-50 dark:bg-secondary text-gray-500 dark:text-muted-foreground">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">时间</th>
                  <th className="text-left px-2 py-2 font-medium">来源</th>
                  <th className="text-left px-2 py-2 font-medium">源文件</th>
                  <th className="text-left px-2 py-2 font-medium">印章 / 模板</th>
                  <th className="text-left px-2 py-2 font-medium">安全</th>
                  <th className="text-left px-2 py-2 font-medium">SHA-256</th>
                  <th className="text-left px-2 py-2 font-medium">状态</th>
                  <th className="text-right px-3 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr
                    key={r.id}
                    className={`border-b border-gray-100 dark:border-border/60 hover:bg-gray-50 dark:hover:bg-secondary/50 ${
                      brokenIdSet.has(r.id) ? 'bg-red-50/70 dark:bg-red-950/30' : ''
                    }`}
                  >
                    <td className="px-3 py-1.5 whitespace-nowrap text-gray-600 dark:text-muted-foreground">
                      {formatAuditTime(r.timestamp)}
                    </td>
                    <td className="px-2 py-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                          r.source === 'single'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                            : r.source === 'batch'
                              ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                              : r.source === 'cli'
                                ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300'
                                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                        }`}
                      >
                        {AUDIT_SOURCE_LABELS[r.source]}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 max-w-52">
                      <div className="truncate" title={r.sourceFilePath}>
                        {r.sourceFileName}
                      </div>
                      <div className="text-[10px] text-gray-400">{r.pageCount} 页</div>
                    </td>
                    <td className="px-2 py-1.5 max-w-40">
                      <div className="truncate" title={(r.stampNames || []).join('、')}>
                        {(r.stampNames || []).join('、') || '—'}
                      </div>
                      {r.templateName && (
                        <div className="text-[10px] text-gray-400 truncate">模板：{r.templateName}</div>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1 text-gray-500 dark:text-muted-foreground">
                        {r.flattened && (
                          <span title="已扁平化">
                            <Layers3 size={12} className="text-amber-500" />
                          </span>
                        )}
                        {r.signed && (
                          <span title="已数字签名">
                            <ShieldCheck size={12} className="text-emerald-500" />
                          </span>
                        )}
                        {r.watermarked && (
                          <span title="已加水印">
                            <Droplets size={12} className="text-blue-500" />
                          </span>
                        )}
                        {!r.flattened && !r.signed && !r.watermarked && <span className="text-gray-300">—</span>}
                      </div>
                    </td>
                    <td className="px-2 py-1.5">
                      {r.sourceSha256 ? (
                        <span
                          className="font-mono text-[10px] text-gray-500 dark:text-muted-foreground"
                          title={r.sourceSha256}
                        >
                          {r.sourceSha256.slice(0, 12)}…
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.status === 'success' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">成功</span>
                      ) : (
                        <span className="text-red-500" title={r.error}>
                          失败
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {r.outputPath ? (
                        <button
                          onClick={() => void window.electronAPI.showItemInFolder(r.outputPath)}
                          className="text-blue-600 hover:underline inline-flex items-center gap-1"
                          title={r.outputPath}
                        >
                          <FolderSearch size={12} /> 定位
                        </button>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* 底部说明 */}
        <div className="px-5 py-2 border-t border-gray-200 dark:border-border text-[11px] text-gray-400">
          台账存储于本机 userData/audit-ledger.jsonl，超过 5000 条按月份自动归档；CSV 含 UTF-8 BOM，可被 Excel 正确识别。
        </div>
      </div>
    </div>
  )
}
