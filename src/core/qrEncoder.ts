/**
 * 零依赖纯 TypeScript QR Code 编码器（ISO/IEC 18004, Byte Mode）
 *
 * 专为 FEAT-27（防伪溯源二维码章）设计：
 * - 零第三方依赖、零原生依赖，支持任意 UTF-8 文本（含中文）
 * - 支持 L / M / Q / H 四档容错，自动选择最小可行版本（1~14，最大容量 ~458 字节）
 * - 自动执行全部 8 种掩码评估并选取惩罚分最低的最优掩码，保证手机扫码一次成功
 */

export type QrEcLevel = 'L' | 'M' | 'Q' | 'H'

/** 各版本与容错级别的 [每块纠错码字数, 分块数] 表（Version 1~14） */
// [ecCodewordsPerBlock, numBlocksGroup1, dataCodewordsGroup1, numBlocksGroup2, dataCodewordsGroup2]
type BlockSpec = [number, number, number, number, number]

const VERSION_BLOCKS: Record<QrEcLevel, BlockSpec[]> = {
  L: [
    [7, 1, 19, 0, 0],
    [10, 1, 34, 0, 0],
    [15, 1, 55, 0, 0],
    [20, 1, 80, 0, 0],
    [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0],
    [20, 2, 78, 0, 0],
    [24, 2, 97, 0, 0],
    [30, 2, 116, 0, 0],
    [18, 2, 68, 2, 69],
    [20, 4, 81, 0, 0],
    [24, 2, 92, 2, 93],
    [26, 4, 107, 0, 0],
    [30, 3, 115, 1, 116],
  ],
  M: [
    [10, 1, 16, 0, 0],
    [16, 1, 28, 0, 0],
    [26, 1, 44, 0, 0],
    [18, 2, 32, 0, 0],
    [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0],
    [18, 4, 31, 0, 0],
    [22, 2, 38, 2, 39],
    [22, 3, 36, 2, 37],
    [26, 4, 43, 1, 44],
    [30, 1, 50, 4, 51],
    [22, 6, 36, 2, 37],
    [22, 8, 37, 1, 38],
    [24, 4, 40, 5, 41],
  ],
  Q: [
    [13, 1, 13, 0, 0],
    [22, 1, 22, 0, 0],
    [18, 2, 17, 0, 0],
    [26, 2, 24, 0, 0],
    [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0],
    [18, 2, 14, 4, 15],
    [22, 4, 18, 2, 19],
    [20, 4, 16, 4, 17],
    [24, 6, 19, 2, 20],
    [28, 4, 22, 4, 23],
    [26, 4, 20, 6, 21],
    [24, 8, 20, 4, 21],
    [20, 11, 16, 5, 17],
  ],
  H: [
    [17, 1, 9, 0, 0],
    [28, 1, 16, 0, 0],
    [22, 2, 13, 0, 0],
    [16, 4, 9, 0, 0],
    [22, 2, 11, 2, 12],
    [28, 4, 15, 0, 0],
    [26, 4, 13, 1, 14],
    [26, 4, 14, 2, 15],
    [24, 4, 12, 4, 13],
    [28, 6, 15, 2, 16],
    [24, 3, 12, 8, 13],
    [28, 7, 14, 4, 15],
    [22, 12, 11, 4, 12],
    [24, 11, 12, 5, 13],
  ],
}

const ALIGNMENT_POSITIONS: number[][] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
]

const EC_FORMAT_BITS: Record<QrEcLevel, number> = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2,
}

// GF(256) 指数/对数表（本原多项式 x^8 + x^4 + x^3 + x^2 + 1 = 0x11d）
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const factor = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], factor)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount)
  const res = new Uint8Array(ecCount)
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0]
    res.copyWithin(0, 1)
    res[ecCount - 1] = 0
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        res[j] ^= gfMul(gen[j + 1], factor)
      }
    }
  }
  return res
}

function encodeUtf8(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text)
  }
  const bytes: number[] = []
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(++i)
      code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      )
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return new Uint8Array(bytes)
}

function totalDataCodewords(spec: BlockSpec): number {
  return spec[1] * spec[2] + spec[3] * spec[4]
}

