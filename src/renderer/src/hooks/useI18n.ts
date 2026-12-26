/**
 * 客户端多语言 Hook（FEAT-40）
 * 轻量模块级发布/订阅，切换语言时所有挂载组件即时刷新，并同步写入 AppPrefs。
 */
import { useSyncExternalStore } from 'react'
import { normalizeLocale, toggleLocale, translate, type AppLocale } from '../../../core/i18n'

let currentLocale: AppLocale = normalizeLocale(
  typeof navigator !== 'undefined' ? navigator.language : 'zh-CN'
)
const listeners = new Set<() => void>()

function emit(next: AppLocale): void {
  if (currentLocale === next) return
  currentLocale = next
  for (const fn of listeners) fn()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setAppLocale(next: AppLocale, persist = true): void {
  emit(next)
  if (persist && typeof window !== 'undefined' && window.electronAPI?.setTraySetting) {
    void window.electronAPI.setTraySetting({ locale: next })
  }
}

export function getAppLocale(): AppLocale {
  return currentLocale
}

export function useI18n() {
  const locale = useSyncExternalStore(subscribe, getAppLocale, getAppLocale)

  return {
    locale,
    setLocale: (next: AppLocale) => setAppLocale(next, true),
    toggle: () => setAppLocale(toggleLocale(locale), true),
    t: (key: string, params?: Record<string, string | number>) => translate(locale, key, params),
  }
}
