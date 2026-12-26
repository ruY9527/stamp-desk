/**
 * 导出选项弹窗（FEAT-12 扁平化 + FEAT-13 水印 + FEAT-14 数字签名）
 * 点击「导出PDF」后弹出，统一配置增强选项并执行完整导出流水线：
 *  盖章 → 水印（渲染进程 Canvas PNG）→ 可选扁平化 → 可选数字签名 → 保存。
 */
import { useEffect, useRef, useState } from 'react'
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
import { GenerateCertModal } from './GenerateCertModal'
import type { CertInfo, FlattenOptions } from '@shared/index'

interface ExportOptionsModalProps {
  onClose: () => void
}

export function ExportOptionsModal({ onClose }: ExportOptionsModalProps) {
  const pdfFile = useStampStore((s) => s.pdfFile)
  const watermark = useStampStore((s) => s.watermark)
  const pdfBuffer = useStampStore((s) => s.pdfBuffer)

  // 【FEAT-12/30】扁平化与压缩选项
  const [flatten, setFlatten] = useState(false)
  const [dpi, setDpi] = useState<150 | 200 | 300>(200)
  const [jpegQuality, setJpegQuality] = useState(0.85)
  // 【FEAT-14/31】签名选项 + 自签名证书生成弹窗
  const [certPath, setCertPath] = useState('')
  const [password, setPassword] = useState('')
  const [certInfo, setCertInfo] = useState<CertInfo | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [showGenCert, setShowGenCert] = useState(false)
  const [busy, setBusy] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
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
    if (stamps.length === 0 && crossPageStamps.length === 0 && !(watermark.enabled && watermark.text.trim())) {
      toast.warning('请先放置印章、添加骑缝章或配置水印')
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
      // 1) 盖章（含水印 PNG）：水印在渲染进程转透明 PNG 后随参数传给主进程
      const stampParams: Parameters<typeof window.electronAPI.stampPdf>[0] = {
        filePath: pdfFile.filePath,
        stamps,
        crossPageStamps,
      }
      // 【FEAT-20】页面被删改 / 合并 / 图片转 PDF 后，优先用内存字节盖章，
      // 避免投影到磁盘临时文件，也保证导出的页序与预览完全一致。
      if (pdfBuffer) {
        stampParams.pdfBytes = new Uint8Array(pdfBuffer.slice(0))
      }
      if (watermark.enabled && watermark.text.trim()) {
        stampParams.watermark = {
          ...watermark,
          tileImageBase64: renderWatermarkTile(watermark),
        }
      }
      let bytes: Uint8Array = await window.electronAPI.stampPdf(stampParams)

      // 2) 【FEAT-12/30】扁平化：按 DPI 与 JPEG 质量栅格化后重建图像页 PDF
      if (flatten) {
        toast.info('正在扁平化，请稍候…')
        const pages = await rasterizePdfPages(
          bytes,
          dpi,
          (r) => {
            void r
          },
          jpegQuality,
          useStampStore.getState().pdfPassword
        )
        const options: FlattenOptions = { dpi, jpegQuality }
        bytes = await window.electronAPI.flattenPdf(pages, options)
      }

      // 3) 【FEAT-14】数字签名：证书验证通过后注入 PKCS#7 签名
      if (certPath && certInfo) {
        toast.info('正在附加数字签名…')
        bytes = await window.electronAPI.signPdf({
          pdfBytes: bytes,
          certPath,
          password,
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
          flattened: flatten,
          signed: !!(certPath && certInfo),
          watermarked: watermark.enabled && !!watermark.text.trim(),
          status: 'success',
        })
        // 【FEAT-33】导出成功后清除未导出草稿
        void window.electronAPI.clearDraft()
        toast.success('导出成功：' + saved.split(/[/\\]/).pop())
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
          <h2 className="text-base font-semibold">导出选项</h2>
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
              <Droplets size={15} className="text-blue-500" /> 文字水印
            </div>
            {watermark.enabled && watermark.text.trim() ? (
              <p className="text-xs text-green-600">
                已启用：「{watermark.text}」（斜向平铺于每页）
              </p>
            ) : (
              <p className="text-xs text-gray-400">未启用（可在右侧「水印」标签页配置）</p>
            )}
          </section>

          {/* 【FEAT-12】扁平化 */}
          <section className="border rounded-lg p-3 space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={flatten}
                onChange={(e) => setFlatten(e.target.checked)}
              />
              <Layers3 size={15} className="text-amber-500" /> 扁平化 PDF
            </label>
            <p className="text-xs text-gray-400 pl-6">
              将每页栅格化为图片，文字不再可选中/复制，防止内容被直接提取。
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
              <div className="bg-emerald-50 border border-emerald-200 rounded p-2 text-xs space-y-0.5">
                <div>颁发给：<span className="font-medium">{certInfo.subjectCN}</span></div>
                <div>颁发机构：{certInfo.issuerCN}</div>
                <div>
                  有效期：{new Date(certInfo.validFrom).toLocaleDateString()} ~{' '}
                  {new Date(certInfo.validTo).toLocaleDateString()}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* 底部操作 */}
        <div className="flex justify-end gap-2 px-5 py-3 border-t bg-gray-50">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 text-sm border rounded-md hover:bg-white disabled:opacity-50"
          >
            取消
          </button>
          <button
            onClick={handleExport}
            disabled={busy}
            className="px-4 py-2 text-sm bg-green-500 text-white rounded-md hover:bg-green-600 disabled:opacity-50 flex items-center gap-1"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : '确认导出'}
          </button>
        </div>
      </div>
      {/* 【FEAT-31】内置自签名 P12 证书生成器弹窗 */}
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
    </div>
  )
}
