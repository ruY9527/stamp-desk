/**
 * 动态印章生成器弹窗（FEAT-13 日期章 / FEAT-18 动态日期章与编号章）
 *
 * 双 Tab：
 * - 日期章：自定义日期 / 格式 / 边框 / 颜色 / 字号，可勾选「作为动态日期章保存」，
 *   保存后导出与批量时自动更新为当天日期；
 * - 编号章：前缀（支持 {YYYY}{MM}{DD} 变量）+ 起始号 + 补零位数，批量时逐份递增。
 *
 * 渲染统一走 utils/dynamicStampDraw（Canvas → 透明 PNG），可直接放置到当前页或存入印章库。
 */
import { useMemo, useState } from 'react'
import { CalendarDays, Hash, QrCode, X } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { generateId } from '../utils/file'
import { drawStampTextToPng, drawQrStampToPng, dynamicStampName } from '../utils/dynamicStampDraw'
import {
  DYNAMIC_DATE_FORMATS,
  DEFAULT_DYNAMIC_DATE_SPEC,
  DEFAULT_DYNAMIC_SERIAL_SPEC,
  DEFAULT_DYNAMIC_QR_SPEC,
  formatDynamicDate,
  formatSerialText,
  resolveDynamicStampText,
} from '../../../core/dynamicStamp'
import type { DynamicStampSpec, DynamicBorderStyle, DynamicQrSpec } from '../../../core/dynamicStamp'
import { resolveQrTemplate, checkQrContentDensity } from '../../../core/qrTemplate'
import { toast } from './Toast'
import type { StampConfig } from '@shared/index'

/** 放置回调载荷：附带动态规格，供画布层保留动态语义 */
export interface DynamicStampPlacePayload {
  base64: string
  width: number
  height: number
  spec: DynamicStampSpec
}

