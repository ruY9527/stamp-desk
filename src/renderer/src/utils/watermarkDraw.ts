/**
 * 平铺文字水印生成器（FEAT-13）
 * 中文兼容：pdf-lib 内置字体不支持中文，先在渲染进程 Canvas 2D 把单块文字
 * 渲染为高分辨率透明 PNG Base64，再交给主进程网格平铺嵌入 PDF。
 */
import type { WatermarkConfig } from '@shared/index'

/**
 * 把单块水印文字渲染为透明 PNG（Base64，不含 data: 前缀）
 * 画布按文字 + 内边距裁切，旋转后自动扩展画布避免文字被裁掉。
 */
export function renderWatermarkTile(config: WatermarkConfig): string {
  const {
    text,
    fontSize,
    color,
    angle,
  } = config
  if (!text) return ''

  // 用离屏 Canvas 测量文字实际宽度，动态确定画布大小
  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')!
  const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`
  measureCtx.font = font
  const textWidth = Math.ceil(measureCtx.measureText(text).width)

  const pad = Math.ceil(fontSize * 0.4)
  const rad = (angle * Math.PI) / 180
  // 旋转后包围盒尺寸
  const boxW = textWidth + pad * 2
  const boxH = fontSize + pad * 2
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(Math.abs(boxW * Math.cos(rad)) + Math.abs(boxH * Math.sin(rad)))
  canvas.height = Math.ceil(Math.abs(boxW * Math.sin(rad)) + Math.abs(boxH * Math.cos(rad)))
  const ctx = canvas.getContext('2d')!

  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(rad)
  ctx.font = font
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText(text, 0, 0)

  const dataUrl = canvas.toDataURL('image/png')
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

/**
 * 生成 CSS 背景样式用于预览层平铺（与导出网格保持一致且随 zoom 缩放）
 * 把旋转文字居中绘制到 cellW × cellH 透明单元内，避免 CSS backgroundSize 拉伸变形。
 */
export function watermarkPreviewStyle(
  config: WatermarkConfig,
  zoom = 1
): {
  backgroundImage: string
  backgroundSize: string
} | null {
  if (!config.enabled || !config.text) return null
  const { text, fontSize, color, angle, gapX, gapY } = config

  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')!
  const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`
  measureCtx.font = font
  const textWidth = Math.ceil(measureCtx.measureText(text).width)

  const pad = Math.ceil(fontSize * 0.4)
  const rad = (angle * Math.PI) / 180
  const boxW = textWidth + pad * 2
  const boxH = fontSize + pad * 2
  const tileW = Math.ceil(Math.abs(boxW * Math.cos(rad)) + Math.abs(boxH * Math.sin(rad)))
  const tileH = Math.ceil(Math.abs(boxW * Math.sin(rad)) + Math.abs(boxH * Math.cos(rad)))

  const cellW = Math.max(tileW, gapX || 200)
  const cellH = Math.max(tileH, gapY || 160)

  const canvas = document.createElement('canvas')
  canvas.width = cellW
  canvas.height = cellH
  const ctx = canvas.getContext('2d')!
  ctx.translate(cellW / 2, cellH / 2)
  ctx.rotate(rad)
  ctx.font = font
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.fillText(text, 0, 0)

  const dataUrl = canvas.toDataURL('image/png')
  return {
    backgroundImage: `url(${dataUrl})`,
    backgroundSize: `${Math.round(cellW * zoom)}px ${Math.round(cellH * zoom)}px`,
  }
}
