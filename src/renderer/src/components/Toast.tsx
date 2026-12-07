/**
 * 非阻塞 Toast 提示组件（BUG-14）
 * 用模块级订阅实现，任意模块可直接调用 toast.success/error，无需层层透传 context。
 */

import { useEffect, useState } from 'react'
import { CheckCircle2, XCircle, Info, AlertTriangle, X } from 'lucide-react'

type ToastType = 'success' | 'error' | 'info' | 'warning'

interface ToastItem {
  id: string
  type: ToastType
  message: string
}

type Listener = (items: ToastItem[]) => void

let toastItems: ToastItem[] = []
const listeners = new Set<Listener>()

function emit() {
  listeners.forEach((listener) => listener([...toastItems]))
}

function dismiss(id: string) {
  toastItems = toastItems.filter((item) => item.id !== id)
  emit()
}

function push(type: ToastType, message: string, duration = 3600) {
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  toastItems = [...toastItems, { id, type, message }]
  emit()
  // 定时自动消失，全程不阻塞 JS 主线程交互
  window.setTimeout(() => dismiss(id), duration)
}

export const toast = {
  success: (message: string) => push('success', message),
  error: (message: string) => push('error', message, 5000),
  info: (message: string) => push('info', message),
  warning: (message: string) => push('warning', message),
}

const styles: Record<ToastType, string> = {
  success: 'bg-emerald-600 text-white border-emerald-700',
  error: 'bg-red-600 text-white border-red-700',
  info: 'bg-blue-600 text-white border-blue-700',
  warning: 'bg-amber-500 text-white border-amber-600',
}

/** 【FEAT-15】Toast 类型图标统一使用 Lucide */
const icons: Record<ToastType, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
}

/** 挂载在 App 根部的 Toast 容器 */
export function ToastContainer() {
  const [items, setItems] = useState<ToastItem[]>([])

  useEffect(() => {
    listeners.add(setItems)
    setItems([...toastItems])
    return () => {
      listeners.delete(setItems)
    }
  }, [])

  return (
    <div className="fixed top-4 right-4 z-[100] flex flex-col gap-2 pointer-events-none">
      {items.map((item) => (
        <div
          key={item.id}
          className={`pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-lg shadow-lg border text-sm max-w-sm ${styles[item.type]}`}
          role="status"
        >
          {(() => {
            const Icon = icons[item.type]
            return <Icon size={17} className="shrink-0" />
          })()}
          <span className="flex-1 break-words">{item.message}</span>
          <button
            className="ml-1 text-white/80 hover:text-white leading-none"
            onClick={() => dismiss(item.id)}
            title="关闭"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
