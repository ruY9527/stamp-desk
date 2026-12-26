/**
 * 导出选项弹窗（FEAT-12 扁平化 + FEAT-13 水印 + FEAT-14 数字签名）
 * 点击「导出PDF」后弹出，统一配置增强选项并执行完整导出流水线：
 *  盖章 → 水印（渲染进程 Canvas PNG）→ 可选扁平化 → 可选数字签名 → 保存。
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { X, Layers3, Droplets, ShieldCheck, FileSearch, Loader2, KeyRound } from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import { resolveStampsForExport } from './Toolbar'
import { renderWatermarkTile } from '../utils/watermarkDraw'
import { rasterizePdfPages } from '../utils/pdfRasterize'
import { buildStampedFilePath } from '../utils/file'
import { FLATTEN_PRESETS, estimateFlattenedSizeKb } from '../../../core/pdfSplit'
import { findLockedStampIds } from '../../../core/pinGuard'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import { useI18n } from '../hooks/useI18n'
import type { CertInfo, FlattenOptions } from '@shared/index'

const GenerateCertModal = lazy(() =>
  import('./GenerateCertModal').then((m) => ({ default: m.GenerateCertModal }))
)

interface ExportOptionsModalProps {
  onClose: () => void
}

export function ExportOptionsModal({ onClose }: ExportOptionsModalProps) {
  const { t } = useI18n()
  const pdfFile = useStampStore((s) => s.pdfFile)
  const watermark = useStampStore((s) => s.watermark)
  const pdfBuffer = useStampStore((s) => s.pdfBuffer)
  const pdfPassword = useStampStore((s) => s.pdfPassword)
  const redactions = useStampStore((s) => s.redactions)
  const isEncryptedPdf = Boolean(pdfPassword)
  const hasRedactions = redactions.length > 0

  const hasActiveWatermark =
    watermark.enabled &&
    (watermark.mode === 'image' ? Boolean(watermark.imageBase64) : Boolean(watermark.text.trim()))

  // 【FEAT-12/30/51/60】扁平化与压缩选项（加密 PDF 强制开启；含涂黑脱敏框时默认推荐勾选）
  const [flatten, setFlatten] = useState(isEncryptedPdf || hasRedactions)
  const [stripMetadata, setStripMetadata] = useState(false)
  const [dpi, setDpi] = useState<150 | 200 | 300>(200)
  const [jpegQuality, setJpegQuality] = useState(0.85)
  // 【FEAT-14/31/55】签名选项 + 自定义签名原因/地点 + 自签名证书生成弹窗
  const [certPath, setCertPath] = useState('')
  const [password, setPassword] = useState('')
  const [signReason, setSignReason] = useState(() => {
    try {
      return localStorage.getItem('stampdesk.signReason') || 'StampDesk 电子盖章'
    } catch {
      return 'StampDesk 电子盖章'
    }
  })
  const [signLocation, setSignLocation] = useState(() => {
    try {
      return localStorage.getItem('stampdesk.signLocation') || 'StampDesk'
    } catch {
      return 'StampDesk'
    }
  })
  const [certInfo, setCertInfo] = useState<CertInfo | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [showGenCert, setShowGenCert] = useState(false)
  const [busy, setBusy] = useState(false)
  // 【FEAT-75】导出完成后默认动作（none | reveal | open）
  const [afterExportAction, setAfterExportAction] = useState<'none' | 'reveal' | 'open'>('none')
  const mountedRef = useRef(true)

  useEffect(() => {
    if (isEncryptedPdf) setFlatten(true)
  }, [isEncryptedPdf])

  useEffect(() => {
    mountedRef.current = true
    void window.electronAPI
      .getTraySetting()
      .then((prefs) => {
        if (mountedRef.current && prefs?.afterExportAction) {
          setAfterExportAction(prefs.afterExportAction)
        }
      })
      .catch(() => {})
    return () => {
      mountedRef.current = false
    }
  }, [])

  /** 证书变更时清空已验证信息 */
  useEffect(() => {
    setCertInfo(null)
  }, [certPath, password])

  /** 【FEAT-14】选择证书文件 */
  const handleSelectCert = async () => {
    const path = await window.electronAPI.selectCert()
    if (path) setCertPath(path)
  }

  /** 【FEAT-14】验证证书密码并读取主体信息 */
  const handleVerifyCert = async () => {
    if (!certPath) {
      toast.warning('请先选择 P12/PFX 证书文件')
      return
    }
    setVerifying(true)
    try {
      const info = await window.electronAPI.verifyCert(certPath, password)
      setCertInfo(info)
      toast.success('证书验证成功')
    } catch (err) {
      setCertInfo(null)
      toast.error(err instanceof Error ? err.message : '证书验证失败')
    } finally {
      setVerifying(false)
    }
  }

  /** 执行完整导出流水线 */
  const handleExport = async () => {
    if (!pdfFile || busy) return
    const state = useStampStore.getState()
    // 【FEAT-35】纵深防御：导出前再次校验普通章与骑缝章引用的受 PIN 保护印章是否全部已解锁
    const referencedIds = [
      ...Object.values(state.pageStamps).flat().map((s) => s.stampConfigId),
      ...state.crossPageStamps.map((c) => c.stampConfigId),
    ]
    const lockedIds = findLockedStampIds(referencedIds, state.stampConfigs, state.unlockedStampIds)
    if (lockedIds.length > 0) {
      const names = lockedIds
        .map((id) => state.stampConfigs.find((c) => c.id === id)?.name || id)
        .join('、')
      toast.warning(`以下受 PIN 保护的印章尚未解锁，请先解锁后再导出：${names}`)
      return
    }
    // 【FEAT-27】仅当实际使用的印章中包含防伪二维码章时计算源文件 SHA-256 注入 {sha256_16}
    let sha256: string | undefined
    const refIdSet = new Set(referencedIds)
    const hasQr = state.stampConfigs.some((c) => refIdSet.has(c.id) && c.dynamicSpec?.kind === 'qr')
    if (hasQr) {
      try {
        sha256 = await window.electronAPI.hashPdfBytes(
          pdfBuffer ? { bytes: new Uint8Array(pdfBuffer.slice(0)) } : { filePath: pdfFile.filePath }
        )
      } catch {
        sha256 = undefined
      }
    }
    const { stamps, crossPageStamps } = resolveStampsForExport(0, new Date(), {
      fileName: pdfFile.fileName,
      pageCount: pdfFile.pageCount,
      sha256,
    })
    if (stamps.length === 0 && crossPageStamps.length === 0 && !hasActiveWatermark && redactions.length === 0) {
      toast.warning('请先放置印章、添加骑缝章、绘制脱敏遮罩或配置水印')
      return
    }
    if (certPath && !certInfo) {
      const ok = await confirmDialog({
        title: '签名证书未验证',
        message: '已选择证书但尚未验证。未验证前无法附加数字签名，是否仍要导出不含签名的 PDF？',
        confirmText: '继续导出',
        danger: true,
      })
      if (!ok) return
    }

    setBusy(true)
    try {
      // 1) 准备盖章参数（含文字/图片水印、脱敏遮罩与元数据清理）
      const stampParams: Parameters<typeof window.electronAPI.stampPdf>[0] = {
        filePath: pdfFile.filePath,
        stamps,
        crossPageStamps,
        ...(redactions.length > 0 ? { redactions } : {}),
        ...(stripMetadata ? { stripMetadata: true } : {}),
      }
      if (hasActiveWatermark) {
        stampParams.watermark =
          watermark.mode === 'image'
            ? { ...watermark }
            : {
                ...watermark,
                tileImageBase64: renderWatermarkTile(watermark),
              }
      }

      // 【FEAT-51】加密 PDF 解密直通扁平化闭环：先用 pdf.js + 内存口令解密栅格化为干净无加密 PDF，
      // 再由 pdfService 盖章/骑缝章/水印，最后按所选 DPI 扁平化合成防篡改 PDF。
      let bytes: Uint8Array
      if (isEncryptedPdf) {
        toast.info('检测到加密 PDF，正在使用会话密码解密并扁平化导出…')
        const rawSourceBytes = pdfBuffer
          ? new Uint8Array(pdfBuffer.slice(0))
          : new Uint8Array(await window.electronAPI.readFile(pdfFile.filePath))
        const decryptedPages = await rasterizePdfPages(
          rawSourceBytes,
          dpi,
          undefined,
          Math.max(0.9, jpegQuality),
          pdfPassword
        )
        const cleanUnencryptedPdf = await window.electronAPI.flattenPdf(decryptedPages, {
          dpi,
          jpegQuality: Math.max(0.9, jpegQuality),
        })
        stampParams.pdfBytes = cleanUnencryptedPdf
        const stampedClean = await window.electronAPI.stampPdf(stampParams)
        const finalPages = await rasterizePdfPages(stampedClean, dpi, undefined, jpegQuality)
        bytes = await window.electronAPI.flattenPdf(finalPages, { dpi, jpegQuality, stripMetadata })
      } else {
        // 【FEAT-20】页面被删改 / 合并 / 图片转 PDF 后，优先用内存字节盖章
        if (pdfBuffer) {
          stampParams.pdfBytes = new Uint8Array(pdfBuffer.slice(0))
        }
        bytes = await window.electronAPI.stampPdf(stampParams)

        // 2) 【FEAT-12/30】扁平化：按 DPI 与 JPEG 质量栅格化后重建图像页 PDF
        if (flatten) {
          toast.info('正在扁平化，请稍候…')
          const pages = await rasterizePdfPages(
            bytes,
            dpi,
            (r) => {
              void r
            },
            jpegQuality
          )
          const options: FlattenOptions = { dpi, jpegQuality, stripMetadata }
          bytes = await window.electronAPI.flattenPdf(pages, options)
        }
      }

      // 3) 【FEAT-14/55】数字签名：证书验证通过后注入 PKCS#7 签名（支持自定义原因/地点）
      if (certPath && certInfo) {
        try {
          localStorage.setItem('stampdesk.signReason', signReason.trim() || 'StampDesk 电子盖章')
          localStorage.setItem('stampdesk.signLocation', signLocation.trim() || 'StampDesk')
        } catch {
          // 忽略存储不可用
        }
        toast.info('正在附加数字签名…')
        bytes = await window.electronAPI.signPdf({
          pdfBytes: bytes,
          certPath,
          password,
          reason: signReason.trim() || undefined,
          location: signLocation.trim() || undefined,
        })
      }

      // 4) 保存
      const stampedPath = buildStampedFilePath(pdfFile.filePath)
      const defaultName = stampedPath.split(/[/\\]/).pop() || 'output.pdf'
      const saved = await window.electronAPI.saveFile(bytes, defaultName)
      if (saved) {
        // 【FEAT-23】单文件盖章成功 → 写入签章台账（合并普通章与骑缝章名称）
        const curState = useStampStore.getState()
        const stampNames = Array.from(
          new Set(
            [
              ...Object.values(curState.pageStamps).flat().map((s) => s.stampConfigId),
              ...curState.crossPageStamps.map((c) => c.stampConfigId),
            ]
              .map((id) => curState.stampConfigs.find((c) => c.id === id)?.name || '')
              .filter(Boolean)
          )
        )
        await window.electronAPI.appendAuditRecord({
          timestamp: Date.now(),
          source: 'single',
          sourceFileName: pdfFile.fileName,
          sourceFilePath: pdfFile.filePath,
          outputPath: saved,
          pageCount: pdfFile.pageCount,
          stampNames,
          flattened: flatten || isEncryptedPdf,
          signed: !!(certPath && certInfo),
          watermarked: hasActiveWatermark,
          status: 'success',
        })
        // 【FEAT-33】导出成功后清除未导出草稿
        void window.electronAPI.clearDraft()
        toast.success('导出成功：' + saved.split(/[/\\]/).pop())
        // 【FEAT-75】按用户偏好执行导出后动作
        if (afterExportAction === 'reveal') {
          void window.electronAPI.showItemInFolder(saved)
        } else if (afterExportAction === 'open') {
          void window.electronAPI.openFilePath(saved)
        }
        onClose()
      }
    } catch (err) {
      console.error('导出失败:', err)
      const message = err instanceof Error ? err.message : '未知错误'
      // 【FEAT-23】失败也留痕，便于事后追溯
      try {
        await window.electronAPI.appendAuditRecord({
          timestamp: Date.now(),
          source: 'single',
          sourceFileName: pdfFile.fileName,
          sourceFilePath: pdfFile.filePath,
          outputPath: '',
          pageCount: pdfFile.pageCount,
          stampNames: [],
          flattened: flatten,
          signed: false,
          watermarked: watermark.enabled,
          status: 'failed',
          error: message,
        })
      } catch {
        // 台账写入失败不影响主流程
      }
      toast.error('导出失败：' + message)
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        className="w-[520px] max-h-[88vh] overflow-auto bg-white dark:bg-card rounded-xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏 */}
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h2 className="text-base font-semibold">{t('export.title')}</h2>
          <button
            disabled={busy}
            onClick={() => {
              if (!busy) onClose()
            }}
            className="p-1 text-gray-400 hover:text-gray-700 disabled:opacity-30"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* 水印状态 */}
          <section>
            <div className="flex items-center gap-1.5 text-sm font-medium mb-1">
              <Droplets size={15} className="text-blue-500" /> 水印设置
            </div>
            {hasActiveWatermark ? (
              <p className="text-xs text-green-600">
                {watermark.mode === 'image'
                  ? `已启用图片水印（${watermark.layout === 'center' ? '页面居中单张' : '满页斜向平铺'}）`
                  : `已启用文字水印：「${watermark.text}」（${watermark.layout === 'center' ? '页面居中单张' : '满页斜向平铺'}）`}
              </p>
            ) : (
              <p className="text-xs text-gray-400">未启用（可在右侧「水印」标签页配置文字或图片水印）</p>
            )}
          </section>

          {/* 【FEAT-59/60】隐私安全：敏感元数据清理 & 涂黑脱敏提示 */}
          <section className="border rounded-lg p-3 space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={stripMetadata}
                onChange={(e) => setStripMetadata(e.target.checked)}
              />
              清理 PDF 敏感元数据
            </label>
            <p className="text-xs text-gray-400 pl-6">
              移除原文档的作者、主题、关键词与软件生成痕迹，防止外发泄露内部信息。
            </p>
            {hasRedactions && (
              <div className="ml-6 p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200">
                当前文档含 <strong>{redactions.length}</strong> 处涂黑脱敏遮罩。
                {flatten || isEncryptedPdf
                  ? '已勾选扁平化，遮罩将彻底烧录进像素层，底层文字无法提取。'
                  : '注意：未勾选扁平化时仅以矢量矩形覆盖，建议勾选下方「扁平化 PDF」以彻底防止底层文字被复制！'}
              </div>
            )}
          </section>

          {/* 【FEAT-12/51】扁平化 */}
          <section className="border rounded-lg p-3 space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={flatten || isEncryptedPdf}
                disabled={isEncryptedPdf}
                onChange={(e) => setFlatten(e.target.checked)}
              />
              <Layers3 size={15} className="text-amber-500" /> 扁平化 PDF
              {isEncryptedPdf && (
                <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                  加密 PDF 自动启用
                </span>
              )}
            </label>
            <p className="text-xs text-gray-400 pl-6">
              {isEncryptedPdf
                ? '当前 PDF 受密码保护，系统将使用内存会话口令自动解密并扁平化合成防篡改 PDF，口令不会落盘。'
                : '将每页栅格化为图片，文字不再可选中/复制，防止内容被直接提取。'}
            </p>
            {flatten && (
              <div className="pl-6 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {FLATTEN_PRESETS.map((p) => {
                    const active = dpi === p.dpi && Math.abs(jpegQuality - p.jpegQuality) < 0.03
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setDpi(p.dpi)
                          setJpegQuality(p.jpegQuality)
                        }}
                        title={p.desc}
                        className={`px-2 py-1 text-xs rounded border ${
                          active
                            ? 'bg-blue-500 text-white border-blue-500'
                            : 'bg-white dark:bg-secondary text-gray-600 dark:text-muted-foreground border-gray-200 dark:border-border'
                        }`}
                      >
                        {p.label} ({p.dpi}DPI)
                      </button>
                    )
                  })}
                </div>
                <div className="flex items-center gap-3 text-xs text-gray-600 dark:text-muted-foreground">
                  <label className="flex items-center gap-1.5 flex-1">
                    JPEG 质量
                    <input
                      type="range"
                      min={0.55}
                      max={0.95}
                      step={0.05}
                      value={jpegQuality}
                      onChange={(e) => setJpegQuality(Number(e.target.value))}
                      className="flex-1"
                    />
                    <span className="w-8 text-right">{Math.round(jpegQuality * 100)}%</span>
                  </label>
                  {pdfFile && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                      预计约 {(estimateFlattenedSizeKb(pdfFile.pageCount, dpi, jpegQuality) / 1024).toFixed(1)} MB
                    </span>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 【FEAT-14/31】数字签名 */}
          <section className="border rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <ShieldCheck size={15} className="text-emerald-500" /> 数字签名（P12 / PFX）
              </div>
              <button
                type="button"
                onClick={() => setShowGenCert(true)}
                className="text-xs text-emerald-600 hover:underline flex items-center gap-1"
              >
                <KeyRound size={12} /> 生成自签名证书
              </button>
            </div>
            <p className="text-xs text-gray-400">
              可选。附加基于证书的 PKCS#7 数字签名，密码仅在内存中使用，不会写入配置文件。
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleSelectCert}
                className="px-3 py-1.5 text-xs border rounded hover:bg-gray-50 flex items-center gap-1"
              >
                <FileSearch size={13} /> 选择证书
              </button>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="证书密码"
                className="flex-1 px-2 py-1.5 text-xs border rounded"
              />
              <button
                onClick={handleVerifyCert}
                disabled={verifying || !certPath}
                className="px-3 py-1.5 text-xs bg-emerald-500 text-white rounded hover:bg-emerald-600 disabled:opacity-50 flex items-center gap-1"
              >
                {verifying ? <Loader2 size={13} className="animate-spin" /> : '验证'}
              </button>
            </div>
            {certPath && (
              <p className="text-xs text-gray-500 truncate" title={certPath}>
                证书：{certPath.split(/[/\\]/).pop()}
              </p>
            )}
            {certInfo && (
              <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded p-2 text-xs space-y-1.5">
                <div>颁发给：<span className="font-medium">{certInfo.subjectCN}</span></div>
                <div>颁发机构：{certInfo.issuerCN}</div>
                <div>
                  有效期：{new Date(certInfo.validFrom).toLocaleDateString()} ~{' '}
                  {new Date(certInfo.validTo).toLocaleDateString()}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <input
                    value={signReason}
                    onChange={(e) => setSignReason(e.target.value)}
                    placeholder="签署原因（如：合同盖章确认）"
                    className="px-2 py-1 text-xs border rounded bg-white dark:bg-secondary dark:border-border"
                  />
                  <input
                    value={signLocation}
                    onChange={(e) => setSignLocation(e.target.value)}
                    placeholder="签署地点（如：上海）"
                    className="px-2 py-1 text-xs border rounded bg-white dark:bg-secondary dark:border-border"
                  />
                </div>
              </div>
            )}
          </section>
        </div>

        {/* 底部操作 */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t bg-gray-50 dark:bg-secondary/40 dark:border-border">
          <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-muted-foreground">
            <span>导出后</span>
            <select
              value={afterExportAction}
              disabled={busy}
              onChange={(e) => {
                const next = e.target.value as 'none' | 'reveal' | 'open'
                setAfterExportAction(next)
                void window.electronAPI.setTraySetting({ afterExportAction: next })
              }}
              className="border border-gray-200 dark:border-border dark:bg-card rounded px-1.5 py-1 text-xs"
            >
              <option value="none">无动作</option>
              <option value="reveal">在文件夹中定位</option>
              <option value="open">用默认应用打开</option>
            </select>
          </label>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              disabled={busy}
              className="px-4 py-2 text-sm border rounded-md hover:bg-white disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={handleExport}
              disabled={busy}
              className="px-4 py-2 text-sm bg-green-500 text-white rounded-md hover:bg-green-600 disabled:opacity-50 flex items-center gap-1"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : t('export.confirm')}
            </button>
          </div>
        </div>
      </div>
      {/* 【FEAT-31】内置自签名 P12 证书生成器弹窗 */}
      <Suspense fallback={null}>
        {showGenCert && (
          <GenerateCertModal
            onClose={() => setShowGenCert(false)}
            onGenerated={(newPath, newPwd) => {
              setCertPath(newPath)
              setPassword(newPwd)
              void window.electronAPI
                .verifyCert(newPath, newPwd)
                .then((info) => setCertInfo(info))
                .catch(() => setCertInfo(null))
            }}
          />
        )}
      </Suspense>
    </div>
  )
}
