/**
 * 命令行无头接口参数解析纯函数层（FEAT-39）
 *
 * 零依赖：供主进程 CLI 入口与 Vitest 单测共用。
 *
 * 支持形态：
 *   StampDesk --cli --input a.pdf --template tpl_1 --output out.pdf [--flatten] [--dpi 200] [--json]
 *   StampDesk --help | -h
 *   StampDesk --version | -v
 */

export type CliMode = 'gui' | 'run' | 'help' | 'version' | 'error'

export interface CliParsedArgs {
  mode: CliMode
  input?: string
  output?: string
  template?: string
  flatten: boolean
  dpi: 150 | 200 | 300
  json: boolean
  error?: string
}

export const CLI_HELP_TEXT = `StampDesk CLI (v1.4.0) - Headless PDF Stamping

Usage:
  StampDesk --cli --input <file.pdf> --template <id-or-name> --output <out.pdf> [options]

Options:
  --cli                  Enable headless CLI mode (no GUI window)
  --input, -i <path>     Input PDF file path (required)
  --output, -o <path>    Output PDF file path (required)
  --template, -t <ref>   Template ID or exact name (required)
  --flatten              Rasterize output PDF to prevent stamp removal
  --dpi <150|200|300>    Flatten DPI preset (default: 200)
  --json                 Print result as JSON
  --help, -h             Show this help message
  --version, -v          Show version number
`

const VALID_DPIS = new Set([150, 200, 300])

/** 检测 argv 是否包含 CLI 触发标记（用于跳过单实例锁与主窗口创建） */
export function hasCliFlag(argv: string[]): boolean {
  return argv.slice(1).some((a) => a === '--cli' || a === '--help' || a === '-h' || a === '--version' || a === '-v')
}

/** 解析命令行参数 */
export function parseCliArgs(argv: string[]): CliParsedArgs {
  const args = argv.slice(1)
  const result: CliParsedArgs = {
    mode: 'gui',
    flatten: false,
    dpi: 200,
    json: false,
  }

  let cliRequested = false

  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    if (token === '--help' || token === '-h') {
      return { ...result, mode: 'help' }
    }
    if (token === '--version' || token === '-v') {
      return { ...result, mode: 'version' }
    }
    if (token === '--cli') {
      cliRequested = true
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
      if (!next) return { ...result, mode: 'error', error: 'Missing value for --input' }
      result.input = next
      continue
    }
    if (token === '--output' || token === '-o') {
      const next = args[++i]
      if (!next) return { ...result, mode: 'error', error: 'Missing value for --output' }
      result.output = next
      continue
    }
    if (token === '--template' || token === '-t') {
      const next = args[++i]
      if (!next) return { ...result, mode: 'error', error: 'Missing value for --template' }
      result.template = next
      continue
    }
    if (token === '--dpi') {
      const next = Number(args[++i])
      if (!VALID_DPIS.has(next)) {
        return { ...result, mode: 'error', error: 'Invalid --dpi value (expected 150, 200, or 300)' }
      }
      result.dpi = next as 150 | 200 | 300
      continue
    }
    if (cliRequested && token.startsWith('-')) {
      return { ...result, mode: 'error', error: `Unknown option: ${token}` }
    }
  }

  if (!cliRequested) {
    return result
  }

  if (!result.input) return { ...result, mode: 'error', error: 'Missing required argument: --input' }
  if (!result.template) return { ...result, mode: 'error', error: 'Missing required argument: --template' }
  if (!result.output) return { ...result, mode: 'error', error: 'Missing required argument: --output' }

  return { ...result, mode: 'run' }
}
