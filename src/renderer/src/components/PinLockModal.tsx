/**
 * 印章 PIN 锁弹窗（FEAT-35）
 * 支持两种模式：
 * - unlock：输入 4~8 位数字 PIN 解锁（仅内存会话有效）
 * - configure：设置新 PIN / 修改或移除已有 PIN
 */
import { useState } from 'react'
import { Lock, ShieldCheck, Unlock, X } from 'lucide-react'
import { generatePinSalt, hashPin, isValidPinFormat, verifyPin } from '../../../core/stampPin'
import type { StampConfig } from '@shared/index'

interface PinLockModalProps {
  mode: 'unlock' | 'configure'
  stamp: StampConfig
  onClose: () => void
  onUnlocked?: (stampId: string) => void
  onUpdatePin?: (stampId: string, patch: { pinHash?: string; pinSalt?: string }) => void
}

export function PinLockModal({ mode, stamp, onClose, onUnlocked, onUpdatePin }: PinLockModalProps) {
  const hasPin = Boolean(stamp.pinHash && stamp.pinSalt)
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (mode === 'unlock') {
      if (!verifyPin(currentPin, stamp.pinHash, stamp.pinSalt)) {
        setError('PIN 码错误，请重试')
        return
      }
      onUnlocked?.(stamp.id)
      onClose()
      return
    }

    // configure 模式：若已有 PIN，需先校验旧 PIN
    if (hasPin && !verifyPin(currentPin, stamp.pinHash, stamp.pinSalt)) {
      setError('当前 PIN 码不正确')
      return
    }
    if (!isValidPinFormat(newPin)) {
      setError('请输入 4~8 位数字作为新 PIN 码')
      return
    }
    if (newPin !== confirmPin) {
      setError('两次输入的新 PIN 码不一致')
      return
    }
    const salt = generatePinSalt()
    const hash = hashPin(newPin, salt)
    onUpdatePin?.(stamp.id, { pinHash: hash, pinSalt: salt })
    onClose()
  }

  const handleRemovePin = () => {
    setError('')
    if (hasPin && !verifyPin(currentPin, stamp.pinHash, stamp.pinSalt)) {
      setError('请先输入正确的当前 PIN 码后再移除')
      return
    }
    onUpdatePin?.(stamp.id, { pinHash: undefined, pinSalt: undefined })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-xl bg-white dark:bg-gray-800 shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2 text-sm font-medium text-gray-800 dark:text-gray-100">
            {mode === 'unlock' ? <Lock size={16} className="text-amber-500" /> : <ShieldCheck size={16} className="text-blue-500" />}
            <span>{mode === 'unlock' ? '解锁受保护印章' : hasPin ? '管理印章 PIN 锁' : '设置印章 PIN 锁'}</span>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            印章：<span className="font-medium text-gray-700 dark:text-gray-200">{stamp.name}</span>
          </p>

          {(mode === 'unlock' || hasPin) && (
            <div>
              <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">
                {mode === 'unlock' ? '请输入 PIN 码（4~8 位数字）' : '当前 PIN 码'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                autoFocus
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 outline-none focus:border-blue-500 tracking-widest"
                placeholder="••••"
              />
            </div>
          )}

          {mode === 'configure' && (
            <>
              <div>
                <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">
                  {hasPin ? '新 PIN 码（4~8 位数字）' : '设置 PIN 码（4~8 位数字）'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  autoFocus={!hasPin}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 outline-none focus:border-blue-500 tracking-widest"
                  placeholder="••••"
                />
              </div>
              <div>
                <label className="block text-xs text-gray-600 dark:text-gray-300 mb-1">确认新 PIN 码</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 outline-none focus:border-blue-500 tracking-widest"
                  placeholder="••••"
                />
              </div>
              <p className="text-[11px] text-gray-400">
                仅在本地保存加盐 SHA-256 哈希，不保存明文；解锁状态仅当前会话有效。
              </p>
            </>
          )}

          {error && <p className="text-xs text-red-500">{error}</p>}

          <div className="flex items-center justify-between pt-2 gap-2">
            {mode === 'configure' && hasPin ? (
              <button
                type="button"
                onClick={handleRemovePin}
                className="px-3 py-1.5 text-xs rounded-lg border border-red-200 text-red-600 hover:bg-red-50 flex items-center gap-1"
              >
                <Unlock size={12} /> 移除 PIN
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                {mode === 'unlock' ? '解锁' : '保存'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