function pickVersion(byteLen: number, ecLevel: QrEcLevel): number {
  const table = VERSION_BLOCKS[ecLevel]
  for (let v = 1; v <= table.length; v++) {
    const capacityBytes = totalDataCodewords(table[v - 1])
    const countBits = v <= 9 ? 8 : 16
    const neededBits = 4 + countBits + byteLen * 8
    if (neededBits <= capacityBytes * 8) return v
  }
  throw new Error(`二维码内容过长（${byteLen} 字节），超出最大容量`)
}

function buildCodewords(bytes: Uint8Array, version: number, ecLevel: QrEcLevel): Uint8Array {
  const spec = VERSION_BLOCKS[ecLevel][version - 1]
  const [ecPerBlock, g1Count, g1Data, g2Count, g2Data] = spec
  const totalData = totalDataCodewords(spec)

  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }

  // Byte mode indicator = 0100
  pushBits(0b0100, 4)
  pushBits(bytes.length, version <= 9 ? 8 : 16)
  for (const b of bytes) pushBits(b, 8)

  // Terminator (up to 4 zero bits)
  const capBits = totalData * 8
  const term = Math.min(4, capBits - bits.length)
  for (let i = 0; i < term; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(totalData)
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b]
    data[i] = byte
  }
  // Pad codewords 0xEC, 0x11
  let padToggle = true
  for (let i = bits.length / 8; i < totalData; i++) {
    data[i] = padToggle ? 0xec : 0x11
    padToggle = !padToggle
  }

  // Split into blocks & compute RS EC
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (let i = 0; i < g1Count; i++) {
    const blk = data.slice(offset, offset + g1Data)
    offset += g1Data
    dataBlocks.push(blk)
    ecBlocks.push(rsRemainder(blk, ecPerBlock))
  }
  for (let i = 0; i < g2Count; i++) {
    const blk = data.slice(offset, offset + g2Data)
    offset += g2Data
    dataBlocks.push(blk)
    ecBlocks.push(rsRemainder(blk, ecPerBlock))
  }

  const maxDataLen = Math.max(g1Data, g2Data)
  const out: number[] = []
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i])
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) out.push(blk[i])
  }
  return new Uint8Array(out)
}

function drawFinder(grid: number[][], reserved: boolean[][], r0: number, c0: number, size: number) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr
      const c = c0 + dc
      if (r < 0 || r >= size || c < 0 || c >= size) continue
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
      const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6
      const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
      grid[r][c] = inOuter && (isBorder || isCenter) ? 1 : 0
      reserved[r][c] = true
    }
  }
}

function drawAlignment(grid: number[][], reserved: boolean[][], cr: number, cc: number) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = cr + dr
      const c = cc + dc
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
      grid[r][c] = dark ? 1 : 0
      reserved[r][c] = true
    }
  }
}

