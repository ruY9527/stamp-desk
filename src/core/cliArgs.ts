/**
 * 命令行无头接口参数解析纯函数层（FEAT-39 / FEAT-47）
 *
 * 零依赖：供主进程 CLI 入口与 Vitest 单测共用。
 *
 * 支持形态：
 *   单文件：StampDesk --cli --input a.pdf --template tpl_1 --output out.pdf [options]
 *   批处理：StampDesk --cli --input-dir ./in --template tpl_1 --output-dir ./out [options]
 *   帮助：  StampDesk --help | -h
 *   版本：  StampDesk --version | -v
 */

export type CliMode = 'gui' | 'run' | 'batch' | 'verify' | 'list-templates' | 'help' | 'version' | 'error'

export interface CliParsedArgs {
  mode: CliMode
  input?: string
  output?: string
  inputDir?: string
  outputDir?: string
  template?: string
  rules?: string
  /** 【FEAT-74】CSV 变量合并文件路径 */
  varsCsv?: string
  /** 【FEAT-74】待验签的 PDF 文件或目录路径 */
  verifyTarget?: string
  cert?: string
  /** 证书密码所在的环境变量名（严禁直接通过命令行明文传密码） */
  passwordEnv?: string
  /** 【FEAT-57】自定义签名原因 */
  signReason?: string
  /** 【FEAT-57】自定义签名地点 */
  signLocation?: string
  /** 可选：覆盖动态递增编号章的起始偏移 */
  serialStart?: number
  /** 【FEAT-57】批处理输出同名冲突策略 */
  conflictStrategy: 'rename' | 'overwrite' | 'skip'
  /** 【FEAT-57】演练模式：仅输出计划与路由命中，不写盘不推进编号 */
  dryRun: boolean
  /** 【FEAT-59】导出前清理 PDF 敏感元数据（Author/Creator/Keywords） */
  stripMetadata: boolean
  flatten: boolean
  dpi: 150 | 200 | 300
  json: boolean
  error?: string
}

export const CLI_HELP_TEXT = `StampDesk CLI (v1.8.0) - Headless PDF Stamping & Verification

Usage:
  Single:    StampDesk --cli --input <file.pdf> --template <id-or-name> --output <out.pdf> [options]
  Batch:     StampDesk --cli --input-dir <dir> --template <id-or-name> --output-dir <dir> [options]
  Verify:    StampDesk --cli --verify <file-or-dir> [--json]
  Templates: StampDesk --cli --list-templates [--json]

Options:
  --cli                     Enable headless CLI mode (no GUI window)
  --verify <path>           Verify PKCS#7 signatures & audit ledger for a PDF or directory
  --list-templates          List all available saved templates and exit
  --dry-run                 Simulate stamping/routing without writing files
  --strip-metadata          Strip sensitive PDF metadata (Author/Keywords/Creator)
  --vars-csv <path>         Optional CSV file for per-document custom variables
  --input, -i <path>        Input PDF file path (single mode)
  --output, -o <path>       Output PDF file path (single mode)
  --input-dir <dir>         Input directory containing PDFs (batch mode)
  --output-dir <dir>        Output directory for stamped PDFs (batch mode)
  --template, -t <ref>      Template ID or exact name (required for stamping)
  --rules <path>            Optional JSON batch routing rules file
  --conflict <strategy>     Batch filename conflict strategy: rename|overwrite|skip (default: rename)
  --cert <path>             Optional .p12/.pfx certificate for digital signing
  --password-env <VAR>      Environment variable name holding certificate password
  --sign-reason <text>      Optional custom digital signature reason
  --sign-location <text>    Optional custom digital signature location
  --serial-start <N>        Optional starting offset for serial number stamps (default: 0)
  --flatten                 Rasterize output PDF to prevent stamp removal
  --dpi <150|200|300>       Flatten DPI preset (default: 200)
  --json                    Print result as JSON
  --help, -h                Show this help message
  --version, -v             Show version number
`

const VALID_DPIS = new Set([150, 200, 300])
const VALID_CONFLICTS = new Set(['rename', 'overwrite', 'skip'])

const KNOWN_OPTIONS = new Set([
  '--cli',
  '--verify',
  '--list-templates',
  '--dry-run',
  '--strip-metadata',
  '--vars-csv',
  '--flatten',
  '--json',
  '--help',
  '-h',
  '--version',
  '-v',
  '--input',
  '-i',
  '--output',
  '-o',
  '--input-dir',
  '--output-dir',
  '--template',
  '-t',
  '--rules',
  '--conflict',
  '--cert',
  '--password-env',
  '--sign-reason',
  '--sign-location',
  '--serial-start',
  '--dpi',
  '--password',
])

/** 检测 argv 是否包含 CLI 触发标记（用于跳过单实例锁与主窗口创建） */
export function hasCliFlag(argv: string[]): boolean {
  return argv
    .slice(1)
    .some(
      (a) =>
        a === '--cli' ||
        a === '--verify' ||
        a === '--list-templates' ||
        a === '--help' ||
        a === '-h' ||
        a === '--version' ||
        a === '-v'
    )
}

