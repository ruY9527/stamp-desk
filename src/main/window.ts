/**
 * 主窗口管理模块
 * 【BUG-14 主进程模块化拆分】负责 BrowserWindow 的创建与生命周期配置
 */

import { app, BrowserWindow, nativeImage } from 'electron'
import path from 'path'

/** 预加载脚本路径 */
const PRELOAD_PATH = path.join(__dirname, '../preload/index.js')

/** 渲染进程入口 URL（开发模式）或文件路径（生产模式） */
const RENDERER_URL =
  process.env.VITE_DEV_SERVER_URL || `file://${path.join(__dirname, '../../dist/index.html')}`

/** 主窗口实例 */
let mainWindow: BrowserWindow | null = null
/** 窗口创建钩子：用于每次建窗（含托盘/macOS activate 重建）统一绑定关闭拦截与外部文件分发 */
let onWindowCreatedHook: ((win: BrowserWindow) => void) | null = null

export function setOnWindowCreated(hook: ((win: BrowserWindow) => void) | null): void {
  onWindowCreatedHook = hook
}

/** 获取当前主窗口 */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/**
 * 创建主窗口
 * 【BUG-13】图标路径指向 resources 目录（已加入 package.json build.files）
 * 【FEAT-22】返回窗口实例，由 index.ts 绑定「关闭最小化到托盘」逻辑
 */
export function createWindow(options?: { show?: boolean }): BrowserWindow {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    show: options?.show !== false,
    title: 'StampDesk - PDF自动盖章工具',
    icon: path.join(
      __dirname,
      '../../resources',
      process.platform === 'win32' ? 'icon.ico' : 'icon.png'
    ),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(RENDERER_URL)
    mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  onWindowCreatedHook?.(mainWindow)

  return mainWindow
}

/**
 * 【FEAT-22】显示并聚焦主窗口（托盘菜单 / 二次启动时使用）
 */
export function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/**
 * 配置 macOS Dock 图标
 * 由 index.ts 在 app.whenReady() 中调用
 */
export function setupDockIcon(): void {
  if (process.platform !== 'darwin') return
  const icon = nativeImage.createFromPath(path.join(__dirname, '../../resources/icon.png'))
  app.dock.setIcon(icon)
}
