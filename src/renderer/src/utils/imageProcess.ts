/**
 * 【FEAT-05】实拍印章抠图去白底（纯 HTML5 Canvas 2D，零原生依赖）
 *
 * 逐像素处理 ImageData 的 RGBA：
 * - 红色模式：redness = R - max(G,B)，纸底（低 redness、高亮度）→ Alpha 0
 * - 蓝色模式：blueness = B - max(R,G)
 * - 通用模式：亮度 L = 0.299R+0.587G+0.114B，浅色 → 透明
 * 支持 Soft Alpha 羽化阈值过渡与 Auto-Trim 自动裁剪透明边。
 *
 * 所有函数均为纯函数（只依赖 DOM Canvas / ImageData），便于测试与复用。
 */

export type CutoutMode = 'red' | 'blue' | 'white'

export interface CutoutOptions {
  mode: CutoutMode
  /** 颜色突出度阈值（0-255），默认 40 */
  colorThreshold: number
  /** 亮度阈值（0-255），高于此值视为纸底，默认 200 */
  brightnessThreshold: number
  /** 羽化宽度（0-1），越大边缘过渡越柔和，默认 0.15 */
  feather: number
  /** 是否自动裁剪透明边距 */
  autoTrim: boolean
  /** 颜色增强强度（1=不增强），默认 1.3 */
  saturation: number
}

export const DEFAULT_CUTOUT_OPTIONS: CutoutOptions = {
  mode: 'red',
  colorThreshold: 40,
  brightnessThreshold: 200,
  feather: 0.15,
  autoTrim: true,
  saturation: 1.3,
}

/**
 * 对 ImageData 应用抠图算法，返回处理后的 ImageData（原地修改像素）。
 */
export function applyCutout(image: ImageData, options: CutoutOptions): ImageData {
  const data = image.data
  const { mode, colorThreshold, brightnessThreshold, feather } = options
  const saturation = Math.max(0.1, Number.isFinite(options.saturation) ? options.saturation : 1)
  const featherPx = Math.max(1, feather * 255)

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]

    // 颜色突出度与亮度
    let prominence = 0
    if (mode === 'red') prominence = r - Math.max(g, b)
    else if (mode === 'blue') prominence = b - Math.max(r, g)
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b

    // 归一化的"前景强度"：越大越像印章主体
    let strength = 0
    if (mode === 'white') {
      // 通用去白底：亮度越低越像前景
      strength = (brightnessThreshold - luminance) / featherPx
    } else {
      // 颜色突出度为主，辅以亮度抑制浅色反光
      const colorScore = (prominence - colorThreshold) / featherPx
      const lightPenalty = Math.max(0, (luminance - brightnessThreshold) / featherPx)
      strength = colorScore - lightPenalty
    }

    // Soft Alpha：0~1 平滑过渡，clamp
    const alpha = Math.max(0, Math.min(1, strength))
    data[i + 3] = Math.round(alpha * data[i + 3])

    if (alpha > 0 && saturation !== 1) {
      // 颜色增强：红/蓝模式向主色拉近，通用模式按灰度基准放大色度差
      if (mode === 'red') {
        data[i] = Math.min(255, Math.round(r * saturation))
        data[i + 1] = Math.max(0, Math.round(g / saturation))
        data[i + 2] = Math.max(0, Math.round(b / saturation))
      } else if (mode === 'blue') {
        data[i + 2] = Math.min(255, Math.round(b * saturation))
        data[i] = Math.max(0, Math.round(r / saturation))
        data[i + 1] = Math.max(0, Math.round(g / saturation))
      } else {
        data[i] = Math.max(0, Math.min(255, Math.round(luminance + (r - luminance) * saturation)))
        data[i + 1] = Math.max(0, Math.min(255, Math.round(luminance + (g - luminance) * saturation)))
        data[i + 2] = Math.max(0, Math.min(255, Math.round(luminance + (b - luminance) * saturation)))
      }
    }
  }
  return image
}

/** 自动裁剪包围盒：找出 Alpha > 8 的最小矩形 */
export function findContentBounds(image: ImageData): { x: number; y: number; width: number; height: number } | null {
  const { width, height, data } = image
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  // 留 1px 边距避免边缘被裁掉
  return {
    x: Math.max(0, minX - 1),
    y: Math.max(0, minY - 1),
    width: Math.min(width, maxX + 2) - Math.max(0, minX - 1),
    height: Math.min(height, maxY + 2) - Math.max(0, minY - 1),
  }
}

/**
 * 从 base64 图片数据读取像素并抠图，输出透明 PNG 的 dataURL。
 * 通过 Image 解码 → 离屏 Canvas → ImageData → applyCutout → autoTrim → toDataURL。
 */
export async function cutoutImageToDataUrl(
  base64: string,
  mimeType: string,
  options: CutoutOptions
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const img = new Image()
  img.src = `data:${mimeType};base64,${base64}`
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('图片解码失败'))
  })

  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
  applyCutout(imageData, options)
  ctx.putImageData(imageData, 0, 0)

  if (options.autoTrim) {
    const bounds = findContentBounds(imageData)
    if (bounds && bounds.width > 0 && bounds.height > 0) {
      const out = document.createElement('canvas')
      out.width = bounds.width
      out.height = bounds.height
      out.getContext('2d')!.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
      return { dataUrl: out.toDataURL('image/png'), width: bounds.width, height: bounds.height }
    }
  }
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height }
}
