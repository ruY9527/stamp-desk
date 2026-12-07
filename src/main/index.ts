/**
 * Electron 主进程入口
 * 【BUG-14 模块化拆分】仅负责应用生命周期，具体职责委托给：
 * - window.ts：窗口创建与管理
 * - ipc/registerHandlers.ts：IPC 通道注册
 * - services/pdfService.ts：PDF 处理引擎
 * - services/storageService.ts：印章库与模板持久化
 */

import { app, BrowserWindow } from 'electron'
import { createWindow, setupDockIcon } from './window'
import { registerIpcHandlers } from './ipc/registerHandlers'
import { logService } from './services/logService'
import { restoreWatch } from './services/watchService'

/** 应用就绪后创建窗口 */
app.whenReady().then(() => {
  // 【FEAT-16】日志服务尽早初始化：清理旧日志 + 捕获进程级异常
  logService.init()
  setupDockIcon()
  registerIpcHandlers()
  createWindow()
  // 【FEAT-10】恢复上次持久化的热文件夹监控（目录失效时内部自动清理）
  void restoreWatch()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

/** 所有窗口关闭时退出应用（macOS 除外） */
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
