/**
 * 非阻塞确认对话框组件（BUG-14）
 * 替代原生 confirm()，Promise 化调用：const ok = await confirmDialog({...})
 */

import { useEffect, useState } from 'react'

interface ConfirmOptions {
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  /** 危险操作使用红色确认按钮 */
  danger?: boolean
}

type ConfirmResolver = (value: boolean) => void

let pending: { options: ConfirmOptions; resolve: ConfirmResolver } | null = null
let listener: (() => void) | null = null

/** 供组件订阅内部状态变化 */
function notify() {
  listener?.()
}

/**
 * 弹出确认框并等待用户选择；任何时刻只保留一个对话框。
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  // 若上一个对话框尚未处理，先按取消关闭
  if (pending) {
    pending.resolve(false)
    pending = null
  }
  return new Promise((resolve) => {
    pending = { options, resolve }
    notify()
  })
}

function settle(result: boolean) {
  if (!pending) return
  const { resolve } = pending
  pending = null
  notify()
  resolve(result)
}

/** 挂载在 App 根部的确认对话框 */
export function ConfirmDialogContainer() {
  const [, forceUpdate] = useState(0)

  useEffect(() => {
    listener = () => forceUpdate((n) => n + 1)
    return () => {
      listener = null
    }
  }, [])

  if (!pending) return null
  const { options } = pending

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40" role="dialog" aria-modal="true">
      <div className="bg-white dark:bg-card rounded-xl shadow-2xl w-full max-w-sm p-6">
        <h3 className="text-lg font-semibold text-gray-800 dark:text-foreground mb-2">{options.title}</h3>
        <p className="text-sm text-gray-600 dark:text-muted-foreground whitespace-pre-wrap mb-6">{options.message}</p>
        <div className="flex justify-end gap-3">
          <button
            className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
            onClick={() => settle(false)}
          >
            {options.cancelText || '取消'}
          </button>
          <button
            className={`px-4 py-2 rounded-lg text-white ${
              options.danger ? 'bg-red-500 hover:bg-red-600' : 'bg-blue-500 hover:bg-blue-600'
            }`}
            onClick={() => settle(true)}
          >
            {options.confirmText || '确定'}
          </button>
        </div>
      </div>
    </div>
  )
}
