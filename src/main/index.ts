/**
 * Electron 主进程入口
 * 【BUG-14 模块化拆分】仅负责应用生命周期，具体职责委托给：
 * - window.ts：窗口创建与管理
 * - ipc/registerHandlers.ts：IPC 通道注册
 * - services/pdfService.ts：PDF 处理引擎
 * - services/storageService.ts：印章库与模板持久化
 * - prefs.ts：应用偏好内存缓存（FEAT-22）
 * - tray.ts：系统托盘常驻（FEAT-22）
 */

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { createWindow, getMainWindow, setOnWindowCreated, setupDockIcon, showMainWindow } from './window'
import { registerIpcHandlers } from './ipc/registerHandlers'
import { logService } from './services/logService'
import { restoreWatch, stopAllRuntimes } from './services/watchService'
import { getCachedPrefs, loadPrefs } from './prefs'
import { createTray, destroyTray } from './tray'
import { destroyHeadlessWorker } from './headlessWorker'
import { hasCliFlag, parseCliArgs } from '../core/cliArgs'
import { runCli } from './cli'
import { IpcChannels } from '../types'

/**
 * 【FEAT-22】是否处于「彻底退出」流程。
 * 为 true 时关闭窗口不再拦截，before-quit 里统一清理热文件夹句柄。
 */
let quitting = false

/** 判断当前是否在彻底退出过程中 */
export function isQuitting(): boolean {
  return quitting
}

/** 【FEAT-33】从命令行参数中提取传入的 PDF 文件路径（支持相对路径 + workingDirectory） */
function extractPdfArg(argv: string[], workingDirectory?: string): string | null {
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue
    if (arg.toLowerCase().endsWith('.pdf')) {
      try {
        const resolved = workingDirectory && !path.isAbsolute(arg) ? path.resolve(workingDirectory, arg) : arg
        if (fs.existsSync(resolved)) return resolved
      } catch {
        // 忽略无效路径
      }
    }
  }
  return null
}

let pendingExternalPdf: string | null = extractPdfArg(process.argv)

function attachWindowLifecycle(win: Electron.BrowserWindow): void {
  // 【FEAT-22】每次建窗统一绑定托盘常驻关闭拦截，避免重建窗口后失效
  win.on('close', (event) => {
    if (quitting) return
    const prefs = getCachedPrefs()
    if (!prefs.minimizeToTray) return
    event.preventDefault()
    createTray()
    win.hide()
  })

  if (pendingExternalPdf) {
    const fileToOpen = pendingExternalPdf
    pendingExternalPdf = null
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents.send(IpcChannels.OPEN_EXTERNAL_PDF, fileToOpen)
      }
    })
  }
}

function dispatchExternalPdf(filePath: string): void {
  let win = getMainWindow()
  if (!win || win.isDestroyed()) {
    pendingExternalPdf = filePath
    if (app.isReady()) {
      showMainWindow()
    }
    return
  }
  showMainWindow()
  win = getMainWindow()
  if (!win || win.isDestroyed()) return
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IpcChannels.OPEN_EXTERNAL_PDF, filePath)
      }
    })
  } else {
    win.webContents.send(IpcChannels.OPEN_EXTERNAL_PDF, filePath)
  }
}

// 【FEAT-39】CLI 无头模式：跳过单实例锁与主窗口创建
const isCliInvocation = hasCliFlag(process.argv)

// 【FEAT-33】单实例锁：系统右键/双击打开 PDF 时复用已有窗口
const gotLock = isCliInvocation ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else if (!isCliInvocation) {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    showMainWindow()
    const pdfArg = extractPdfArg(argv, workingDirectory)
    if (pdfArg) dispatchExternalPdf(pdfArg)
  })
}

// macOS 文件关联 open-file 事件
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (filePath.toLowerCase().endsWith('.pdf')) {
    dispatchExternalPdf(filePath)
  }
})

/** 应用就绪后创建窗口 */
app.whenReady().then(async () => {
  if (!gotLock) return
  if (isCliInvocation) {
    const code = await runCli(parseCliArgs(process.argv))
    app.exit(code)
    return
  }
  // 【FEAT-16】日志服务尽早初始化：清理旧日志 + 捕获进程级异常
  logService.init()
  setupDockIcon()
  // 【FEAT-22】偏好先入内存，close 事件里才能同步判断
  await loadPrefs()
  registerIpcHandlers()
  setOnWindowCreated(attachWindowLifecycle)
  const startHidden = process.argv.includes('--hidden') && getCachedPrefs().minimizeToTray
  createWindow({ show: !startHidden })
  if (startHidden) createTray()

  // 【FEAT-10/22】恢复上次启用的热文件夹规则（目录失效时只记录日志，不阻塞启动）
  await restoreWatch()
  // 迁移后可能刚写入「开启托盘」，这里同步刷新缓存
  await loadPrefs()
  if (getCachedPrefs().minimizeToTray) createTray()

  app.on('activate', () => {
    // 无论窗口已销毁还是隐藏到托盘（或存在无头 worker 窗口），点击 Dock 均可靠唤出主窗口
    showMainWindow()
  })
})

/** 所有窗口关闭时退出应用（macOS 除外）；CLI 模式与托盘常驻模式不触发自动退出 */
app.on('window-all-closed', () => {
  if (isCliInvocation) return
  if (process.platform !== 'darwin') {
    if (getCachedPrefs().minimizeToTray) return
    app.quit()
  }
})

/**
 * 【FEAT-22】彻底退出：关闭全部 fs.watch 句柄并销毁托盘图标，防止进程残留。
 */
app.on('before-quit', () => {
  quitting = true
  try {
    stopAllRuntimes()
  } catch (err) {
    logService.warn(`退出时关闭监控句柄失败：${String(err)}`)
  }
  destroyHeadlessWorker()
  destroyTray()
})
