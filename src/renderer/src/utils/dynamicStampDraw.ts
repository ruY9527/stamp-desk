/**
 * 动态印章 Canvas 渲染（FEAT-18 / FEAT-26 自由文字章 / FEAT-27 防伪二维码章）
 *
 * 中文兼容：pdf-lib 内置字体不支持中文，因此所有动态章统一在渲染进程（或无头 Worker）
 * 用离屏 Canvas 渲染为高清透明 PNG，再交给主进程嵌入 PDF。
 *
 * 纯文本求值走 src/core/dynamicStamp.ts 与 src/core/qrTemplate.ts（零依赖、可单测）。
 */
import {
  resolveDynamicStampText,
  formatDynamicDate,
  resolveDynamicDate,
  formatSerialText,
  formatTextStampContent,
} from '../../../core/dynamicStamp'
import type {
  DynamicStampSpec,
  DynamicBorderStyle,
  DynamicTextSpec,
  DynamicQrSpec,
} from '../../../core/dynamicStamp'
import { encodeQrMatrix } from '../../../core/qrEncoder'
import { resolveQrTemplate, type DynamicRenderContext } from '../../../core/qrTemplate'
import type { StampConfig } from '@shared/index'

/** 绘制结果 */
export interface RenderedStampImage {
  /** Base64（不含 data: 前缀） */
  base64: string
  /** 图片像素宽 */
  width: number
  /** 图片像素高 */
  height: number
  /** 渲染出的文本 / 二维码内容 */
  text: string
}

/** 印章字体（与日期章弹窗、水印保持一致） */
const STAMP_FONT = '"Microsoft YaHei", "PingFang SC", sans-serif'

const TEXT_FONT_MAP: Record<DynamicTextSpec['fontFamily'], string> = {
  sans: '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  serif: '"SimSun", "Songti SC", "Noto Serif CJK SC", serif',
  kai: '"KaiTi", "Kaiti SC", "STKaiti", serif',
  mono: '"Consolas", "SF Mono", "Courier New", monospace',
}

/**
 * 把一段单行文本按边框/颜色/字号渲染为透明 PNG（日期章 / 编号章）。
 */
