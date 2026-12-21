/**
 * 受保护 PDF 密码解密弹窗（FEAT-36）
 * 口令仅保留在当前渲染进程会话内存，禁止写入磁盘或日志。
 */
import { useState } from 'react'
import { KeyRound, X } from 'lucide-react'
import { useI18n } from '../hooks/useI18n'

interface PdfPasswordModalProps {
  fileName?: string
  incorrect?: boolean
  onSubmit: (password: string) => void
  onCancel: () => void
}

export function PdfPasswordModal({ fileName, incorrect, onSubmit, onCancel }: PdfPasswordModalProps) {
  const { t } = useI18n()
  const [password, setPassword] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) return
    onSubmit(password)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-sm rounded-xl bg-white dark:bg-gray-800 shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-100">
            <KeyRound size={16} className="text-amber-500" />
            <span>{t('pdf.passwordTitle')}</span>
          </div>
          <button onClick={onCancel} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          {fileName && (
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate" title={fileName}>
              {t('pdf.passwordFile')}{fileName}
            </p>
          )}
          <div>
            <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">{t('pdf.passwordLabel')}</label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('pdf.passwordPlaceholder')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 outline-none focus:border-blue-500"
            />
          </div>
          {incorrect && <p className="text-xs text-red-500">{t('pdf.passwordWrong')}</p>}
          <p className="text-[11px] text-gray-400">{t('pdf.passwordHint')}</p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={!password}
              className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('pdf.decryptOpen')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