/** 解析命令行参数 */
export function parseCliArgs(argv: string[]): CliParsedArgs {
  const args = argv.slice(1)
  const result: CliParsedArgs = {
    mode: 'gui',
    conflictStrategy: 'rename',
    dryRun: false,
    stripMetadata: false,
    flatten: false,
    dpi: 200,
    json: args.includes('--json'),
  }

  // 优先识别 --help / --version，同时保留 --json（无论前后顺序）
  for (const token of args) {
    if (token === '--help' || token === '-h') {
      return { ...result, mode: 'help' }
    }
    if (token === '--version' || token === '-v') {
      return { ...result, mode: 'version' }
    }
  }

  const listTemplatesRequested = args.includes('--list-templates')
  const verifyRequested = args.includes('--verify')
  const cliRequested = args.includes('--cli') || listTemplatesRequested || verifyRequested
  const isMissingValue = (next: string | undefined): boolean =>
    !next || KNOWN_OPTIONS.has(next)

  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    if (token === '--cli' || token === '--list-templates') {
      continue
    }
    if (token === '--dry-run') {
      result.dryRun = true
      continue
    }
    if (token === '--strip-metadata') {
      result.stripMetadata = true
      continue
    }
    if (token === '--flatten') {
      result.flatten = true
      continue
    }
    if (token === '--json') {
      result.json = true
      continue
    }
    if (token === '--input' || token === '-i') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --input' }
      result.input = next
      continue
    }
    if (token === '--output' || token === '-o') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --output' }
      result.output = next
      continue
    }
    if (token === '--input-dir') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --input-dir' }
      result.inputDir = next
      continue
    }
    if (token === '--output-dir') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --output-dir' }
      result.outputDir = next
      continue
    }
    if (token === '--template' || token === '-t') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --template' }
      result.template = next
      continue
    }
    if (token === '--rules') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --rules' }
      result.rules = next
      continue
    }
    if (token === '--vars-csv') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --vars-csv' }
      result.varsCsv = next
      continue
    }
    if (token === '--verify') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --verify' }
      result.verifyTarget = next
      continue
    }
    if (token === '--cert') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --cert' }
      result.cert = next
      continue
    }
    if (token === '--password-env') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --password-env' }
      result.passwordEnv = next
      continue
    }
    if (token === '--sign-reason') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --sign-reason' }
      result.signReason = next
      continue
    }
    if (token === '--sign-location') {
      const next = args[++i]
      if (isMissingValue(next)) return { ...result, mode: 'error', error: 'Missing value for --sign-location' }
      result.signLocation = next
      continue
    }
    if (token === '--conflict') {
      const next = args[++i]
      if (!next || !VALID_CONFLICTS.has(next)) {
        return { ...result, mode: 'error', error: 'Invalid --conflict value (expected rename, overwrite, or skip)' }
      }
      result.conflictStrategy = next as 'rename' | 'overwrite' | 'skip'
      continue
    }
    if (token === '--serial-start') {
      const raw = args[++i]
      const n = Number(raw)
      if (!raw || KNOWN_OPTIONS.has(raw) || !Number.isInteger(n) || n < 0) {
        return { ...result, mode: 'error', error: 'Invalid --serial-start value (expected non-negative integer)' }
      }
      result.serialStart = n
      continue
    }
    if (token === '--dpi') {
      const raw = args[++i]
      const next = Number(raw)
      if (!raw || KNOWN_OPTIONS.has(raw) || !VALID_DPIS.has(next)) {
        return { ...result, mode: 'error', error: 'Invalid --dpi value (expected 150, 200, or 300)' }
      }
      result.dpi = next as 150 | 200 | 300
      continue
    }
    if (token === '--password') {
      return {
        ...result,
        mode: 'error',
        error: 'Plaintext --password is not allowed; use --password-env <ENV_VAR> instead',
      }
    }
    if (cliRequested && token.startsWith('-')) {
      return { ...result, mode: 'error', error: `Unknown option: ${token}` }
    }
  }

  if (!cliRequested) {
    return result
  }

  if (listTemplatesRequested) {
    return { ...result, mode: 'list-templates' }
  }

  if (verifyRequested) {
    if (!result.verifyTarget) {
      return { ...result, mode: 'error', error: 'Missing value for --verify' }
    }
    return { ...result, mode: 'verify' }
  }

  if (!result.template) {
    return { ...result, mode: 'error', error: 'Missing required argument: --template' }
  }

  if (result.inputDir || result.outputDir) {
    if (!result.inputDir) return { ...result, mode: 'error', error: 'Missing required argument: --input-dir' }
    if (!result.outputDir) return { ...result, mode: 'error', error: 'Missing required argument: --output-dir' }
    return { ...result, mode: 'batch' }
  }

  if (!result.input) return { ...result, mode: 'error', error: 'Missing required argument: --input' }
  if (!result.output) return { ...result, mode: 'error', error: 'Missing required argument: --output' }

  return { ...result, mode: 'run' }
}
