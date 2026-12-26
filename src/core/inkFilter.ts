/**
 * 【FEAT-68】印泥调色提纯与做旧质感滤镜纯函数层
 *
 * 零依赖：提供国标印泥色板、HEX↔RGB 换算与确定性像素噪声算法，
 * 供渲染进程 imageProcess.ts 与 Vitest 单测共用。
 */

export interface InkColorPreset {
  id: string
  label: string
  hex: string
}

export const INK_COLOR_PRESETS: InkColorPreset[] = [
  { id: 'none', label: '保持原色', hex: '' },
  { id: 'official-red', label: '国标公章正红', hex: '#C8102E' },
  { id: 'invoice-red', label: '发票专用红', hex: '#D92626' },
  { id: 'finance-blue', label: '财务专用蓝', hex: '#1D4ED8' },
  { id: 'carbon-black', label: '公文碳黑', hex: '#111827' },
]

export interface InkFilterOptions {
  /** 目标印泥 HEX 颜色（空串表示保持原色） */
  targetHex?: string
  /** 颜色提纯强度（0 ~ 1，默认 0.85） */
  tintStrength?: number
  /** 做旧微粒稀疏度（0 ~ 1，0 表示不做旧） */
  agedAmount?: number
  /** 确定性随机种子（默认 2026） */
  seed?: number
}

/** 解析 6 位或 3 位 HEX 颜色为 RGB，非法输入返回 null */
export function hexToRgb(hex: string | undefined): { r: number; g: number; b: number } | null {
  if (!hex) return null
  const clean = hex.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    }
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    }
  }
  return null
}

/**
 * 确定性 2D 坐标伪随机值 [0, 1)，用于生成可复现的纸纹/印泥颗粒
 */
export function deterministicNoise(x: number, y: number, seed = 2026): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) >>> 0
  n = Math.imul(n, 1274126177) >>> 0
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

/** 归一化滤镜参数到安全区间 */
export function normalizeInkFilterOptions(opts?: InkFilterOptions): Required<InkFilterOptions> {
  return {
    targetHex: opts?.targetHex?.trim() || '',
    tintStrength: Math.max(0, Math.min(1, Number.isFinite(opts?.tintStrength) ? opts!.tintStrength! : 0.85)),
    agedAmount: Math.max(0, Math.min(1, Number.isFinite(opts?.agedAmount) ? opts!.agedAmount! : 0)),
    seed: Number.isFinite(opts?.seed) ? Math.round(opts!.seed!) : 2026,
  }
}
