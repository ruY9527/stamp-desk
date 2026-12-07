/**
 * 暗黑模式主题 hook（FEAT-15）
 * 三态：light / dark / system（跟随系统）。
 * 选择持久化到 localStorage，并在 <html> 上切换 dark 类供 Tailwind darkMode:'class' 生效。
 */
import { useEffect, useState } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'stampdesk-theme'

function readStoredMode(): ThemeMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    if (value === 'light' || value === 'dark' || value === 'system') return value
  } catch {
    // localStorage 不可用时回退到 system
  }
  return 'system'
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

/** 应用主题到 documentElement（module 级工具，供 hook 与初始化共用） */
function applyTheme(mode: ThemeMode): void {
  const dark = mode === 'dark' || (mode === 'system' && systemPrefersDark())
  document.documentElement.classList.toggle('dark', dark)
}

export function useTheme() {
  const [mode, setModeState] = useState<ThemeMode>(() => readStoredMode())

  /** 切换主题并持久化 */
  const setMode = (next: ThemeMode) => {
    setModeState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // 忽略存储失败
    }
    applyTheme(next)
  }

  /** 亮/暗循环切换（工具栏快速按钮，system 暗色态下一次点击即切亮色） */
  const toggle = () => {
    const isCurrentlyDark = mode === 'dark' || (mode === 'system' && systemPrefersDark())
    setMode(isCurrentlyDark ? 'light' : 'dark')
  }

  // 初次挂载与模式变化时应用；system 模式监听系统偏好变化
  useEffect(() => {
    applyTheme(mode)
    if (mode !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system')
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [mode])

  return { mode, setMode, toggle }
}
