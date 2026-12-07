/**
 * 存储服务模块
 * 【BUG-14 主进程模块化拆分】负责印章库与模板的安全读写持久化
 *
 * 【BUG-13 安全加固】：
 * - templateId 严格白名单校验，仅允许 /^[a-zA-Z0-9_-]+$/
 * - path.resolve 后校验目标文件必须位于 templatesDir 之内，杜绝 ../ 路径穿越
 */

import { app } from 'electron'
import fs from 'fs/promises'
import path from 'path'
import type { StampConfig, StampTemplate } from '../../types'

/** templateId 白名单：仅字母、数字、下划线、连字符 */
const TEMPLATE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/

/** 获取模板存储目录 */
function getTemplatesDir(): string {
  return path.join(app.getPath('userData'), 'templates')
}

/** 获取印章库文件路径 */
function getStampsPath(): string {
  return path.join(app.getPath('userData'), 'stamps.json')
}

/**
 * 【BUG-13】解析并校验模板文件路径，防止路径穿越
 * @param templateId 模板 ID
 * @returns 安全的绝对路径；非法时抛出中文错误
 */
function resolveTemplatePath(templateId: string): string {
  if (typeof templateId !== 'string' || !TEMPLATE_ID_PATTERN.test(templateId)) {
    throw new Error('非法的模板 ID')
  }
  const templatesDir = getTemplatesDir()
  const filePath = path.resolve(templatesDir, `${templateId}.json`)
  // path.resolve 后必须仍位于 templatesDir 内
  if (path.dirname(filePath) !== path.resolve(templatesDir)) {
    throw new Error('非法的模板路径')
  }
  return filePath
}

/** 保存模板到本地文件 */
export async function saveTemplate(template: StampTemplate): Promise<boolean> {
  try {
    const filePath = resolveTemplatePath(template.id)
    await fs.mkdir(getTemplatesDir(), { recursive: true })
    await fs.writeFile(filePath, JSON.stringify(template, null, 2), 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 加载指定模板 */
export async function loadTemplate(templateId: string): Promise<StampTemplate | null> {
  try {
    const filePath = resolveTemplatePath(templateId)
    const content = await fs.readFile(filePath, 'utf-8')
    return JSON.parse(content) as StampTemplate
  } catch {
    return null
  }
}

/** 删除指定模板 */
export async function deleteTemplate(templateId: string): Promise<boolean> {
  try {
    const filePath = resolveTemplatePath(templateId)
    await fs.unlink(filePath)
    return true
  } catch {
    return false
  }
}

/** 获取所有模板列表 */
export async function listTemplates(): Promise<StampTemplate[]> {
  try {
    const templatesDir = getTemplatesDir()
    await fs.mkdir(templatesDir, { recursive: true })
    const files = await fs.readdir(templatesDir)
    const templates: StampTemplate[] = []
    for (const file of files) {
      if (file.endsWith('.json')) {
        try {
          const content = await fs.readFile(path.join(templatesDir, file), 'utf-8')
          templates.push(JSON.parse(content) as StampTemplate)
        } catch {
          // 单个模板解析失败不影响整体列表
        }
      }
    }
    return templates
  } catch {
    return []
  }
}

/** 保存印章库 */
export async function saveStamps(stamps: StampConfig[]): Promise<boolean> {
  try {
    await fs.writeFile(getStampsPath(), JSON.stringify(stamps, null, 2), 'utf-8')
    return true
  } catch {
    return false
  }
}

/** 加载印章库；文件不存在或解析失败返回空数组 */
export async function loadStamps(): Promise<StampConfig[]> {
  try {
    const content = await fs.readFile(getStampsPath(), 'utf-8')
    const parsed = JSON.parse(content)
    return Array.isArray(parsed) ? (parsed as StampConfig[]) : []
  } catch {
    return []
  }
}
