/**
 * 无头命令行模式执行入口（FEAT-39 / FEAT-47）
 *
 * 复用现有存储、无头渲染器（动态章/关键字/扁平化）、PDF 引擎、P12 数字签名与签章台账服务，
 * 不显示主窗口、不启动托盘、不抢占单实例锁。
 *
 * 安全约束：
 * - 证书密码仅通过 `--password-env <VAR>` 从环境变量读取，严禁明文传参或落盘日志。
 */
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import type { BatchRoutingRule, StampConfig, StampTemplate } from '../types'
import { CLI_HELP_TEXT, type CliParsedArgs } from '../core/cliArgs'
import { resolvePageRule } from '../core/pageRules'
import { matchTemplateByFileName } from '../core/batchRouter'
import * as storageService from './services/storageService'
import * as pdfService from './services/pdfService'
import type { StampDrawItem, CrossPageDrawItem } from './services/pdfService'
import * as signatureService from './services/signatureService'
import { appendAuditRecordFromFile, hashFile } from './services/auditService'
import {
  renderDynamicStampsHeadless,
  searchKeywordsHeadless,
  rasterizePdfHeadless,
  destroyHeadlessWorker,
} from './headlessWorker'

function writeOutput(json: boolean, payload: Record<string, unknown>, text: string, isError = false): void {
  const stream = isError ? process.stderr : process.stdout
  if (json) {
    stream.write(`${JSON.stringify(payload)}\n`)
  } else {
    stream.write(`${text}\n`)
  }
}

function resolveTemplateItems(
  template: StampTemplate,
  stampConfigs: StampConfig[],
  pageCount: number,
  dynamicOverride?: Record<string, { base64: string; width: number; height: number }>
): { stamps: StampDrawItem[]; crossPageStamps: CrossPageDrawItem[]; stampNames: string[] } {
  const byId = new Map(stampConfigs.map((c) => [c.id, c]))
  const stamps: StampDrawItem[] = []
  const crossPageStamps: CrossPageDrawItem[] = []
  const nameSet = new Set<string>()

  for (const s of template.stamps || []) {
    const cfg = byId.get(s.stampConfigId)
    if (!cfg) continue
    const img = dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64
    nameSet.add(cfg.name)
    if (s.pageRule && pageCount > 0) {
      for (const pageIndex of resolvePageRule(s.pageRule, pageCount)) {
        stamps.push({ imageBase64: img, position: { ...s.position, pageIndex } })
      }
    } else {
      stamps.push({ imageBase64: img, position: s.position })
    }
  }

  for (const c of template.crossPageStamps || []) {
    const cfg = byId.get(c.stampConfigId)
    if (!cfg) continue
    const img = dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64
    nameSet.add(cfg.name)
    crossPageStamps.push({
      imageBase64: img,
      side: c.side,
      heightPercent: c.heightPercent,
      topPercent: c.topPercent,
      opacity: c.opacity,
      pageRangeMode: c.pageRangeMode,
      startPage: c.startPage,
      endPage: c.endPage,
      blendMode: c.blendMode,
    })
  }

  return { stamps, crossPageStamps, stampNames: Array.from(nameSet) }
}

interface ProcessOneParams {
  inputPath: string
  outputPath: string
  template: StampTemplate
  stampConfigs: StampConfig[]
  indexOffset: number
  flatten: boolean
  dpi: 150 | 200 | 300
  certPath?: string
  certPassword?: string
}

