/**
 * 客户端多语言（i18n）纯函数层（FEAT-40）
 *
 * 零依赖：供渲染进程 Hook 与 Vitest 单测共用。
 */

export type AppLocale = 'zh-CN' | 'en-US'

export const DEFAULT_LOCALE: AppLocale = 'zh-CN'

const MESSAGES: Record<AppLocale, Record<string, string>> = {
  'zh-CN': {
    'app.title': 'StampDesk',
    'toolbar.openPdf': '打开 PDF',
    'toolbar.exportPdf': '导出 PDF',
    'toolbar.saveTemplate': '存为模板',
    'toolbar.updateTemplate': '更新模板',
    'toolbar.textStamp': '批注章',
    'toolbar.audit': '台账',
    'toolbar.verify': '核验',
    'toolbar.updates': '检查更新',
    'toolbar.shortcuts': '快捷键',
    'toolbar.langSwitch': 'EN',
    'tab.copyPage': '复制本页',
    'tab.copyAll': '整篇',
    'tab.paste': '粘贴',
    'tab.closeConfirmTitle': '关闭标签页',
    'pin.unlockTitle': '解锁受保护印章',
    'pin.configureTitle': '管理印章 PIN 锁',
    'pin.wrong': 'PIN 码错误，请重试',
    'pdf.passwordTitle': '此 PDF 受密码保护',
    'pdf.passwordWrong': '密码不正确，请重新输入。',
    'common.cancel': '取消',
    'common.confirm': '确定',
    'common.save': '保存',
  },
  'en-US': {
    'app.title': 'StampDesk',
    'toolbar.openPdf': 'Open PDF',
    'toolbar.exportPdf': 'Export PDF',
    'toolbar.saveTemplate': 'Save Template',
    'toolbar.updateTemplate': 'Update Template',
    'toolbar.textStamp': 'Note',
    'toolbar.audit': 'Ledger',
    'toolbar.verify': 'Verify',
    'toolbar.updates': 'Updates',
    'toolbar.shortcuts': 'Shortcuts',
    'toolbar.langSwitch': '中',
    'tab.copyPage': 'Copy Page',
    'tab.copyAll': 'All',
    'tab.paste': 'Paste',
    'tab.closeConfirmTitle': 'Close Tab',
    'pin.unlockTitle': 'Unlock Protected Stamp',
    'pin.configureTitle': 'Manage Stamp PIN Lock',
    'pin.wrong': 'Incorrect PIN, please try again',
    'pdf.passwordTitle': 'Password-Protected PDF',
    'pdf.passwordWrong': 'Incorrect password, please try again.',
    'common.cancel': 'Cancel',
    'common.confirm': 'OK',
    'common.save': 'Save',
  },
}

/** 归一化系统语言到受支持的 locale */
export function normalizeLocale(raw?: string | null): AppLocale {
  if (!raw) return DEFAULT_LOCALE
  const lower = raw.toLowerCase()
  if (lower.startsWith('en')) return 'en-US'
  return 'zh-CN'
}

/** 翻译函数：支持 `{key}` 占位插值，缺失时回退中文再回退 key */
export function translate(
  locale: AppLocale,
  key: string,
  params?: Record<string, string | number>
): string {
  let template = MESSAGES[locale]?.[key] ?? MESSAGES[DEFAULT_LOCALE]?.[key] ?? key
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
    }
  }
  return template
}

/** 切换语言（zh-CN <-> en-US） */
export function toggleLocale(current: AppLocale): AppLocale {
  return current === 'zh-CN' ? 'en-US' : 'zh-CN'
}
