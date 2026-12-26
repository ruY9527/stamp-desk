/**
 * 【FEAT-29】主进程无头渲染 Worker 管理器
 *
 * 按需拉起一个隐藏的 BrowserWindow（show: false），执行需要 DOM / Canvas / pdfjs-dist 的后台任务：
 * - 动态日期章 / 编号章 / 文字章 / 防伪二维码章实时重绘
 * - 关键字定位（pdfjs-dist 文本搜索）
 * - 防篡改扁平化栅格化
 *
 * 特性：
 * - 懒加载：仅在热文件夹确实需要上述能力时创建，纯静态规则零额外内存；
 * - 串行队列 + 30 秒超时保护 + 空闲 60 秒自动销毁释放内存；
 * - 应用退出时由 before-quit 统一销毁。
 */
import { BrowserWindow, ipcMain } from 'electron'
import path from 'path'
import type {
  DynamicStampSpec,
  DynamicRenderContext,
  KeywordAnchorRule,
  StampConfig,
  FlattenPage,
} from '../types'

const IDLE_DESTROY_MS = 60_000
const JOB_TIMEOUT_MS = 30_000

let workerWin: BrowserWindow | null = null
let readyPromise: Promise<BrowserWindow> | null = null
let idleTimer: NodeJS.Timeout | null = null
let ipcBound = false
let jobSeq = 0
/** 串行任务队列，避免并发栅格化多个 PDF 触发 OOM 与超时 */
let jobQueue: Promise<unknown> = Promise.resolve()

interface PendingJob {
  resolve: (data: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

const pending = new Map<string, PendingJob>()

function bindIpcOnce(): void {
  if (ipcBound) return
  ipcBound = true
  ipcMain.on(
    'headless-worker:result',
    (_event, payload: { id: string; ok: boolean; data?: unknown; error?: string }) => {
      const entry = pending.get(payload.id)
      if (!entry) return
      clearTimeout(entry.timer)
      pending.delete(payload.id)
      if (payload.ok) entry.resolve(payload.data)
      else entry.reject(new Error(payload.error || '无头渲染任务失败'))
      scheduleIdleDestroy()
    }
  )
}

function scheduleIdleDestroy(): void {
  if (idleTimer) clearTimeout(idleTimer)
  if (pending.size > 0) return
  idleTimer = setTimeout(() => {
    destroyHeadlessWorker()
  }, IDLE_DESTROY_MS)
}

async function ensureWorkerWindow(): Promise<BrowserWindow> {
  bindIpcOnce()
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (workerWin && !workerWin.isDestroyed() && readyPromise) {
    return readyPromise
  }

  readyPromise = new Promise<BrowserWindow>((resolve, reject) => {
    let settled = false
    const settleResolve = (w: BrowserWindow) => {
      if (settled) return
      settled = true
      clearTimeout(readyTimeout)
      ipcMain.removeListener('headless-worker:ready', onReady)
      resolve(w)
    }
    const settleReject = (err: Error) => {
      if (settled) return
      settled = true
      clearTimeout(readyTimeout)
      ipcMain.removeListener('headless-worker:ready', onReady)
      reject(err)
    }

    const win = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: {
        preload: path.join(__dirname, '../preload/workerPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    })
    workerWin = win

    const readyTimeout = setTimeout(() => {
      settleReject(new Error('无头渲染器初始化超时'))
      destroyHeadlessWorker()
    }, 15_000)

    const onReady = (event: Electron.IpcMainEvent) => {
      if (event.sender !== win.webContents) return
      settleResolve(win)
    }
    ipcMain.on('headless-worker:ready', onReady)

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      settleReject(new Error(`无头渲染器加载失败 (${errorCode}): ${errorDescription}`))
      destroyHeadlessWorker()
    })

    win.webContents.on('render-process-gone', (_event, details) => {
      settleReject(new Error(`无头渲染器进程异常退出 (${details.reason})`))
      destroyHeadlessWorker()
    })

    win.on('closed', () => {
      settleReject(new Error('无头渲染器在就绪前已关闭'))
      if (workerWin === win) {
        workerWin = null
        readyPromise = null
      }
      for (const [id, p] of pending.entries()) {
        clearTimeout(p.timer)
        p.reject(new Error('无头渲染器已关闭'))
        pending.delete(id)
      }
    })

    if (process.env.VITE_DEV_SERVER_URL) {
      const devUrl = process.env.VITE_DEV_SERVER_URL.replace(/\/$/, '') + '/worker.html'
      void win.loadURL(devUrl)
    } else {
      void win.loadFile(path.join(__dirname, '../../dist/worker.html'))
    }
  })

  return readyPromise
}

async function runJobDirect<T>(payload: Record<string, unknown>): Promise<T> {
  const win = await ensureWorkerWindow()
  if (win.isDestroyed() || win.webContents.isDestroyed()) {
    throw new Error('无头渲染器窗口已销毁')
  }
  const id = `job_${++jobSeq}_${Date.now()}`
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('无头渲染任务超时（>30s）'))
      scheduleIdleDestroy()
    }, JOB_TIMEOUT_MS)

    pending.set(id, {
      resolve: (data) => resolve(data as T),
      reject,
      timer,
    })
    try {
      win.webContents.send('headless-worker:job', { ...payload, id })
    } catch (err) {
      clearTimeout(timer)
      pending.delete(id)
      reject(err instanceof Error ? err : new Error(String(err)))
      scheduleIdleDestroy()
    }
  })
}

function runJob<T>(payload: Record<string, unknown>): Promise<T> {
  const next = jobQueue.catch(() => {}).then(() => runJobDirect<T>(payload))
  jobQueue = next
  return next
}

/** 无头重绘动态章（日期/编号/文字/二维码/逐页页码章） */
export async function renderDynamicStampsHeadless(
  items: Array<{ id: string; spec: DynamicStampSpec; pageIndex?: number }>,
  ctx: DynamicRenderContext
): Promise<Record<string, { base64: string; width: number; height: number }>> {
  if (items.length === 0) return {}
  return runJob({ type: 'renderDynamicStamps', items, ctx })
}

/** 无头关键字定位搜索 */
export async function searchKeywordsHeadless(
  pdfBytes: Uint8Array,
  rules: KeywordAnchorRule[],
  stamps: Array<Pick<StampConfig, 'id' | 'defaultWidth' | 'defaultHeight'>>
): Promise<
  Array<{
    stampConfigId: string
    position: {
      x: number
      y: number
      width: number
      height: number
      rotation: number
      pageIndex: number
      opacity?: number
    }
  }>
> {
  if (rules.length === 0) return []
  return runJob({
    type: 'searchKeywords',
    pdfBase64: Buffer.from(pdfBytes).toString('base64'),
    rules,
    stamps,
  })
}

/** 无头 PDF 栅格化（供热文件夹扁平化使用） */
export async function rasterizePdfHeadless(
  pdfBytes: Uint8Array,
  dpi: 150 | 200 | 300 = 200,
  jpegQuality?: number
): Promise<FlattenPage[]> {
  return runJob({
    type: 'rasterizePdf',
    pdfBase64: Buffer.from(pdfBytes).toString('base64'),
    dpi,
    jpegQuality,
  })
}

/** 立即销毁隐藏无头窗口（退出应用或空闲清理时调用） */
export function destroyHeadlessWorker(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (workerWin && !workerWin.isDestroyed()) {
    workerWin.destroy()
  }
  workerWin = null
  readyPromise = null
}