export function drawStampTextToPng(
  text: string,
  options: { borderStyle?: DynamicBorderStyle; color: string; fontSize: number }
): RenderedStampImage {
  const { borderStyle = 'none', color, fontSize } = options
  const scale = 2
  const canvas = document.createElement('canvas')

  const measureCtx = document.createElement('canvas').getContext('2d')!
  measureCtx.font = `600 ${fontSize}px ${STAMP_FONT}`
  const textW = Math.ceil(measureCtx.measureText(text || ' ').width)

  // 椭圆边框按外接椭圆比例留足边距，防止四角裁切长日期文本
  const padX = borderStyle === 'oval' ? Math.max(fontSize * 0.9, textW * 0.24) : fontSize * 0.6
  const padY = borderStyle === 'oval' ? fontSize * 0.75 : fontSize * 0.5

  const logicalW = Math.max(1, Math.ceil(textW + padX * 2))
  const logicalH = Math.max(1, Math.ceil(fontSize + padY * 2))
  canvas.width = logicalW * scale
  canvas.height = logicalH * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)

  if (borderStyle === 'rect') {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, fontSize * 0.06)
    ctx.strokeRect(
      ctx.lineWidth,
      ctx.lineWidth,
      logicalW - ctx.lineWidth * 2,
      logicalH - ctx.lineWidth * 2
    )
  } else if (borderStyle === 'oval') {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, fontSize * 0.06)
    ctx.beginPath()
    ctx.ellipse(
      logicalW / 2,
      logicalH / 2,
      logicalW / 2 - ctx.lineWidth,
      logicalH / 2 - ctx.lineWidth,
      0,
      0,
      Math.PI * 2
    )
    ctx.stroke()
  }

  ctx.font = `600 ${fontSize}px ${STAMP_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText(text, logicalW / 2, logicalH / 2)

  const dataUrl = canvas.toDataURL('image/png')
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), width: canvas.width, height: canvas.height, text }
}

/**
 * 【FEAT-26】把自由多行文字批注渲染为 2x 高清透明 PNG。
 */
export function drawRichTextStampToPng(
  spec: DynamicTextSpec,
  ctxData: DynamicRenderContext = {}
): RenderedStampImage {
  const date = ctxData.date ?? new Date()
  const resolved = formatTextStampContent(spec.text, date, ctxData.fileName, ctxData.customVars)
  const lines = (resolved || ' ').split(/\r?\n/)
  const scale = 2
  const fontSize = Math.max(12, Math.min(96, spec.fontSize || 36))
  const lineHeightPx = Math.round(fontSize * (spec.lineHeight || 1.35))
  const pad = Math.max(4, spec.padding ?? 16)
  const fontFamily = TEXT_FONT_MAP[spec.fontFamily || 'sans']
  const fontSpec = `${spec.italic ? 'italic ' : ''}${spec.bold ? '700 ' : '400 '}${fontSize}px ${fontFamily}`

  const mCanvas = document.createElement('canvas')
  const mCtx = mCanvas.getContext('2d')!
  mCtx.font = fontSpec
  const maxLineW = Math.max(
    fontSize,
    ...lines.map((line) => Math.ceil(mCtx.measureText(line || ' ').width))
  )

  const logicalW = Math.ceil(maxLineW + pad * 2)
  const logicalH = Math.ceil(lines.length * lineHeightPx + pad * 2)

  const canvas = document.createElement('canvas')
  canvas.width = logicalW * scale
  canvas.height = logicalH * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)

  // 可选背景色
  if (spec.backgroundColor && spec.backgroundColor !== 'transparent') {
    ctx.fillStyle = spec.backgroundColor
    if (spec.borderStyle === 'rounded') {
      const r = Math.min(12, pad)
      ctx.beginPath()
      ctx.roundRect(0, 0, logicalW, logicalH, r)
      ctx.fill()
    } else {
      ctx.fillRect(0, 0, logicalW, logicalH)
    }
  }

  // 边框
  const lw = Math.max(2, fontSize * 0.06)
  ctx.strokeStyle = spec.color
  ctx.lineWidth = lw
  if (spec.borderStyle === 'rect') {
    ctx.strokeRect(lw / 2, lw / 2, logicalW - lw, logicalH - lw)
  } else if (spec.borderStyle === 'rounded') {
    const r = Math.min(12, pad)
    ctx.beginPath()
    ctx.roundRect(lw / 2, lw / 2, logicalW - lw, logicalH - lw, r)
    ctx.stroke()
  } else if (spec.borderStyle === 'double') {
    ctx.strokeRect(lw / 2, lw / 2, logicalW - lw, logicalH - lw)
    const inset = lw * 2.4
    ctx.lineWidth = Math.max(1, lw * 0.6)
    ctx.strokeRect(inset, inset, logicalW - inset * 2, logicalH - inset * 2)
  }

  // 文本绘制
  ctx.font = fontSpec
  ctx.fillStyle = spec.color
  ctx.textBaseline = 'middle'
  const align = spec.align || 'center'
  ctx.textAlign = align
  const textX =
    align === 'left' ? pad : align === 'right' ? logicalW - pad : logicalW / 2

  lines.forEach((line, idx) => {
    const y = pad + lineHeightPx * idx + lineHeightPx / 2
    ctx.fillText(line, textX, y)
  })

  const dataUrl = canvas.toDataURL('image/png')
  return {
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    width: canvas.width,
    height: canvas.height,
    text: resolved,
  }
}

/**
 * 【FEAT-27】把防伪二维码章渲染为整数像素对齐的高清 PNG（保证手机扫码率）。
 */
export function drawQrStampToPng(
  spec: DynamicQrSpec,
  ctxData: DynamicRenderContext = {}
): RenderedStampImage {
  const content = resolveQrTemplate(spec.contentTemplate, spec, ctxData) || 'StampDesk'
  const caption = spec.caption ? resolveQrTemplate(spec.caption, spec, ctxData).trim() : ''
  const matrix = encodeQrMatrix(content, spec.ecLevel || 'M')
  const count = matrix.length
  const quiet = 4
  const totalModules = count + quiet * 2
  // 整数像素对齐，确保二维码边缘锐利无抗锯齿模糊
  const cellPx = Math.max(6, Math.floor(420 / totalModules))
  const qrPx = totalModules * cellPx
  const captionFontPx = Math.max(18, Math.round(qrPx * 0.055))
  const captionAreaH = caption ? Math.round(captionFontPx * 1.9) : 0

  const canvas = document.createElement('canvas')
  canvas.width = qrPx
  canvas.height = qrPx + captionAreaH
  const ctx = canvas.getContext('2d')!

  if (spec.bgColor && spec.bgColor !== 'transparent') {
    ctx.fillStyle = spec.bgColor
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  ctx.fillStyle = spec.fgColor || '#111827'
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        ctx.fillRect((c + quiet) * cellPx, (r + quiet) * cellPx, cellPx, cellPx)
      }
    }
  }

  if (caption) {
    ctx.font = `600 ${captionFontPx}px ${STAMP_FONT}`
    ctx.fillStyle = spec.fgColor || '#111827'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(caption, qrPx / 2, qrPx + captionAreaH / 2 - 4, qrPx - cellPx * 2)
  }

  const dataUrl = canvas.toDataURL('image/png')
  return {
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    width: canvas.width,
    height: canvas.height,
    text: content,
  }
}

/**
 * 按动态章规格渲染图片（统一入口：date / serial / text / qr）。
 */
export function renderDynamicStamp(
  spec: DynamicStampSpec,
  indexOffset = 0,
  date: Date = new Date(),
  ctxData?: DynamicRenderContext
): RenderedStampImage {
  const mergedCtx: DynamicRenderContext = {
    ...ctxData,
    indexOffset: ctxData?.indexOffset ?? indexOffset,
    date: ctxData?.date ?? date,
  }
  if (spec.kind === 'text') {
    return drawRichTextStampToPng(spec, mergedCtx)
  }
  if (spec.kind === 'qr') {
    return drawQrStampToPng(spec, mergedCtx)
  }
  if (spec.kind === 'pageNumber') {
    const text = resolveDynamicStampText(spec, 0, mergedCtx.date ?? new Date(), mergedCtx.fileName, {
      pageIndex: mergedCtx.pageIndex ?? 0,
      totalPages: mergedCtx.pageCount ?? 1,
    })
    if (!text) return { base64: '', width: 0, height: 0, text: '' }
    return drawStampTextToPng(text, {
      borderStyle: spec.borderStyle,
      color: spec.color,
      fontSize: spec.fontSize,
    })
  }
  const text = resolveDynamicStampText(spec, mergedCtx.indexOffset ?? 0, mergedCtx.date ?? new Date())
  return drawStampTextToPng(text, {
    borderStyle: spec.borderStyle,
    color: spec.color,
    fontSize: spec.fontSize,
  })
}

/** 动态章在指定偏移下的预览文本 */
export function previewDynamicStampText(
  spec: DynamicStampSpec,
  indexOffset = 0,
  date: Date = new Date(),
  ctxData?: DynamicRenderContext
): string {
  if (spec.kind === 'qr') {
    return resolveQrTemplate(spec.contentTemplate, spec, {
      ...ctxData,
      indexOffset: ctxData?.indexOffset ?? indexOffset,
      date: ctxData?.date ?? date,
    })
  }
  return resolveDynamicStampText(
    spec,
    indexOffset,
    date,
    ctxData?.fileName,
    {
      pageIndex: ctxData?.pageIndex,
      totalPages: ctxData?.pageCount,
    },
    ctxData?.customVars
  )
}

/** 数据源：静态章直接用缓存图，动态章按需重绘 */
export interface ResolvedStampImage {
  imageBase64: string
  /** 是否为本次运行时重绘（动态章） */
  dynamic: boolean
}

/**
 * 解析印章在某次导出/批量任务中应使用的图片（FEAT-18 / FEAT-26 / FEAT-27）
 */
export function resolveStampImage(
  config: Pick<StampConfig, 'imageBase64' | 'dynamicSpec'>,
  indexOffset = 0,
  date: Date = new Date(),
  ctxData?: DynamicRenderContext
): ResolvedStampImage {
  if (!config.dynamicSpec) return { imageBase64: config.imageBase64, dynamic: false }
  try {
    const rendered = renderDynamicStamp(config.dynamicSpec, indexOffset, date, ctxData)
    // 页码章在 skipFirst 跳过首页时显式返回空字符串，调用方据此跳过落章
    if (config.dynamicSpec.kind === 'pageNumber') {
      return { imageBase64: rendered.base64, dynamic: true }
    }
    if (!rendered.base64) return { imageBase64: config.imageBase64, dynamic: false }
    return { imageBase64: rendered.base64, dynamic: true }
  } catch {
    return { imageBase64: config.imageBase64, dynamic: false }
  }
}

/** 动态章在印章库中的展示名称 */
export function dynamicStampName(spec: DynamicStampSpec, date: Date = new Date()): string {
  if (spec.kind === 'date') {
    const d = resolveDynamicDate(spec, date)
    return `动态日期章_${formatDynamicDate(spec.format, d)}`
  }
  if (spec.kind === 'serial') {
    return `编号章_${formatSerialText(spec, 0, date)}`
  }
  if (spec.kind === 'text') {
    const firstLine = (spec.text || '文字批注').split(/\r?\n/)[0].slice(0, 12)
    return `文字_${firstLine}`
  }
  if (spec.kind === 'pageNumber') {
    return `页码章_${spec.pattern || '第 {page} 页'}`.slice(0, 24)
  }
  return `防伪二维码章`
}
