/**
 * 应用偏好内存缓存（FEAT-22 / FEAT-33）
 */
import { app } from 'electron'
import type { AppPrefs } from '../types'
import * as storageService from './services/storageService'

let cache: AppPrefs = { minimizeToTray: false, trayPrompted: false, openAtLogin: false }

export function getCachedPrefs(): AppPrefs {
  return { ...cache }
}

export async function loadPrefs(): Promise<AppPrefs> {
  cache = await storageService.loadAppPrefs()
  return { ...cache }
}

export async function updatePrefs(patch: Partial<AppPrefs>): Promise<AppPrefs> {
  cache = await storageService.saveAppPrefs(patch)
  if (typeof patch.openAtLogin === 'boolean') {
    try {
      app.setLoginItemSettings({
        openAtLogin: patch.openAtLogin,
        args: ['--hidden'],
      })
    } catch {
      // 非打包或权限受限环境忽略
    }
  }
  return { ...cache }
}
