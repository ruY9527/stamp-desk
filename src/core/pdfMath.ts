/**
 * PDF 数学与纯规则工具（跨进程共享）
 *
 * 本模块刻意保持零依赖：不 import electron / pdf-lib / react，
 * 因此主进程 pdfService、渲染进程组件与 Vitest 单测都能直接复用。
 *
 * 涵盖：
 * - 物理尺寸 mm ↔ pt ↔ 归一化坐标换算（FEAT-02）
 * - 旋转中心反推绘制原点（BUG-02 数学内核，FEAT-16 单测对象）
 * - 骑缝章页码区间解析（FEAT-01）
 * - 文件名模板渲染与安全替换（FEAT-08）
 */

/** 1 inch = 72 pt = 25.4 mm */
export const PT_PER_MM = 72 / 25.4

/** mm → pt */
export function mmToPt(mm: number): number {
  return mm * PT_PER_MM
}

/** pt → mm */
export function ptToMm(pt: number): number {
  return pt / PT_PER_MM
}

/** 归一化比例 → mm（pagePt 为该方向页面原始点数尺寸） */
export function normalizedToMm(normalized: number, pagePt: number): number {
  return (normalized * pagePt) / PT_PER_MM
}

/** mm → 归一化比例 */
export function mmToNormalized(mm: number, pagePt: number): number {
  return (mmToPt(mm)) / pagePt
}

/** 印章尺寸双向换算结果 */
export interface SizeMm {
  widthMm: number
  heightMm: number
}

/** 把印章的归一化尺寸换算为物理尺寸 mm */
export function normalizedSizeToMm(
  normWidth: number,
  normHeight: number,
  pageWidthPt: number,
  pageHeightPt: number
): SizeMm {
  return {
    widthMm: normalizedToMm(normWidth, pageWidthPt),
    heightMm: normalizedToMm(normHeight, pageHeightPt),
  }
}

/** 把物理尺寸 mm 换算为归一化尺寸 */
export function mmSizeToNormalized(
  widthMm: number,
  heightMm: number,
  pageWidthPt: number,
  pageHeightPt: number
): { width: number; height: number } {
  return {
    width: mmToNormalized(widthMm, pageWidthPt),
    height: mmToNormalized(heightMm, pageHeightPt),
  }
}

/** 内置物理尺寸预设（FEAT-02） */
export const STAMP_SIZE_PRESETS: Array<{ label: string; widthMm: number; heightMm: number }> = [
  { label: '大型企业公章', widthMm: 42, heightMm: 42 },
  { label: '有限公司公章', widthMm: 40, heightMm: 40 },
  { label: '合同/财务章', widthMm: 38, heightMm: 38 },
  { label: '椭圆发票章', widthMm: 40, heightMm: 30 },
  { label: '法人私章', widthMm: 20, heightMm: 20 },
]

/**
 * 旋转中心反推绘制原点的数学内核（BUG-02 / FEAT-16 单测对象）
 *
 * CSS 旋转：顺时针、以元素中心为轴；
 * pdf-lib 旋转：逆时针、以图片左下角 (x, y) 为轴。
 * 先算未旋转时左下角 baseX/baseY，求中心，再绕中心反推新的原点，
 * 使旋转后中心点仍精确落在原中心。
 *
 * @returns 绘制原点与尺寸，pdfAngleDeg 为 pdf-lib 需要的逆时针角度（度）
 */
export function computeDrawImageParams(
  position: { x: number; y: number; width: number; height: number; rotation: number },
  pageWidth: number,
  pageHeight: number
): { x: number; y: number; width: number; height: number; pdfAngleDeg: number } {
  const stampWidth = position.width * pageWidth
  const stampHeight = position.height * pageHeight

  // 未旋转时印章左下角坐标（PDF 坐标系：左下角原点，Y 轴向上）
  const baseX = position.x * pageWidth
  const baseY = pageHeight - position.y * pageHeight - stampHeight

  // 印章中心点
  const cx = baseX + stampWidth / 2
  const cy = baseY + stampHeight / 2

  // CSS 顺时针 → pdf-lib 逆时针，取负角度
  const pdfAngleDeg = -position.rotation
  const rad = (pdfAngleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  const drawX = cx - (stampWidth / 2) * cos + (stampHeight / 2) * sin
  const drawY = cy - (stampWidth / 2) * sin - (stampHeight / 2) * cos

  return { x: drawX, y: drawY, width: stampWidth, height: stampHeight, pdfAngleDeg }
}

/** 骑缝章页码范围模式 */
export type CrossPageRangeMode = 'all' | 'skipFirst' | 'skipFirstAndLast' | 'custom'

/** 骑缝章区间输入（兼容新旧字段） */
export interface CrossPageRangeInput {
  pageRangeMode?: CrossPageRangeMode
  /** 自定义起始页（0 基，闭区间） */
  startPage?: number
  /** 自定义结束页（0 基，闭区间） */
  endPage?: number
}

/** 生成 [start, end] 闭区间的整数数组 */
function closedRange(start: number, end: number): number[] {
  const out: number[] = []
  for (let i = start; i <= end; i++) out.push(i)
  return out
}

/** 把整数夹取到 [0, max] 并取整 */
function clampPage(value: number, max: number): number {
  return Math.max(0, Math.min(max, Math.round(value)))
}

/**
 * 解析骑缝章需要落章的页索引（0 基，FEAT-01）
 *
 * 兼容策略：
 * - 显式 pageRangeMode 优先；
 * - 旧数据无 mode 但有 startPage/endPage → 视为 custom；
 * - 都没有 → all。
 *
 * 当结果为空（例如单页 + skipFirstAndLast）时调用方应跳过绘制。
 */
export function resolveCrossPageIndices(totalPages: number, config: CrossPageRangeInput = {}): number[] {
  if (totalPages <= 0) return []
  const last = totalPages - 1
  const mode: CrossPageRangeMode =
    config.pageRangeMode ??
    (config.startPage != null || config.endPage != null ? 'custom' : 'all')

  switch (mode) {
    case 'skipFirst':
      return closedRange(1, last)
    case 'skipFirstAndLast':
      return closedRange(1, last - 1)
    case 'custom': {
      const start = clampPage(config.startPage ?? 0, last)
      const end = clampPage(config.endPage ?? last, last)
      return start <= end ? closedRange(start, end) : []
    }
    case 'all':
    default:
      return closedRange(0, last)
  }
}

/** 文件名模板渲染上下文（FEAT-08） */
export interface NamePatternContext {
  name: string
  date: string
  time: string
  index: number
}

/** Windows / POSIX 文件名非法字符 */
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]/g

