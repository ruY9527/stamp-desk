/**
 * 客户端多语言（i18n）纯函数层（FEAT-40 / FEAT-42）
 *
 * 零依赖：供渲染进程 Hook 与 Vitest 单测共用。
 * 所有 zh-CN 与 en-US 的键集合须保持严格一致（由 tests/i18n.test.ts 校验）。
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
    'toolbar.reset': '重置',
    'toolbar.langSwitch': 'EN',
    'tab.copyPage': '复制本页',
    'tab.copyAll': '整篇',
    'tab.paste': '粘贴',
    'tab.newTab': '在新标签页打开 PDF',
    'tab.close': '关闭标签页',
    'tab.closeConfirmTitle': '关闭标签页',
    'tab.closeConfirmMessage': '“{fileName}” 中仍有 {count} 枚已放置印章，确定关闭此标签页吗？',
    'pin.unlockTitle': '解锁受保护印章',
    'pin.configureTitle': '管理印章 PIN 锁',
    'pin.setTitle': '设置印章 PIN 锁',
    'pin.stampLabel': '印章：',
    'pin.inputLabel': '请输入 PIN 码（4~8 位数字）',
    'pin.currentLabel': '当前 PIN 码',
    'pin.newLabel': '新 PIN 码（4~8 位数字）',
    'pin.setNewLabel': '设置 PIN 码（4~8 位数字）',
    'pin.confirmLabel': '确认新 PIN 码',
    'pin.hint': '仅在本地保存加盐 SHA-256 哈希，不保存明文；解锁状态仅当前会话有效。',
    'pin.wrong': 'PIN 码错误，请重试',
    'pin.currentWrong': '当前 PIN 码不正确',
    'pin.formatInvalid': '请输入 4~8 位数字作为新 PIN 码',
    'pin.mismatch': '两次输入的新 PIN 码不一致',
    'pin.removeWrong': '请先输入正确的当前 PIN 码后再移除',
    'pin.remove': '移除 PIN',
    'pin.unlock': '解锁',
    'pdf.passwordTitle': '此 PDF 受密码保护',
    'pdf.passwordFile': '文件：',
    'pdf.passwordLabel': '请输入打开密码',
    'pdf.passwordPlaceholder': '输入 PDF 密码…',
    'pdf.passwordWrong': '密码不正确，请重新输入。',
    'pdf.passwordHint': '密码仅在当前内存会话中使用，不会保存到本地或日志。',
    'pdf.decryptOpen': '解密打开',
    'batch.pinLockedWarning': '检测到 {count} 枚受 PIN 保护的印章尚未解锁，请先在右侧印章库解锁后再执行批量处理。',
    'batch.title': '批量处理',
    'batch.addFiles': '添加文件',
    'batch.addFolder': '导入文件夹',
    'batch.retryFailed': '重试失败 ({count})',
    'panel.stamps': '印章库',
    'panel.templates': '模板',
    'panel.crosspage': '骑缝章',
    'panel.watermark': '水印',
    'panel.searchPlaceholder': '搜索印章名称…',
    'panel.addImage': '+ 图片',
    'panel.generate': '生成',
    'panel.cutout': '抠图',
    'panel.dateStamp': '日期章',
    'panel.pageNumberStamp': '页码章',
    'panel.signaturePad': '手写签名',
    'panel.exportBackup': '导出备份',
    'panel.importBackup': '导入备份',
    'panel.importTemplateShare': '导入单模板分享包 (.sdtemplate.json)',
    'property.emptyHint': '点击画布上的印章以编辑属性（Shift+点击或空白框选可多选对齐）',
    'property.sizePreset': '尺寸预设',
    'property.width': '宽',
    'property.height': '高',
    'property.opacity': '透明度',
    'property.rotation': '旋转',
    'property.originTopLeft': '距左上',
    'property.originBottomRight': '距右下',
    'watermark.title': '水印设置',
    'watermark.enable': '启用',
    'watermark.modeText': '文字水印',
    'watermark.modeImage': '图片/Logo',
    'watermark.layoutTile': '满页平铺',
    'watermark.layoutCenter': '居中单张',
    'export.title': '导出选项',
    'export.confirm': '确认导出',
    'verify.title': 'PDF 签章与台账一键核验',
    'verify.trustStore': '信任库 ({count})',
    'verify.exportReport': '导出报告',
    'audit.title': '签章台账',
    'audit.exportCsv': '导出台账 (CSV)',
    'audit.clear': '清空',
    'common.cancel': '取消',
    'common.confirm': '确定',
    'common.save': '保存',
    'common.close': '关闭',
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
    'toolbar.reset': 'Reset',
    'toolbar.langSwitch': '中',
    'tab.copyPage': 'Copy Page',
    'tab.copyAll': 'All',
    'tab.paste': 'Paste',
    'tab.newTab': 'Open PDF in new tab',
    'tab.close': 'Close tab',
    'tab.closeConfirmTitle': 'Close Tab',
    'tab.closeConfirmMessage': '"{fileName}" still has {count} placed stamp(s). Close this tab?',
    'pin.unlockTitle': 'Unlock Protected Stamp',
    'pin.configureTitle': 'Manage Stamp PIN Lock',
    'pin.setTitle': 'Set Stamp PIN Lock',
    'pin.stampLabel': 'Stamp: ',
    'pin.inputLabel': 'Enter PIN (4–8 digits)',
    'pin.currentLabel': 'Current PIN',
    'pin.newLabel': 'New PIN (4–8 digits)',
    'pin.setNewLabel': 'Set PIN (4–8 digits)',
    'pin.confirmLabel': 'Confirm new PIN',
    'pin.hint': 'Only a salted SHA-256 hash is stored locally; unlock lasts for this session only.',
    'pin.wrong': 'Incorrect PIN, please try again',
    'pin.currentWrong': 'Current PIN is incorrect',
    'pin.formatInvalid': 'Please enter 4–8 digits for the new PIN',
    'pin.mismatch': 'The two PIN entries do not match',
    'pin.removeWrong': 'Enter the current PIN correctly before removing it',
    'pin.remove': 'Remove PIN',
    'pin.unlock': 'Unlock',
    'pdf.passwordTitle': 'Password-Protected PDF',
    'pdf.passwordFile': 'File: ',
    'pdf.passwordLabel': 'Enter open password',
    'pdf.passwordPlaceholder': 'Enter PDF password…',
    'pdf.passwordWrong': 'Incorrect password, please try again.',
    'pdf.passwordHint': 'Password is kept in memory for this session only and never written to disk.',
    'pdf.decryptOpen': 'Unlock & Open',
    'batch.pinLockedWarning': '{count} PIN-protected stamp(s) are still locked. Unlock them in the Stamp Panel before running batch processing.',
    'batch.title': 'Batch Processing',
    'batch.addFiles': 'Add Files',
    'batch.addFolder': 'Add Folder',
    'batch.retryFailed': 'Retry Failed ({count})',
    'panel.stamps': 'Stamps',
    'panel.templates': 'Templates',
    'panel.crosspage': 'Cross-Page',
    'panel.watermark': 'Watermark',
    'panel.searchPlaceholder': 'Search stamps…',
    'panel.addImage': '+ Image',
    'panel.generate': 'Create',
    'panel.cutout': 'Cutout',
    'panel.dateStamp': 'Date',
    'panel.pageNumberStamp': 'Page No.',
    'panel.signaturePad': 'Sign Pad',
    'panel.exportBackup': 'Export Backup',
    'panel.importBackup': 'Import Backup',
    'panel.importTemplateShare': 'Import Shared Template (.sdtemplate.json)',
    'property.emptyHint': 'Click a stamp on the canvas to edit properties (Shift+Click or drag marquee to multi-select)',
    'property.sizePreset': 'Size Preset',
    'property.width': 'W',
    'property.height': 'H',
    'property.opacity': 'Opacity',
    'property.rotation': 'Rotate',
    'property.originTopLeft': 'Top-Left',
    'property.originBottomRight': 'Bottom-Right',
    'watermark.title': 'Watermark',
    'watermark.enable': 'Enable',
    'watermark.modeText': 'Text',
    'watermark.modeImage': 'Image / Logo',
    'watermark.layoutTile': 'Full Tile',
    'watermark.layoutCenter': 'Centered',
    'export.title': 'Export Options',
    'export.confirm': 'Export PDF',
    'verify.title': 'Signature & Ledger Verification',
    'verify.trustStore': 'Trusted ({count})',
    'verify.exportReport': 'Export Report',
    'audit.title': 'Signing Ledger',
    'audit.exportCsv': 'Export CSV',
    'audit.clear': 'Clear',
    'common.cancel': 'Cancel',
    'common.confirm': 'OK',
    'common.save': 'Save',
    'common.close': 'Close',
  },
}

/** 返回指定语言的所有翻译键（供测试校验中英文键集合完全一致） */
export function getMessageKeys(locale: AppLocale): string[] {
  return Object.keys(MESSAGES[locale] || {}).sort()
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
  const template = MESSAGES[locale]?.[key] ?? MESSAGES[DEFAULT_LOCALE]?.[key] ?? key
  if (!params) return template
  return template.replace(/\{([^{}]+)\}/g, (match, k: string) =>
    Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : match
  )
}

/** 切换语言（zh-CN <-> en-US） */
export function toggleLocale(current: AppLocale): AppLocale {
  return current === 'zh-CN' ? 'en-US' : 'zh-CN'
}