/** 今天的 YYYY-MM-DD（本地时区） */
function todayStr(): string {
  const now = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

export function DateStampModal({
  onClose,
  onPlace,
}: {
  onClose: () => void
  onPlace: (payload: DynamicStampPlacePayload) => void
}) {
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const currentPage = useStampStore((s) => s.currentPage)
  const pdfFile = useStampStore((s) => s.pdfFile)

  const [tab, setTab] = useState<'date' | 'serial' | 'qr'>('date')

  // === 日期章参数 ===
  const [dateStr, setDateStr] = useState(todayStr)
  const [dateFormat, setDateFormat] = useState<string>(DYNAMIC_DATE_FORMATS[0])
  const [dateBorder, setDateBorder] = useState<DynamicBorderStyle>('rect')
  const [dateColor, setDateColor] = useState('#c8102e')
  const [dateFontSize, setDateFontSize] = useState(48)
  const [useCurrentDate, setUseCurrentDate] = useState(true)

  // === 编号章参数 ===
  const [prefix, setPrefix] = useState(DEFAULT_DYNAMIC_SERIAL_SPEC.prefix)
  const [suffix, setSuffix] = useState(DEFAULT_DYNAMIC_SERIAL_SPEC.suffix || '')
  const [startNumber, setStartNumber] = useState(DEFAULT_DYNAMIC_SERIAL_SPEC.startNumber)
  const [padLength, setPadLength] = useState(DEFAULT_DYNAMIC_SERIAL_SPEC.padLength)
  const [serialBorder, setSerialBorder] = useState<'none' | 'rect'>('rect')
  const [serialColor, setSerialColor] = useState('#c8102e')
  const [serialFontSize, setSerialFontSize] = useState(DEFAULT_DYNAMIC_SERIAL_SPEC.fontSize)

  // === 【FEAT-27】防伪二维码章参数 ===
  const [qrTemplate, setQrTemplate] = useState(DEFAULT_DYNAMIC_QR_SPEC.contentTemplate)
  const [qrEcLevel, setQrEcLevel] = useState<DynamicQrSpec['ecLevel']>(DEFAULT_DYNAMIC_QR_SPEC.ecLevel)
  const [qrFgColor, setQrFgColor] = useState(DEFAULT_DYNAMIC_QR_SPEC.fgColor)
  const [qrBgColor, setQrBgColor] = useState(DEFAULT_DYNAMIC_QR_SPEC.bgColor)
  const [qrCaption, setQrCaption] = useState(DEFAULT_DYNAMIC_QR_SPEC.caption || '')

  /** 当前构建出的规格 */
  const spec: DynamicStampSpec = useMemo(() => {
    if (tab === 'date') {
      return {
        ...DEFAULT_DYNAMIC_DATE_SPEC,
        format: dateFormat,
        borderStyle: dateBorder,
        color: dateColor,
        fontSize: dateFontSize,
        useCurrentDate,
        fixedDate: useCurrentDate ? undefined : dateStr,
      }
    }
    if (tab === 'qr') {
      return {
        ...DEFAULT_DYNAMIC_QR_SPEC,
        contentTemplate: qrTemplate,
        ecLevel: qrEcLevel,
        fgColor: qrFgColor,
        bgColor: qrBgColor,
        caption: qrCaption,
      }
    }
    return {
      ...DEFAULT_DYNAMIC_SERIAL_SPEC,
      prefix,
      suffix,
      startNumber,
      padLength,
      borderStyle: serialBorder,
      color: serialColor,
      fontSize: serialFontSize,
    }
  }, [
    tab,
    dateFormat,
    dateBorder,
    dateColor,
    dateFontSize,
    useCurrentDate,
    dateStr,
    prefix,
    suffix,
    startNumber,
    padLength,
    serialBorder,
    serialColor,
    serialFontSize,
    qrTemplate,
    qrEcLevel,
    qrFgColor,
    qrBgColor,
    qrCaption,
  ])

  /** 预览文本 */
  const previewText = useMemo(() => {
    if (tab === 'date') {
      const [y, m, d] = dateStr.split('-').map(Number)
      const fixed = y && m && d ? new Date(y, m - 1, d) : new Date()
      return formatDynamicDate(dateFormat, useCurrentDate ? new Date() : fixed)
    }
    if (tab === 'qr') {
      return resolveQrTemplate(qrTemplate, DEFAULT_DYNAMIC_QR_SPEC, {
        fileName: pdfFile?.fileName || 'contract.pdf',
        pageCount: pdfFile?.pageCount || 1,
        sha256: 'a1b2c3d4e5f67890',
      })
    }
    return resolveDynamicStampText(spec, 0)
  }, [tab, dateStr, dateFormat, useCurrentDate, spec, qrTemplate, pdfFile])

  const qrDensity = useMemo(
    () => (tab === 'qr' ? checkQrContentDensity(previewText, qrEcLevel) : null),
    [tab, previewText, qrEcLevel]
  )

  const nextPreviewText = useMemo(() => {
    if (tab !== 'serial') return ''
    return formatSerialText(
      {
        ...DEFAULT_DYNAMIC_SERIAL_SPEC,
        prefix,
        suffix,
        startNumber,
        padLength,
      },
      1
    )
  }, [tab, prefix, suffix, startNumber, padLength])

  /** 预览图（按当前规格渲染） */
  const result = useMemo(() => {
    if (!previewText) return null
    if (spec.kind === 'qr') {
      if (qrDensity?.level === 'overflow') return null
      try {
        return drawQrStampToPng(spec, {
          fileName: pdfFile?.fileName || 'contract.pdf',
          pageCount: pdfFile?.pageCount || 1,
          sha256: 'a1b2c3d4e5f67890',
        })
      } catch {
        return null
      }
    }
    if (spec.kind === 'date' || spec.kind === 'serial') {
      return drawStampTextToPng(previewText, {
        borderStyle: spec.borderStyle,
        color: spec.color,
        fontSize: spec.fontSize,
      })
    }
    return null
  }, [previewText, spec, qrDensity, pdfFile])

  /** 存入印章库：动态章保留 dynamicSpec，静态日期章只存图片 */
  const handleSaveToLibrary = () => {
    if (!result) return
    const isDynamic = tab === 'serial' || tab === 'qr' || useCurrentDate
    const config: StampConfig = {
      id: generateId(),
      name: isDynamic ? dynamicStampName(spec) : `日期章_${previewText}`,
      imageBase64: result.base64,
      mimeType: 'image/png',
      defaultWidth: result.width,
      defaultHeight: result.height,
      category: tab === 'qr' ? '防伪' : '公章',
      createdAt: Date.now(),
      ...(isDynamic ? { dynamicSpec: spec, renderedAt: Date.now() } : {}),
    }
    addStampConfig(config)
    toast.success(isDynamic ? '动态章已存入印章库（导出时自动更新）' : '日期章已存入印章库')
  }

  /** 直接放置到当前页 */
  const handlePlace = () => {
    if (!result) return
    if (!pdfFile) {
      toast.warning('请先打开 PDF 文件后再放置到当前页')
      return
    }
    onPlace({ base64: result.base64, width: result.width, height: result.height, spec })
    const label = tab === 'date' ? '日期章' : tab === 'serial' ? '编号章' : '防伪二维码章'
    toast.success(`${label}已放置到第 ${currentPage + 1} 页`)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white dark:bg-card dark:text-foreground rounded-lg shadow-xl w-[600px] max-h-[90vh] overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-gray-200 dark:border-border">
          <span className="font-medium">动态印章生成器</span>
          <button
            onClick={onClose}
            className="p-1 text-gray-500 hover:text-gray-800 dark:text-muted-foreground dark:hover:text-foreground"
          >
            <X size={18} />
          </button>
        </div>

        {/* 三 Tab：日期章 / 编号章 / 防伪二维码章 */}
        <div className="flex border-b border-gray-200 dark:border-border">
          {[
            { key: 'date' as const, label: '日期章', icon: CalendarDays },
            { key: 'serial' as const, label: '编号章', icon: Hash },
            { key: 'qr' as const, label: '防伪二维码章', icon: QrCode },
          ].map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`flex-1 py-2 text-sm font-medium flex items-center justify-center gap-1 transition-colors ${
                tab === item.key
                  ? 'text-blue-600 border-b-2 border-blue-600'
                  : 'text-gray-500 hover:text-gray-700 dark:text-muted-foreground'
              }`}
            >
              <item.icon size={14} /> {item.label}
            </button>
          ))}
        </div>

        <div className="p-4 flex gap-4">
          {/* 参数 */}
          <div className="flex-1 space-y-3">
            {tab === 'date' ? (
              <>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">日期</span>
                  <input
                    type="date"
                    value={dateStr}
                    disabled={useCurrentDate}
                    onChange={(e) => setDateStr(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border disabled:opacity-50"
                  />
                  <span className="text-[11px] text-gray-400">
                    {useCurrentDate ? '动态模式下导出时自动取当天日期（上方仅用于预览）' : '固定日期'}
                  </span>
                </label>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">格式</span>
                  <select
                    value={dateFormat}
                    onChange={(e) => setDateFormat(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                  >
                    {DYNAMIC_DATE_FORMATS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={useCurrentDate}
                    onChange={(e) => setUseCurrentDate(e.target.checked)}
                  />
                  作为动态日期章保存（导出时自动更新为当天日期）
                </label>
              </>
            ) : tab === 'qr' ? (
              <>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">二维码内容模板</span>
                  <textarea
                    rows={3}
                    value={qrTemplate}
                    onChange={(e) => setQrTemplate(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-xs mt-1 dark:bg-secondary dark:border-border"
                    placeholder="DOC:{fileName}|SHA:{sha256_16}|DATE:{date}"
                  />
                  <span className="text-[11px] text-gray-400">
                    变量：{'{fileName} {date} {datetime} {serial} {sha256_16} {pageCount}'}
                  </span>
                </label>
                {qrDensity && qrDensity.level !== 'ok' && (
                  <div className={`text-xs px-2 py-1 rounded ${qrDensity.level === 'overflow' ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-700'}`}>
                    {qrDensity.message}
                  </div>
                )}
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">底部说明文字（可选）</span>
                  <input
                    value={qrCaption}
                    onChange={(e) => setQrCaption(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                    placeholder="扫码核验 · {date}"
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block">
                    <span className="text-xs text-gray-500">容错级别</span>
                    <select
                      value={qrEcLevel}
                      onChange={(e) => setQrEcLevel(e.target.value as DynamicQrSpec['ecLevel'])}
                      className="w-full border rounded px-1.5 py-1 text-xs mt-1 dark:bg-secondary dark:border-border"
                    >
                      <option value="L">L (7%)</option>
                      <option value="M">M (15%)</option>
                      <option value="Q">Q (25%)</option>
                      <option value="H">H (30%)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs text-gray-500">前景色</span>
                    <input
                      type="color"
                      value={qrFgColor}
                      onChange={(e) => setQrFgColor(e.target.value)}
                      className="w-full h-7 border rounded mt-1"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-gray-500">白底保护</span>
                    <label className="flex items-center gap-1 text-xs mt-2">
                      <input
                        type="checkbox"
                        checked={qrBgColor !== 'transparent'}
                        onChange={(e) => setQrBgColor(e.target.checked ? '#ffffff' : 'transparent')}
                      />
                      白底
                    </label>
                  </label>
                </div>
              </>
            ) : (
              <>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">前缀</span>
                  <input
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                    placeholder="HT-{YYYY}{MM}-"
                  />
                  <span className="text-[11px] text-gray-400">支持变量 {'{YYYY}'} {'{MM}'} {'{DD}'}</span>
                </label>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">后缀（可选）</span>
                  <input
                    value={suffix}
                    onChange={(e) => setSuffix(e.target.value)}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                    placeholder="号"
                  />
                </label>
                <div className="flex gap-2">
                  <label className="block flex-1">
                    <span className="text-xs text-gray-500 dark:text-muted-foreground">起始序号</span>
                    <input
                      type="number"
                      min={0}
                      value={startNumber}
                      onChange={(e) => setStartNumber(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                    />
                  </label>
                  <label className="block flex-1">
                    <span className="text-xs text-gray-500 dark:text-muted-foreground">补零位数</span>
                    <input
                      type="number"
                      min={0}
                      max={8}
                      value={padLength}
                      onChange={(e) => setPadLength(Math.max(0, Math.min(8, Number(e.target.value) || 0)))}
                      className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                    />
                  </label>
                </div>
              </>
            )}

            {tab !== 'qr' && (
              <>
                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">边框</span>
                  <select
                    value={tab === 'date' ? dateBorder : serialBorder}
                    onChange={(e) => {
                      const v = e.target.value as DynamicBorderStyle
                      if (tab === 'date') setDateBorder(v)
                      else setSerialBorder(v === 'oval' ? 'rect' : (v as 'none' | 'rect'))
                    }}
                    className="w-full border rounded px-2 py-1 text-sm mt-1 dark:bg-secondary dark:border-border"
                  >
                    <option value="none">无框</option>
                    <option value="rect">矩形框</option>
                    {tab === 'date' && <option value="oval">椭圆框</option>}
                  </select>
                </label>

                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">颜色</span>
                  <input
                    type="color"
                    value={tab === 'date' ? dateColor : serialColor}
                    onChange={(e) => (tab === 'date' ? setDateColor(e.target.value) : setSerialColor(e.target.value))}
                    className="w-full h-8 border rounded mt-1 dark:border-border"
                  />
                </label>

                <label className="block">
                  <span className="text-xs text-gray-500 dark:text-muted-foreground">
                    字号：{tab === 'date' ? dateFontSize : serialFontSize}px
                  </span>
                  <input
                    type="range"
                    min={20}
                    max={96}
                    value={tab === 'date' ? dateFontSize : serialFontSize}
                    onChange={(e) =>
                      tab === 'date'
                        ? setDateFontSize(Number(e.target.value))
                        : setSerialFontSize(Number(e.target.value))
                    }
                    className="w-full mt-1"
                  />
                </label>
              </>
            )}
          </div>

          {/* 预览 */}
          <div className="w-60 flex flex-col items-center justify-center bg-gray-100 dark:bg-secondary rounded p-2">
            {result && (
              <img
                src={`data:image/png;base64,${result.base64}`}
                alt="印章预览"
                className="max-w-full max-h-36"
              />
            )}
            <div className="text-xs text-gray-500 dark:text-muted-foreground mt-2 text-center break-all">
              {previewText}
            </div>
            {tab === 'serial' && nextPreviewText && (
              <div className="text-[11px] text-gray-400 mt-1 text-center break-all">
                下一份：{nextPreviewText}
              </div>
            )}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-gray-200 dark:border-border flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 dark:border-border dark:hover:bg-secondary"
          >
            取消
          </button>
          <button
            onClick={handleSaveToLibrary}
            disabled={!result}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 dark:border-border dark:hover:bg-secondary disabled:opacity-40"
          >
            存入印章库
          </button>
          <button
            onClick={handlePlace}
            disabled={!result}
            className="px-3 py-1.5 text-sm bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-40"
          >
            放置到当前页
          </button>
        </div>
      </div>
    </div>
  )
}