/**
 * 渲染文件名模板（FEAT-08）
 * 支持占位符 {name} {date} {time} {index}；替换后清除非法字符并去除首尾空白。
 */
export function renderNamePattern(pattern: string, ctx: NamePatternContext): string {
  const replacements: Record<string, string> = {
    name: ctx.name,
    date: ctx.date,
    time: ctx.time,
    index: String(ctx.index),
  }
  const rendered = pattern.replace(/\{(name|date|time|index)\}/g, (_, key: string) => replacements[key])
  return rendered.replace(ILLEGAL_FILENAME_CHARS, '_').trim()
}

/** 【FEAT-53】坐标基准参考模式：左上边距 | 右下边距 */
export type CoordOriginMode = 'top-left' | 'bottom-right'

/** 【FEAT-53】9 宫格快捷锚点 */
export type AnchorPreset =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

/**
 * 【FEAT-53】把印章归一化左上坐标换算为物理毫米坐标（支持左上边距 / 右下边距两种基准）
 */
export function normalizedPosToMm(
  pos: { x: number; y: number; width: number; height: number },
  pageWidthPt: number,
  pageHeightPt: number,
  origin: CoordOriginMode = 'top-left'
): { xMm: number; yMm: number } {
  if (origin === 'bottom-right') {
    const rightMarginNorm = Math.max(0, 1 - pos.x - pos.width)
    const bottomMarginNorm = Math.max(0, 1 - pos.y - pos.height)
    return {
      xMm: normalizedToMm(rightMarginNorm, pageWidthPt),
      yMm: normalizedToMm(bottomMarginNorm, pageHeightPt),
    }
  }
  return {
    xMm: normalizedToMm(pos.x, pageWidthPt),
    yMm: normalizedToMm(pos.y, pageHeightPt),
  }
}

/**
 * 【FEAT-53】把物理毫米坐标反算为印章归一化左上坐标，并钳制在页面范围内
 */
export function mmPosToNormalized(
  coords: { xMm: number; yMm: number },
  sizeNorm: { width: number; height: number },
  pageWidthPt: number,
  pageHeightPt: number,
  origin: CoordOriginMode = 'top-left'
): { x: number; y: number } {
  const maxX = Math.max(0, 1 - sizeNorm.width)
  const maxY = Math.max(0, 1 - sizeNorm.height)
  const xNormRaw = mmToNormalized(Number.isFinite(coords.xMm) ? coords.xMm : 0, pageWidthPt)
  const yNormRaw = mmToNormalized(Number.isFinite(coords.yMm) ? coords.yMm : 0, pageHeightPt)
  const rawX = origin === 'bottom-right' ? 1 - sizeNorm.width - xNormRaw : xNormRaw
  const rawY = origin === 'bottom-right' ? 1 - sizeNorm.height - yNormRaw : yNormRaw
  return {
    x: Math.max(0, Math.min(maxX, rawX)),
    y: Math.max(0, Math.min(maxY, rawY)),
  }
}

/**
 * 【FEAT-53】根据 9 宫格锚点与页边距（mm）计算印章归一化左上坐标
 */
export function computeAnchorPosition(
  anchor: AnchorPreset,
  sizeNorm: { width: number; height: number },
  pageWidthPt: number,
  pageHeightPt: number,
  marginMm = 18
): { x: number; y: number } {
  const mx = mmToNormalized(Math.max(0, marginMm), pageWidthPt)
  const my = mmToNormalized(Math.max(0, marginMm), pageHeightPt)
  const maxX = Math.max(0, 1 - sizeNorm.width)
  const maxY = Math.max(0, 1 - sizeNorm.height)

  let x = (1 - sizeNorm.width) / 2
  if (anchor.endsWith('left')) x = mx
  else if (anchor.endsWith('right')) x = 1 - sizeNorm.width - mx

  let y = (1 - sizeNorm.height) / 2
  if (anchor.startsWith('top')) y = my
  else if (anchor.startsWith('bottom')) y = 1 - sizeNorm.height - my

  return {
    x: Math.max(0, Math.min(maxX, x)),
    y: Math.max(0, Math.min(maxY, y)),
  }
}

/**
 * 【FEAT-53】把毫米值吸附到指定网格步长（mm）
 */
export function snapToGridMm(valueMm: number, stepMm = 5): number {
  if (!Number.isFinite(valueMm) || !Number.isFinite(stepMm) || stepMm <= 0) return valueMm
  return Math.round(valueMm / stepMm) * stepMm
}