function computeFormatBits(ecLevel: QrEcLevel, mask: number): number {
  const data = (EC_FORMAT_BITS[ecLevel] << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function computeVersionBits(version: number): number {
  let rem = version
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
  }
  return (version << 12) | rem
}

function writeFormatInfo(grid: number[][], reserved: boolean[][], size: number, bits: number) {
  // ISO/IEC 18004 Figure 25: Copy 1 around top-left finder
  // bit 0..5 -> (0..5, 8); bit 6 -> (7, 8); bit 7 -> (8, 8); bit 8 -> (8, 7); bit 9..14 -> (8, 5..0)
  for (let i = 0; i <= 5; i++) {
    const v = (bits >>> i) & 1
    grid[i][8] = v
    reserved[i][8] = true
  }
  grid[7][8] = (bits >>> 6) & 1
  grid[8][8] = (bits >>> 7) & 1
  grid[8][7] = (bits >>> 8) & 1
  reserved[7][8] = reserved[8][8] = reserved[8][7] = true
  for (let i = 9; i < 15; i++) {
    const v = (bits >>> i) & 1
    grid[8][14 - i] = v
    reserved[8][14 - i] = true
  }

  // Copy 2: bit 0..7 -> (8, size-1 .. size-8); bit 8..14 -> (size-7 .. size-1, 8)
  for (let i = 0; i < 8; i++) {
    const v = (bits >>> i) & 1
    grid[8][size - 1 - i] = v
    reserved[8][size - 1 - i] = true
  }
  for (let i = 8; i < 15; i++) {
    const v = (bits >>> i) & 1
    grid[size - 15 + i][8] = v
    reserved[size - 15 + i][8] = true
  }
  // Dark module at (4*version + 9, 8) == (size - 8, 8)
  grid[size - 8][8] = 1
  reserved[size - 8][8] = true
}

function writeVersionInfo(grid: number[][], reserved: boolean[][], size: number, version: number) {
  if (version < 7) return
  const bits = computeVersionBits(version)
  for (let i = 0; i < 18; i++) {
    const v = (bits >>> i) & 1
    const a = Math.floor(i / 3)
    const b = size - 11 + (i % 3)
    grid[a][b] = v
    grid[b][a] = v
    reserved[a][b] = true
    reserved[b][a] = true
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return false
  }
}

function penaltyScore(grid: number[][], size: number): number {
  let score = 0
  // Rule 1: runs of 5+
  for (let r = 0; r < size; r++) {
    let run = 1
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run++
      } else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    if (run >= 5) score += 3 + (run - 5)
  }
  for (let c = 0; c < size; c++) {
    let run = 1
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run++
      } else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    if (run >= 5) score += 3 + (run - 5)
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c]
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        score += 3
      }
    }
  }
  // Rule 4: balance
  let dark = 0
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) dark += grid[r][c]
  }
  const ratio = Math.abs((dark * 100) / (size * size) - 50)
  score += Math.floor(ratio / 5) * 10
  return score
}

/**
 * 将任意 UTF-8 字符串编码为标准 QR Code 布尔矩阵（true=深色模块，false=浅色模块）。
 */
export function encodeQrMatrix(text: string, ecLevel: QrEcLevel = 'M'): boolean[][] {
  const bytes = encodeUtf8(text || ' ')
  const version = pickVersion(bytes.length, ecLevel)
  const size = version * 4 + 17
  const codewords = buildCodewords(bytes, version, ecLevel)

  const baseGrid: number[][] = Array.from({ length: size }, () => Array(size).fill(0))
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false))

  // Finder patterns
  drawFinder(baseGrid, reserved, 0, 0, size)
  drawFinder(baseGrid, reserved, 0, size - 7, size)
  drawFinder(baseGrid, reserved, size - 7, 0, size)

  // Alignment patterns (drawn before timing patterns so row/col 6 centers in V7+ are not skipped)
  const centers = ALIGNMENT_POSITIONS[version - 1]
  for (const r of centers) {
    for (const c of centers) {
      const overlapsFinder =
        (r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)
      if (overlapsFinder) continue
      drawAlignment(baseGrid, reserved, r, c)
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6][i]) {
      baseGrid[6][i] = i % 2 === 0 ? 1 : 0
      reserved[6][i] = true
    }
    if (!reserved[i][6]) {
      baseGrid[i][6] = i % 2 === 0 ? 1 : 0
      reserved[i][6] = true
    }
  }

  // Reserve format & version areas before placing data
  writeFormatInfo(baseGrid, reserved, size, 0)
  writeVersionInfo(baseGrid, reserved, size, version)

  // Place data bits in zigzag order
  let bitIdx = 0
  const totalBits = codewords.length * 8
  let upward = true
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc
        if (reserved[r][c]) continue
        let bit = 0
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        baseGrid[r][c] = bit
      }
    }
    upward = !upward
  }

  // Try all 8 masks and pick the lowest penalty
  let bestMask = 0
  let bestScore = Infinity
  let bestGrid: number[][] = baseGrid

  for (let m = 0; m < 8; m++) {
    const candidate = baseGrid.map((row, r) =>
      row.map((val, c) => (reserved[r][c] ? val : maskBit(m, r, c) ? val ^ 1 : val))
    )
    writeFormatInfo(candidate, reserved, size, computeFormatBits(ecLevel, m))
    const s = penaltyScore(candidate, size)
    if (s < bestScore) {
      bestScore = s
      bestMask = m
      bestGrid = candidate
    }
  }
  void bestMask

  return bestGrid.map((row) => row.map((v) => v === 1))
}
