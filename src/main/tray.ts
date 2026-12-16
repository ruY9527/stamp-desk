/**
 * 系统托盘常驻（FEAT-22）
 *
 * - 使用 resources/icon.ico（Windows）与 resources/icon.png（macOS，适配 Template 尺寸）；
 * - 菜单：显示主窗口 / 运行中监控规则数（只读）/ 暂停或恢复全部监控 / 彻底退出；
 * - 关闭主窗口时若开启「最小化到托盘」，窗口隐藏但后台监控继续；
 * - 「彻底退出」会置位退出标记并优雅关闭所有 fs.watch 句柄（见 index.ts before-quit）。
 *
 * 本模块只依赖 electron 与 window/watchService，不引入原生编译依赖。
 */

import { app, Menu, Tray, nativeImage } from 'electron'
import path from 'path'
import { getMainWindow, showMainWindow } from './window'
import * as watchService from './services/watchService'

let tray: Tray | null = null

/** 托盘图标路径（打包后 resources 与 dist-electron 同级） */
function iconPath(): string {
  return path.join(
    __dirname,
    '../../resources',
    process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  )
}

/** 重建托盘菜单（状态变化后调用） */
export function refreshTrayMenu(): void {
  if (!tray) return
  const status = watchService.getWatchStatus()
  const paused = watchService.isPaused()
  const rules = status.rules || []

  const menu = Menu.buildFromTemplate([
    {
      label: '显示主窗口',
      click: () => showMainWindow(),
    },
    {
      label: `运行中监控规则：${paused ? 0 : status.runningCount} 条`,
      enabled: false,
    },
    ...(rules.length > 0
      ? [
          {
            label: '当前规则',
            enabled: false,
          },
          ...rules.map((rule) => ({
            label: `  · ${rule.name}${paused ? '（已暂停）' : ''}`,
            enabled: false,
          })),
        ]
      : []),
    { type: 'separator' as const },
    {
      label: paused ? '恢复全部监控' : '暂停全部监控',
      enabled: rules.length > 0,
      click: () => {
        if (paused) void watchService.resumeAll().finally(() => refreshTrayMenu())
        else {
          watchService.pauseAll()
          refreshTrayMenu()
        }
      },
    },
    { type: 'separator' as const },
    {
      label: '彻底退出 StampDesk',
      click: () => {
        // 由 index.ts 的 before-quit 统一清理句柄
        app.quit()
      },
    },
  ])

  tray.setContextMenu(menu)
  tray.setToolTip(
    `StampDesk · ${paused ? '监控已暂停' : `监控中 ${status.runningCount} 条`}`
  )
}

/** 创建托盘图标（已存在则只刷新菜单） */
export function createTray(): void {
  if (tray) {
    refreshTrayMenu()
    return
  }
  let image = nativeImage.createFromPath(iconPath())
  if (image.isEmpty()) image = nativeImage.createEmpty()
  if (process.platform === 'darwin') {
    // macOS 菜单栏图标建议 18px 并标记为 Template
    image = image.resize({ width: 18, height: 18 })
    image.setTemplateImage(true)
  }
  tray = new Tray(image)
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
  refreshTrayMenu()
}

/** 销毁托盘图标 */
export function destroyTray(): void {
  if (!tray) return
  tray.destroy()
  tray = null
}

/** 托盘是否已创建 */
export function hasTray(): boolean {
  return tray !== null
}

/** 主窗口是否可见（供窗口关闭逻辑判断） */
export function isMainWindowVisible(): boolean {
  const win = getMainWindow()
  return !!win && !win.isDestroyed() && win.isVisible()
}