async function processSingleFile(params: ProcessOneParams): Promise<{
  input: string
  output: string
  template: string
  pageCount: number
  flattened: boolean
  signed: boolean
}> {
  const { inputPath, outputPath, template, stampConfigs, indexOffset, flatten, dpi, certPath, certPassword } = params
  const meta = await pdfService.getPdfMeta(inputPath)
  const fileName = path.basename(inputPath)
  // 写入输出前预先计算源文件哈希，防止 inputPath === outputPath 原地覆写导致台账源哈希失真
  const sourceSha = await hashFile(inputPath)
  const usedIds = new Set<string>([
    ...(template.stamps || []).map((s) => s.stampConfigId),
    ...(template.crossPageStamps || []).map((c) => c.stampConfigId),
    ...(template.keywordRules || []).map((k) => k.stampConfigId),
  ])

  const dynamicConfigs = stampConfigs.filter((c) => usedIds.has(c.id) && !!c.dynamicSpec)
  let dynamicOverride: Record<string, { base64: string; width: number; height: number }> | undefined
  if (dynamicConfigs.length > 0) {
    dynamicOverride = await renderDynamicStampsHeadless(
      dynamicConfigs.map((c) => ({ id: c.id, spec: c.dynamicSpec! })),
      {
        fileName,
        pageCount: meta.pageCount,
        sha256: sourceSha,
        indexOffset,
        date: new Date(),
      }
    )
  }

  const { stamps, crossPageStamps, stampNames } = resolveTemplateItems(
    template,
    stampConfigs,
    meta.pageCount,
    dynamicOverride
  )
  const stampNameSet = new Set(stampNames)

  if (template.keywordRules && template.keywordRules.length > 0) {
    const rawBytes = await fs.promises.readFile(inputPath)
    const byId = new Map(stampConfigs.map((c) => [c.id, c]))
    const kwHits = await searchKeywordsHeadless(
      new Uint8Array(rawBytes),
      template.keywordRules,
      stampConfigs.map((c) => ({
        id: c.id,
        defaultWidth: dynamicOverride?.[c.id]?.width || c.defaultWidth,
        defaultHeight: dynamicOverride?.[c.id]?.height || c.defaultHeight,
      }))
    )
    for (const hit of kwHits) {
      const cfg = byId.get(hit.stampConfigId)
      if (!cfg) continue
      stampNameSet.add(cfg.name)
      stamps.push({
        imageBase64: dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64,
        position: hit.position,
      })
    }
  }

  let pdfBytes = await pdfService.stampPdfFile(inputPath, stamps, crossPageStamps, template.watermark)

  if (flatten) {
    const pages = await rasterizePdfHeadless(pdfBytes, dpi)
    pdfBytes = await pdfService.createFlattenedPdf(pages)
  }

  let signed = false
  if (certPath) {
    pdfBytes = await signatureService.signPdf({
      pdfBytes,
      certPath,
      password: certPassword || '',
    })
    signed = true
  }

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
  await fs.promises.writeFile(outputPath, Buffer.from(pdfBytes))

  await appendAuditRecordFromFile({
    source: 'cli',
    sourceFilePath: inputPath,
    sourceSha256: sourceSha,
    outputPath,
    pageCount: meta.pageCount,
    stampNames: Array.from(stampNameSet),
    templateName: template.name,
    flattened: flatten,
    signed,
    watermarked: Boolean(template.watermark?.enabled),
    status: 'success',
  })

  return {
    input: inputPath,
    output: outputPath,
    template: template.name,
    pageCount: meta.pageCount,
    flattened: flatten,
    signed,
  }
}

