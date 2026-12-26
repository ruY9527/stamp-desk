/**
 * 【FEAT-04】全局快捷键
 * - Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做
 * - Ctrl/Cmd+C 复制选中印章、Ctrl/Cmd+V 粘贴
 * - Delete/Backspace 删除选中印章
 * - 方向键微调选中印章（Shift 加速 10 倍）
 *
 * 焦点在 input/textarea/select/contentEditable 时不拦截，避免干扰文本输入。
 */

import { useEffect } from 'react'
import { useStampStore } from '../stores/useStampStore'

/** 微调步长（归一化比例，约等于 1px / 10px on 500px 画布） */
const STEP = 0.002
const STEP_FAST = 0.02

function isEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

/** 检测是否存在打开的模态弹窗（避免画布快捷键穿透操作背景印章） */
function hasOpenModal(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"], [aria-modal="true"], .fixed.inset-0')
  )
}

export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 文本输入态或存在模态弹窗时不拦截任何画布快捷键
      if (isEditingTarget(e.target) || hasOpenModal()) return

      const state = useStampStore.getState()
      if (!state.pdfFile) return
      const mod = e.ctrlKey || e.metaKey

      // 撤销 / 重做
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) state.redo()
        else state.undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        state.redo()
        return
      }

      if (mod && e.key.toLowerCase() === 'c' && state.selectedPlacedStampId) {
        // 若用户正在选择文本，不劫持原生复制
        if (window.getSelection()?.toString()) return
        e.preventDefault()
        state.copySelectedStamp()
        return
      }
      if (mod && e.key.toLowerCase() === 'v' && state.clipboard) {
        e.preventDefault()
        state.pasteStamp()
        return
      }

      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        state.selectAllOnCurrentPage()
        return
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedPlacedStampIds.length > 0) {
        e.preventDefault()
        state.removeSelectedStamps()
        return
      }

      // 方向键微调（支持多选成组微调，自动跳过锁定印章；长按连发仅首次压栈）
      const step = e.shiftKey ? STEP_FAST : STEP
      const deltas: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      }
      const delta = deltas[e.key]
      if (delta && state.selectedPlacedStampIds.length > 0) {
        e.preventDefault()
        state.nudgeSelectedStamp(delta[0], delta[1], !e.repeat)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
