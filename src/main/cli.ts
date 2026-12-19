/**
 * 无头命令行模式执行入口（FEAT-39）
 *
 * 复用现有存储、无头渲染器（动态章/关键字/扁平化）、PDF 引擎与签章台账服务，
 * 不显示主窗口、不启动托盘、不抢占单实例锁。
 */
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import type { StampConfig, StampTemplate } from '../types'
import { CLI_HELP_TEXT, type CliParsedArgs } from '../core/cliArgs'
import { resolvePageRule } from '../core/pageRules'
import * as storageService from './services/storageService'
import * as pdfService from './services/pdfService'
import type { StampDrawItem, CrossPageDrawItem } from './services/pdfService'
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

  const inputPath = path.resolve(parsed.input!)
  const outputPath = path.resolve(parsed.output!)
  const templateRef = parsed.template!

  if (!fs.existsSync(inputPath)) {
    writeOutput(
      parsed.json,
      { ok: false, error: `Input file not found: ${inputPath}` },
      `Error: Input file not found: ${inputPath}`,
      true
    )
    return 1
  }

  try {
    const [templates, stampConfigs] = await Promise.all([
      storageService.listTemplates(),
      storageService.loadStamps(),
    ])

    const template = templates.find((t) => t.id === templateRef || t.name === templateRef)
    if (!template) {
      throw new Error(`Template not found: ${templateRef}`)
    }

    const meta = await pdfService.getPdfMeta(inputPath)
    const fileName = path.basename(inputPath)
    const usedIds = new Set<string>([
      ...(template.stamps || []).map((s) => s.stampConfigId),
      ...(template.crossPageStamps || []).map((c) => c.stampConfigId),
      ...(template.keywordRules || []).map((k) => k.stampConfigId),
    ])

    const dynamicConfigs = stampConfigs.filter((c) => usedIds.has(c.id) && !!c.dynamicSpec)
    let dynamicOverride: Record<string, { base64: string; width: number; height: number }> | undefined
    if (dynamicConfigs.length > 0) {
      const hasQr = dynamicConfigs.some((c) => c.dynamicSpec?.kind === 'qr')
      const sourceSha = hasQr ? await hashFile(inputPath) : undefined
      dynamicOverride = await renderDynamicStampsHeadless(
        dynamicConfigs.map((c) => ({ id: c.id, spec: c.dynamicSpec! })),
        {
          fileName,
          pageCount: meta.pageCount,
          sha256: sourceSha,
          indexOffset: 0,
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
        stamps.push({
          imageBase64: dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64,
          position: hit.position,
        })
      }
    }

    let pdfBytes = await pdfService.stampPdfFile(
      inputPath,
      stamps,
      crossPageStamps,
      template.watermark
    )

    if (parsed.flatten) {
      const pages = await rasterizePdfHeadless(pdfBytes, parsed.dpi)
      pdfBytes = await pdfService.createFlattenedPdf(pages)
    }

    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, Buffer.from(pdfBytes))

    await appendAuditRecordFromFile({
      source: 'cli',
      sourceFilePath: inputPath,
      outputPath,
      pageCount: meta.pageCount,
      stampNames,
      templateName: template.name,
      flattened: parsed.flatten,
      signed: false,
      watermarked: Boolean(template.watermark?.enabled),
      status: 'success',
    })

    writeOutput(
      parsed.json,
      {
        ok: true,
        input: inputPath,
        output: outputPath,
        template: template.name,
        pageCount: meta.pageCount,
        flattened: parsed.flatten,
      },
      `OK: ${inputPath} -> ${outputPath} (${meta.pageCount} pages, template="${template.name}")`
    )
    return 0
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    writeOutput(parsed.json, { ok: false, error: message }, `Error: ${message}`, true)
    return 1
  } finally {
    destroyHeadlessWorker()
  }
}
