/**
 * 【FEAT-16】主进程文件日志服务
 *
 * 职责：
 * - 按日写入 <userData>/logs/app-YYYY-MM-DD.log（追加，UTF-8）
 * - 启动时清理 14 天前的旧日志文件
 * - 捕获主进程 uncaughtException / unhandledRejection 并落盘
 * - 暴露日志目录路径供 UI 用 shell.openPath 打开
 *
 * 本模块只依赖 electron 与 Node 内置 fs/path，无原生编译依赖。
 */

import { app, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'

/** 日志保留天数 */
const RETAIN_DAYS = 14
/** 日志文件名前缀 */
const LOG_PREFIX = 'app-'
const LOG_SUFFIX = '.log'

/** 当天日志文件路径（惰性计算，便于测试时 mock app.getPath） */
function todayLogPath(): string {
  const dir = path.join(app.getPath('userData'), 'logs')
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return path.join(dir, `${LOG_PREFIX}${y}-${m}-${day}${LOG_SUFFIX}`)
}

/** 确保日志目录存在 */
function ensureDir(): void {
  const dir = path.dirname(todayLogPath())
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

/** 写入一行日志（同步追加，保证崩溃前落盘） */
function writeLine(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  try {
    ensureDir()
    const ts = new Date().toISOString()
    const line = `[${ts}] [${level}] ${message}\n`
    fs.appendFileSync(todayLogPath(), line, 'utf-8')
  } catch {
    // 日志写入失败不应影响主流程； stderr 兜底
    process.stderr.write(`[logService] 写入失败: ${message}\n`)
  }
}

export const logService = {
  info(message: string): void {
    writeLine('INFO', message)
  },
  warn(message: string): void {
    writeLine('WARN', message)
  },
  error(message: string): void {
    writeLine('ERROR', message)
  },

  /** 获取日志目录绝对路径 */
  getLogDir(): string {
    return path.dirname(todayLogPath())
  },

  /** 在系统文件管理器中打开日志目录 */
  async openLogDir(): Promise<string> {
    const dir = this.getLogDir()
    ensureDir()
    return shell.openPath(dir)
  },

  /**
   * 初始化：清理旧日志 + 注册进程级异常捕获。
   * 应在 app.whenReady() 后尽早调用，只调用一次。
   */
  init(): void {
    try {
      ensureDir()
      this.cleanup()
    } catch (err) {
      process.stderr.write(`[logService] 初始化失败: ${String(err)}\n`)
    }

    process.on('uncaughtException', (err) => {
      writeLine('ERROR', `uncaughtException: ${err?.stack || err?.message || String(err)}`)
    })
    process.on('unhandledRejection', (reason) => {
      writeLine('ERROR', `unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`)
    })
    this.info('应用启动，日志服务就绪')
  },

  /**
   * 清理 RETAIN_DAYS 天前的 app-YYYY-MM-DD.log 文件。
   * 仅删除匹配命名规范的文件，避免误删用户放在 logs 目录的其它内容。
   */
  cleanup(): void {
    const dir = this.getLogDir()
    if (!fs.existsSync(dir)) return
    const cutoff = Date.now() - RETAIN_DAYS * 24 * 60 * 60 * 1000
    const pattern = /^app-\d{4}-\d{2}-\d{2}\.log$/
    for (const name of fs.readdirSync(dir)) {
      if (!pattern.test(name)) continue
      const full = path.join(dir, name)
      try {
        if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full)
      } catch {
        // 单个文件清理失败不影响整体
      }
    }
  },
}
