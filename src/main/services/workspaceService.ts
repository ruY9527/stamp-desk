/**
 * 【FEAT-33】工作区体验服务：最近打开记录、未导出草稿自动恢复、GitHub Releases 检查更新
 * 全部持久化于 userData 目录，零原生依赖。
 */
import { app, net } from 'electron'
import fs from 'fs/promises'
import fsSync from 'fs'
import path from 'path'
import { isNewerVersion } from '../../core/semver'
import type { RecentFileItem, WorkspaceDraft, UpdateCheckResult } from '../../types'

const MAX_RECENT = 10
const GITHUB_RELEASES_API = 'https://api.github.com/repos/luohong/stamp-desk/releases/latest'

function getRecentPath(): string {
  return path.join(app.getPath('userData'), 'recent-files.json')
}

function getDraftPath(): string {
  return path.join(app.getPath('userData'), 'workspace-draft.json')
}

/** 读取最近打开记录（自动过滤磁盘上已不存在的文件） */
export async function listRecentFiles(): Promise<RecentFileItem[]> {
  try {
    const raw = await fs.readFile(getRecentPath(), 'utf-8')
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is RecentFileItem => !!item && typeof item.filePath === 'string')
      .filter((item) => {
        try {
          return fsSync.existsSync(item.filePath)
        } catch {
          return false
        }
      })
      .slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

/** 记录一个最近打开的 PDF 文件（按路径去重并置顶） */
export async function addRecentFile(item: Omit<RecentFileItem, 'openedAt'>): Promise<RecentFileItem[]> {
  if (!item.filePath || item.filePath.startsWith('virtual:')) return listRecentFiles()
  const existing = await listRecentFiles()
  const norm = path.resolve(item.filePath).toLowerCase()
  const filtered = existing.filter((x) => path.resolve(x.filePath).toLowerCase() !== norm)
  const next: RecentFileItem[] = [
    { ...item, openedAt: Date.now() },
    ...filtered,
  ].slice(0, MAX_RECENT)
  try {
    await fs.writeFile(getRecentPath(), JSON.stringify(next, null, 2), 'utf-8')
  } catch {
    // 忽略写入异常
  }
  return next
}

/** 清空最近打开记录 */
export async function clearRecentFiles(): Promise<boolean> {
  try {
    await fs.writeFile(getRecentPath(), '[]', 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 保存未导出的工作区草稿 */
export async function saveWorkspaceDraft(draft: WorkspaceDraft): Promise<boolean> {
  if (!draft.pdfFilePath || draft.pdfFilePath.startsWith('virtual:')) return false
  try {
    await fs.writeFile(getDraftPath(), JSON.stringify(draft, null, 2), 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 读取未导出草稿（若原 PDF 已不存在则自动返回 null） */
export async function loadWorkspaceDraft(): Promise<WorkspaceDraft | null> {
  try {
    const raw = await fs.readFile(getDraftPath(), 'utf-8')
    const parsed = JSON.parse(raw) as WorkspaceDraft
    if (!parsed || typeof parsed.pdfFilePath !== 'string') return null
    if (!fsSync.existsSync(parsed.pdfFilePath)) return null
    return parsed
  } catch {
    return null
  }
}

/** 清除草稿（导出成功或用户忽略后调用） */
export async function clearWorkspaceDraft(): Promise<boolean> {
  try {
    await fs.unlink(getDraftPath())
    return true
  } catch {
    return true
  }
}

/** 检查 GitHub Releases 最新版本（断网或限流时返回友好错误不抛异常） */
export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion()
  try {
    const resp = await net.fetch(GITHUB_RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `StampDesk/${currentVersion}`,
      },
    })
    if (!resp.ok) {
      return {
        currentVersion,
        hasUpdate: false,
        error: `检查更新失败（HTTP ${resp.status}）`,
      }
    }
    const data = (await resp.json()) as {
      tag_name?: string
      html_url?: string
      body?: string
      published_at?: string
    }
    const latestVersion = (data.tag_name || '').replace(/^v/i, '')
    if (!latestVersion) {
      return { currentVersion, hasUpdate: false, error: '未解析到有效版本号' }
    }
    return {
      currentVersion,
      latestVersion,
      hasUpdate: isNewerVersion(latestVersion, currentVersion),
      releaseUrl: data.html_url,
      releaseNotes: data.body || '',
      publishedAt: data.published_at,
    }
  } catch (err) {
    return {
      currentVersion,
      hasUpdate: false,
      error: `无法连接更新服务器（${err instanceof Error ? err.message : '网络异常'}）`,
    }
  }
}
