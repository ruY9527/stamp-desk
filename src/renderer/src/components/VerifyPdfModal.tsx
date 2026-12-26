/**
 * 【FEAT-32】PDF 签章与台账一键核验器弹窗
 *
 * 支持点击选择或直接拖拽任意 PDF，一键核验：
 * 1) PDF 内嵌 PKCS#7 数字签名（签名人、颁发者、有效期、签名时间、ByteRange 摘要完整性）；
 * 2) 文件 SHA-256 与本机签章台账比对（确认是否本机签发、是否被篡改）。
 */
import { useEffect, useRef, useState } from 'react'
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  FileSearch,
  Loader2,
  X,
  CheckCircle2,
  XCircle,
  Download,
  ShieldPlus,
  Trash2,
} from 'lucide-react'
import { toast } from './Toast'
import { useI18n } from '../hooks/useI18n'
import { buildVerifyReportHtml } from '../../../core/verifyStatus'
import type { PdfVerifyReport, TrustedCertEntry } from '@shared/index'

interface VerifyPdfModalProps {
  onClose: () => void
}

export function VerifyPdfModal({ onClose }: VerifyPdfModalProps) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<PdfVerifyReport | null>(null)
  const [dragging, setDragging] = useState(false)
  const [trustedCerts, setTrustedCerts] = useState<TrustedCertEntry[]>([])
  const [showTrusted, setShowTrusted] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    void window.electronAPI
      .listTrustedCerts()
      .then((list) => {
        if (mountedRef.current) setTrustedCerts(list)
      })
      .catch(() => {})
    return () => {
      mountedRef.current = false
    }
  }, [])

  const handleTrustSignature = async (sig: PdfVerifyReport['signatures'][number]) => {
    if (!sig.certFingerprintSha256) return
    try {
      const next = await window.electronAPI.addTrustedCert({
        fingerprintSha256: sig.certFingerprintSha256,
        subjectCN: sig.signerCN,
        issuerCN: sig.issuerCN,
        note: '核验弹窗手动信任',
      })
      if (!mountedRef.current) return
      setTrustedCerts(next)
      toast.success(`已将证书「${sig.signerCN}」加入本机信任列表`)
      if (report?.filePath) {
        await runVerify(report.filePath)
      }
    } catch (err) {
      toast.error('加入信任列表失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  const handleRemoveTrusted = async (fp: string) => {
    try {
      const next = await window.electronAPI.removeTrustedCert(fp)
      if (!mountedRef.current) return
      setTrustedCerts(next)
      toast.info('已移出本机信任证书列表')
      if (report?.filePath) {
        await runVerify(report.filePath)
      }
    } catch {
      toast.error('移除信任证书失败')
    }
  }

  const handleExportReport = async () => {
    if (!report) return
    try {
      const html = buildVerifyReportHtml(report)
      const baseName = report.fileName.replace(/\.pdf$/i, '')
      const saved = await window.electronAPI.exportVerifyReport(html, `${baseName}_签章核验报告.html`)
      if (saved) toast.success(`核验报告已导出：${saved.split(/[/\\]/).pop()}`)
    } catch (err) {
      toast.error('导出核验报告失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  const runVerify = async (filePath: string) => {
    if (busy) return
    setBusy(true)
    try {
      const res = await window.electronAPI.verifyPdfSignature(filePath)
      if (mountedRef.current) setReport(res)
    } catch (err) {
      if (mountedRef.current) {
        toast.error('核验失败：' + (err instanceof Error ? err.message : '未知错误'))
      }
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  const handleSelect = async () => {
    if (busy) return
    const paths = await window.electronAPI.selectPdf()
    if (paths && paths.length > 0) {
      await runVerify(paths[0])
    }
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragging(false)
    if (busy) return
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.name.toLowerCase().endsWith('.pdf')
    )
    if (!file) {
      toast.warning('请拖入 PDF 文件进行核验')
      return
    }
    const p = window.electronAPI.getPathForFile(file)
    if (p) await runVerify(p)
  }

  const statusStyle = (status: PdfVerifyReport['overallStatus']) => {
    if (status === 'verified')
      return 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-300'
    if (status === 'tampered')
      return 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/30 dark:border-red-800 dark:text-red-300'
    if (status === 'warning')
      return 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-300'
    return 'bg-gray-50 border-gray-200 text-gray-700 dark:bg-secondary dark:border-border dark:text-muted-foreground'
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onClose}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onDragLeave={(e) => {
        e.stopPropagation()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <div
        className="bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl w-[660px] max-w-[95vw] max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          e.stopPropagation()
          if (e.currentTarget.contains(e.relatedTarget as Node)) return
          setDragging(false)
        }}
        onDrop={(e) => void handleDrop(e)}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-gray-200 dark:border-border shrink-0">
          <span className="font-medium text-sm flex items-center gap-1.5">
            <ShieldCheck size={16} className="text-emerald-600" /> {t('verify.title')}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTrusted((v) => !v)}
              className="px-2 py-1 text-xs border border-gray-200 dark:border-border rounded hover:bg-gray-50 dark:hover:bg-secondary flex items-center gap-1"
              title="管理本机受信任的内部/自签名证书指纹"
            >
              <ShieldPlus size={13} className="text-emerald-600" /> {t('verify.trustStore', { count: trustedCerts.length })}
            </button>
            {report && (
              <button
                type="button"
                onClick={() => void handleExportReport()}
                className="px-2 py-1 text-xs bg-blue-500 text-white rounded hover:bg-blue-600 flex items-center gap-1"
              >
                <Download size={13} /> {t('verify.exportReport')}
              </button>
            )}
            <button onClick={onClose} className="p-1 text-gray-500 hover:text-gray-800">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 【FEAT-55】本机受信任证书指纹管理区 */}
        {showTrusted && (
          <div className="px-4 py-2.5 border-b border-gray-200 dark:border-border bg-emerald-50/40 dark:bg-emerald-950/20 text-xs space-y-1.5">
            <div className="font-medium text-gray-700 dark:text-foreground">
              本机受信任证书白名单（仅保存公钥 SHA-256 指纹，不含私钥）
            </div>
            {trustedCerts.length === 0 ? (
              <div className="text-gray-400">暂无本机信任证书。核验自签名文档时可一键信任企业内部证书。</div>
            ) : (
              <div className="space-y-1 max-h-28 overflow-auto">
                {trustedCerts.map((c) => (
                  <div
                    key={c.fingerprintSha256}
                    className="flex items-center justify-between gap-2 bg-white dark:bg-card px-2 py-1 rounded border border-gray-200 dark:border-border"
                  >
                    <div className="min-w-0">
                      <span className="font-medium">{c.subjectCN}</span>
                      <span className="ml-2 font-mono text-[10px] text-gray-400">
                        {c.fingerprintSha256.slice(0, 16)}…
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveTrusted(c.fingerprintSha256)}
                      className="text-red-500 hover:text-red-700 p-0.5"
                      title="移出信任列表"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="p-4 space-y-4 overflow-auto flex-1">
          {/* 拖拽 / 选择区 */}
          <div
            onClick={() => void handleSelect()}
            className={`border-2 border-dashed rounded-lg p-5 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                : 'border-gray-300 dark:border-border hover:border-blue-400'
            }`}
          >
            {busy ? (
              <div className="flex items-center justify-center gap-2 text-sm text-blue-600">
                <Loader2 size={18} className="animate-spin" /> 正在计算 SHA-256 并校验 PKCS#7 数字签名...
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex justify-center text-blue-500">
                  <FileSearch size={28} />
                </div>
                <div className="text-sm font-medium">点击选择或拖拽已盖章 PDF 到此处核验</div>
                <div className="text-xs text-gray-400">
                  自动校验 PKCS#7 数字签名完整性，并与本机签章台账哈希比对
                </div>
              </div>
            )}
          </div>

          {report && (
            <div className="space-y-3 text-xs">
              {/* 综合结论卡片 */}
              <div className={`p-3 rounded-lg border flex items-start gap-2.5 ${statusStyle(report.overallStatus)}`}>
                {report.overallStatus === 'verified' && <ShieldCheck size={18} className="shrink-0 mt-0.5" />}
                {report.overallStatus === 'tampered' && <ShieldAlert size={18} className="shrink-0 mt-0.5" />}
                {report.overallStatus === 'warning' && <AlertTriangle size={18} className="shrink-0 mt-0.5" />}
                {report.overallStatus === 'unsigned' && <FileSearch size={18} className="shrink-0 mt-0.5" />}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm">{report.summary}</div>
                  <div className="mt-1 opacity-80 break-all">
                    文件：{report.fileName}（{(report.fileSize / 1024).toFixed(1)} KB）
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] opacity-80 break-all">
                    SHA-256：{report.fileSha256}
                  </div>
                </div>
              </div>

              {/* 数字签名列表 */}
              <div>
                <div className="font-medium text-gray-700 dark:text-foreground mb-1.5">
                  数字签名（{report.signatures.length}）
                </div>
                {report.signatures.length === 0 ? (
                  <div className="p-2.5 rounded bg-gray-50 dark:bg-secondary/50 text-gray-400">
                    该 PDF 未包含 PKCS#7 数字签名
                  </div>
                ) : (
                  <div className="space-y-2">
                    {report.signatures.map((sig, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded border border-gray-200 dark:border-border space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-sm">{sig.signerCN}</span>
                          {sig.integrityValid ? (
                            <span className="text-emerald-600 flex items-center gap-1 font-medium">
                              <CheckCircle2 size={13} /> 摘要完整
                            </span>
                          ) : (
                            <span className="text-red-600 flex items-center gap-1 font-medium">
                              <XCircle size={13} /> 摘要不匹配（已篡改）
                            </span>
                          )}
                        </div>
                        <div className="text-gray-500 dark:text-muted-foreground flex items-center justify-between gap-2">
                          <span>
                            颁发机构：{sig.issuerCN}
                            {sig.isTrustedByLocalStore
                              ? '（命中本机信任证书）'
                              : sig.isSelfSigned
                                ? '（自签名）'
                                : ''}
                          </span>
                          {sig.isSelfSigned && sig.integrityValid && !sig.isTrustedByLocalStore && sig.certFingerprintSha256 && (
                            <button
                              type="button"
                              onClick={() => void handleTrustSignature(sig)}
                              className="px-2 py-0.5 text-[11px] border border-emerald-300 text-emerald-700 dark:text-emerald-300 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/30 shrink-0"
                            >
                              信任此证书
                            </button>
                          )}
                        </div>
                        {sig.reason && (
                          <div className="text-gray-500 dark:text-muted-foreground">
                            签署原因：{sig.reason}
                          </div>
                        )}
                        {sig.validTo && (
                          <div className="text-gray-500 dark:text-muted-foreground">
                            证书有效期：{new Date(sig.validFrom).toLocaleDateString()} ~{' '}
                            {new Date(sig.validTo).toLocaleDateString()}
                            {!sig.certNotExpired && <span className="text-red-500 ml-1">（已过期）</span>}
                          </div>
                        )}
                        {sig.signingTime && (
                          <div className="text-gray-500 dark:text-muted-foreground">
                            签名时间：{new Date(sig.signingTime).toLocaleString()}
                          </div>
                        )}
                        {!sig.coversWholeDocument && (
                          <div className="text-amber-600">提示：签名未覆盖至文档末尾，可能存在后续增量修改</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 本机台账匹配记录 */}
              <div>
                <div className="font-medium text-gray-700 dark:text-foreground mb-1.5">
                  本机签章台账溯源（{report.matchedAuditRecords.length}）
                </div>
                {report.matchedAuditRecords.length === 0 ? (
                  <div className="p-2.5 rounded bg-gray-50 dark:bg-secondary/50 text-gray-400">
                    本机签章台账中未找到该文件哈希的记录
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {report.matchedAuditRecords.map((rec) => (
                      <div
                        key={rec.id}
                        className="p-2.5 rounded border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-0.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium">
                            {new Date(rec.timestamp).toLocaleString()} ·{' '}
                            {rec.source === 'single'
                              ? '单文件'
                              : rec.source === 'batch'
                                ? '批量'
                                : rec.source === 'cli'
                                  ? '命令行 CLI'
                                  : '热文件夹'}
                          </span>
                          <span className="text-emerald-600">
                            {rec.outputSha256?.toLowerCase() === report.fileSha256.toLowerCase()
                              ? '匹配输出文件哈希'
                              : '匹配源文件哈希'}
                          </span>
                        </div>
                        <div className="text-gray-600 dark:text-muted-foreground">
                          印章：{rec.stampNames.join('、') || '—'}
                          {rec.templateName ? ` · 模板：${rec.templateName}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
