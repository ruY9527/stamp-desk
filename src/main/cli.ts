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
import { resolveConflictPath } from '../core/batchOutput'
import { parseCsvVarTable, resolveRowVarsForFile, type CsvVarTable } from '../core/csvMerge'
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
    nameSet.add(cfg.name)
    const targetPages =
      s.pageRule && pageCount > 0 ? resolvePageRule(s.pageRule, pageCount) : [s.position.pageIndex]
    for (const pageIndex of targetPages) {
      let img: string
      if (cfg.dynamicSpec?.kind === 'pageNumber') {
        const entry = dynamicOverride?.[`${cfg.id}@${pageIndex}`]
        if (entry && !entry.base64) continue // skipFirst 跳过该页
        img = entry?.base64 || cfg.imageBase64
      } else {
        img = dynamicOverride?.[cfg.id]?.base64 || cfg.imageBase64
      }
      stamps.push({ imageBase64: img, position: { ...s.position, pageIndex } })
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
  signReason?: string
  signLocation?: string
  stripMetadata?: boolean
  customVars?: Record<string, string>
}

async function processSingleFile(params: ProcessOneParams): Promise<{
  input: string
  output: string
  template: string
  pageCount: number
  flattened: boolean
  signed: boolean
  outputSha256: string
}> {
  const {
    inputPath,
    outputPath,
    template,
    stampConfigs,
    indexOffset,
    flatten,
    dpi,
    certPath,
    certPassword,
    signReason,
    signLocation,
    stripMetadata,
    customVars,
  } = params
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
    const renderItems: Array<{ id: string; spec: NonNullable<StampConfig['dynamicSpec']>; pageIndex?: number }> = []
    for (const c of dynamicConfigs) {
      if (c.dynamicSpec?.kind === 'pageNumber') {
        for (let p = 0; p < meta.pageCount; p++) {
          renderItems.push({ id: `${c.id}@${p}`, spec: c.dynamicSpec, pageIndex: p })
        }
      } else {
        renderItems.push({ id: c.id, spec: c.dynamicSpec! })
      }
    }
    dynamicOverride = await renderDynamicStampsHeadless(renderItems, {
      fileName,
      pageCount: meta.pageCount,
      sha256: sourceSha,
      indexOffset,
      date: new Date(),
      customVars,
    })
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

  let pdfBytes = await pdfService.stampPdfFile(inputPath, stamps, crossPageStamps, template.watermark, {
    stripMetadata,
  })

  if (flatten) {
    const pages = await rasterizePdfHeadless(pdfBytes, dpi)
    pdfBytes = await pdfService.createFlattenedPdf(pages, { dpi, stripMetadata })
  }

  let signed = false
  if (certPath) {
    pdfBytes = await signatureService.signPdf({
      pdfBytes,
      certPath,
      password: certPassword || '',
      reason: signReason,
      location: signLocation,
    })
    signed = true
  }

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
  await fs.promises.writeFile(outputPath, Buffer.from(pdfBytes))
  const outputSha256 = (await hashFile(outputPath)) || ''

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
    outputSha256,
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

  if (parsed.mode === 'list-templates') {
    const [templates, stampConfigs] = await Promise.all([
      storageService.listTemplates(),
      storageService.loadStamps(),
    ])
    const stampById = new Map(stampConfigs.map((s) => [s.id, s]))
    const rows = templates.map((t) => {
      const used = Array.from(
        new Set([
          ...(t.stamps || []).map((s) => s.stampConfigId),
          ...(t.crossPageStamps || []).map((c) => c.stampConfigId),
          ...(t.keywordRules || []).map((k) => k.stampConfigId),
        ])
      )
      return {
        id: t.id,
        name: t.name,
        isDefault: Boolean(t.isDefault),
        stampCount: (t.stamps || []).length,
        crossPageCount: (t.crossPageStamps || []).length,
        keywordRuleCount: (t.keywordRules || []).length,
        watermarked: Boolean(t.watermark?.enabled),
        stamps: used.map((id) => {
          const cfg = stampById.get(id)
          return { id, name: cfg?.name || id, pinProtected: Boolean(cfg?.pinHash) }
        }),
      }
    })
    const text =
      rows.length === 0
        ? 'No saved templates found.'
        : rows
            .map(
              (r) =>
                `${r.id}\t${r.name}${r.isDefault ? ' [default]' : ''}\t(stamps=${r.stampCount}, cross=${r.crossPageCount}, kw=${r.keywordRuleCount})`
            )
            .join('\n')
    writeOutput(parsed.json, { ok: true, total: rows.length, templates: rows }, text)
    return 0
  }

  // 【FEAT-74】CLI 批量/单文件验签模式（--verify <file-or-dir>）
  if (parsed.mode === 'verify') {
    const targetPath = path.resolve(parsed.verifyTarget!)
    if (!fs.existsSync(targetPath)) {
      const msg = `Verify target not found: ${targetPath}`
      writeOutput(parsed.json, { ok: false, error: msg }, `Error: ${msg}`, true)
      return 1
    }
    const stat = await fs.promises.stat(targetPath)
    let pdfPaths: string[] = []
    if (stat.isDirectory()) {
      const entries = await fs.promises.readdir(targetPath, { withFileTypes: true })
      pdfPaths = entries
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
        .map((e) => path.join(targetPath, e.name))
        .sort()
    } else {
      pdfPaths = [targetPath]
    }
    const results: Array<{
      file: string
      status: string
      signatureCount: number
      validCount: number
      tamperedCount: number
      sha256: string
      signatures: Array<{ signer: string; valid: boolean; reason?: string; signedAt?: string }>
    }> = []
    let verifiedFiles = 0
    let warningFiles = 0
    let tamperedFiles = 0
    let unsignedFiles = 0
    for (const file of pdfPaths) {
      const report = await signatureService.verifyPdfSignatures(file)
      if (report.overallStatus === 'verified') verifiedFiles++
      else if (report.overallStatus === 'warning') warningFiles++
      else if (report.overallStatus === 'tampered') tamperedFiles++
      else if (report.overallStatus === 'unsigned') unsignedFiles++
      results.push({
        file,
        status: report.overallStatus,
        signatureCount: report.signatures.length,
        validCount: report.signatures.filter((s) => s.integrityValid).length,
        tamperedCount: report.signatures.filter((s) => !s.integrityValid).length,
        sha256: report.fileSha256,
        signatures: report.signatures.map((s) => ({
          signer: s.signerCN || 'Unknown',
          valid: s.integrityValid,
          reason: s.reason,
          signedAt: s.signingTime,
        })),
      })
    }
    const summaryText =
      results.length === 0
        ? `No PDF files found in ${targetPath}`
        : [
            ...results.map(
              (r) =>
                `[${r.status.toUpperCase()}] ${path.basename(r.file)} (sigs=${r.signatureCount}, valid=${r.validCount}, tampered=${r.tamperedCount})`
            ),
            `Verify summary: total=${results.length}, verified=${verifiedFiles}, warning=${warningFiles}, tampered=${tamperedFiles}, unsigned=${unsignedFiles}`,
          ].join('\n')
    writeOutput(
      parsed.json,
      {
        ok: tamperedFiles === 0,
        total: results.length,
        verified: verifiedFiles,
        warning: warningFiles,
        tampered: tamperedFiles,
        unsigned: unsignedFiles,
        results,
      },
      summaryText
    )
    return tamperedFiles === 0 ? 0 : 1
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

    // 【FEAT-70/74】加载 CSV 变量合并表（可选 --vars-csv）
    let csvTable: CsvVarTable | null = null
    if (parsed.varsCsv) {
      const csvPath = path.resolve(parsed.varsCsv)
      if (!fs.existsSync(csvPath)) {
        throw new Error(`CSV file not found: ${csvPath}`)
      }
      const rawCsv = await fs.promises.readFile(csvPath, 'utf-8')
      csvTable = parseCsvVarTable(rawCsv)
    }

    if (parsed.mode === 'run') {
      const inputPath = path.resolve(parsed.input!)
      const outputPath = path.resolve(parsed.output!)
      if (!fs.existsSync(inputPath)) {
        throw new Error(`Input file not found: ${inputPath}`)
      }
      if (parsed.dryRun) {
        const meta = await pdfService.getPdfMeta(inputPath)
        const plan = {
          ok: true,
          dryRun: true,
          input: inputPath,
          output: outputPath,
          templateId: defaultTemplate.id,
          template: defaultTemplate.name,
          pageCount: meta.pageCount,
          flatten: parsed.flatten,
          dpi: parsed.dpi,
          stripMetadata: parsed.stripMetadata,
          signed: Boolean(certPath),
        }
        writeOutput(
          parsed.json,
          plan,
          `DRY-RUN: ${plan.input} -> ${plan.output} (${plan.pageCount} pages, template="${plan.template}", flatten=${plan.flatten}, signed=${plan.signed})`
        )
        return 0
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
        signReason: parsed.signReason,
        signLocation: parsed.signLocation,
        stripMetadata: parsed.stripMetadata,
        customVars: resolveRowVarsForFile(csvTable, path.basename(inputPath), 0),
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
    let skipped = 0
    let failed = 0

    const validTemplateIds = new Set(templates.map((t) => t.id))
    const exists = (p: string) => fs.existsSync(p)

    for (let i = 0; i < pdfFiles.length; i++) {
      const fileName = pdfFiles[i]
      const inFile = path.join(inputDir, fileName)
      const desiredOut = path.join(outputDir, fileName)
      const resolvedOut = resolveConflictPath(desiredOut, parsed.conflictStrategy, exists)
      const matchRes =
        routingRules.length > 0
          ? matchTemplateByFileName(fileName, routingRules, defaultTemplate.id, validTemplateIds)
          : { templateId: defaultTemplate.id, matchedRuleName: undefined }
      const tpl = templates.find((t) => t.id === matchRes.templateId) || defaultTemplate

      if (resolvedOut === null) {
        skipped++
        results.push({
          ok: true,
          skipped: true,
          input: inFile,
          output: desiredOut,
          template: tpl.name,
          reason: 'File already exists (conflict=skip)',
        })
        continue
      }

      if (parsed.dryRun) {
        succeeded++
        results.push({
          ok: true,
          dryRun: true,
          input: inFile,
          output: resolvedOut,
          templateId: tpl.id,
          template: tpl.name,
          matchedRule: matchRes.matchedRuleName || null,
          indexOffset: serialBase + i,
        })
        continue
      }

      try {
        const res = await processSingleFile({
          inputPath: inFile,
          outputPath: resolvedOut,
          template: tpl,
          stampConfigs,
          indexOffset: serialBase + i,
          flatten: parsed.flatten,
          dpi: parsed.dpi,
          certPath,
          certPassword,
          signReason: parsed.signReason,
          signLocation: parsed.signLocation,
          stripMetadata: parsed.stripMetadata,
          customVars: resolveRowVarsForFile(csvTable, fileName, i),
        })
        succeeded++
        results.push({ ok: true, ...res })
      } catch (err) {
        failed++
        results.push({
          ok: false,
          input: inFile,
          output: resolvedOut,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    writeOutput(
      parsed.json,
      { ok: failed === 0, dryRun: parsed.dryRun, total: pdfFiles.length, succeeded, skipped, failed, results },
      parsed.dryRun
        ? `DRY-RUN batch: ${succeeded} planned, ${skipped} skipped (total ${pdfFiles.length})`
        : `Batch complete: ${succeeded}/${pdfFiles.length} succeeded, ${skipped} skipped, ${failed} failed`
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