export async function runCli(parsed: CliParsedArgs): Promise<number> {
  if (parsed.mode === 'help') {
    process.stdout.write(CLI_HELP_TEXT)
    return 0
  }

  if (parsed.mode === 'version') {
    const version = app.getVersion()
    writeOutput(parsed.json, { version }, `StampDesk v${version}`)
    return 0
  }

  if (parsed.mode === 'error') {
    writeOutput(
      parsed.json,
      { ok: false, error: parsed.error },
      `Error: ${parsed.error}\nRun with --help for usage.`,
      true
    )
    return 2
  }

  const templateRef = parsed.template!
  const certPath = parsed.cert ? path.resolve(parsed.cert) : undefined
  if (parsed.passwordEnv && process.env[parsed.passwordEnv] === undefined) {
    const msg = `Environment variable not set for --password-env: ${parsed.passwordEnv}`
    writeOutput(parsed.json, { ok: false, error: msg }, `Error: ${msg}`, true)
    return 1
  }
  const certPassword = parsed.passwordEnv ? process.env[parsed.passwordEnv] ?? '' : ''
  const serialBase = parsed.serialStart ?? 0

  if (certPath && !fs.existsSync(certPath)) {
    writeOutput(
      parsed.json,
      { ok: false, error: `Certificate file not found: ${certPath}` },
      `Error: Certificate file not found: ${certPath}`,
      true
    )
    return 1
  }

  try {
    const [templates, stampConfigs] = await Promise.all([
      storageService.listTemplates(),
      storageService.loadStamps(),
    ])

    const defaultTemplate = templates.find((t) => t.id === templateRef || t.name === templateRef)
    if (!defaultTemplate) {
      throw new Error(`Template not found: ${templateRef}`)
    }

    let routingRules: BatchRoutingRule[] = []
    if (parsed.rules) {
      const rulesPath = path.resolve(parsed.rules)
      const rawRules = await fs.promises.readFile(rulesPath, 'utf-8')
      const parsedRules = JSON.parse(rawRules)
      if (Array.isArray(parsedRules)) routingRules = parsedRules as BatchRoutingRule[]
    }

    if (parsed.mode === 'run') {
      const inputPath = path.resolve(parsed.input!)
      const outputPath = path.resolve(parsed.output!)
      if (!fs.existsSync(inputPath)) {
        throw new Error(`Input file not found: ${inputPath}`)
      }
      const res = await processSingleFile({
        inputPath,
        outputPath,
        template: defaultTemplate,
        stampConfigs,
        indexOffset: serialBase,
        flatten: parsed.flatten,
        dpi: parsed.dpi,
        certPath,
        certPassword,
      })
      writeOutput(
        parsed.json,
        { ok: true, ...res },
        `OK: ${res.input} -> ${res.output} (${res.pageCount} pages, template="${res.template}")`
      )
      return 0
    }

    // batch 模式（--input-dir / --output-dir）
    const inputDir = path.resolve(parsed.inputDir!)
    const outputDir = path.resolve(parsed.outputDir!)
    if (!fs.existsSync(inputDir)) {
      throw new Error(`Input directory not found: ${inputDir}`)
    }
    const entries = await fs.promises.readdir(inputDir, { withFileTypes: true })
    const pdfFiles = entries
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
      .map((e) => e.name)
      .sort()

    const results: Array<Record<string, unknown>> = []
    let succeeded = 0
    let failed = 0

    const validTemplateIds = new Set(templates.map((t) => t.id))
    for (let i = 0; i < pdfFiles.length; i++) {
      const fileName = pdfFiles[i]
      const inFile = path.join(inputDir, fileName)
      const outFile = path.join(outputDir, fileName)
      const matchedTplId =
        routingRules.length > 0
          ? matchTemplateByFileName(fileName, routingRules, defaultTemplate.id, validTemplateIds).templateId
          : defaultTemplate.id
      const tpl = templates.find((t) => t.id === matchedTplId) || defaultTemplate
      try {
        const res = await processSingleFile({
          inputPath: inFile,
          outputPath: outFile,
          template: tpl,
          stampConfigs,
          indexOffset: serialBase + i,
          flatten: parsed.flatten,
          dpi: parsed.dpi,
          certPath,
          certPassword,
        })
        succeeded++
        results.push({ ok: true, ...res })
      } catch (err) {
        failed++
        results.push({
          ok: false,
          input: inFile,
          output: outFile,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    writeOutput(
      parsed.json,
      { ok: failed === 0, total: pdfFiles.length, succeeded, failed, results },
      `Batch complete: ${succeeded}/${pdfFiles.length} succeeded, ${failed} failed`
    )
    return failed === 0 ? 0 : 1
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    writeOutput(parsed.json, { ok: false, error: message }, `Error: ${message}`, true)
    return 1
  } finally {
    destroyHeadlessWorker()
  }
}
