/**
 * 文件处理工具函数
 */

/**
 * 将File对象转换为Base64字符串
 * @param file File对象
 * @returns Base64编码字符串(不含data:前缀)
 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // 移除 data:image/png;base64, 前缀
      const base64 = result.split(',')[1]
      resolve(base64)
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

/**
 * 将ArrayBuffer转换为Base64字符串
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

/**
 * 将Base64字符串转换为Uint8Array
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * 生成唯一ID
 */
export function generateId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

/**
 * 格式化文件大小
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 构造盖章后的输出路径（BUG-06）
 * 修复原代码 filePath.replace('.pdf', ...) 的两个问题：
 * 1. 只替换首个匹配且区分大小写：路径中含 .pdf 的目录或大写 .PDF 会失效；
 * 2. 当输出路径被误传为源路径时会覆盖原文件。
 * 统一用不区分大小写的行尾锚点替换，非 .pdf 结尾则直接追加后缀。
 * @param filePath 源文件绝对路径
 * @param suffix 追加后缀，默认 "_盖章"
 */
export function buildStampedFilePath(filePath: string, suffix = '_盖章'): string {
  if (/\.pdf$/i.test(filePath)) {
    // 保留原扩展名大小写风格，统一输出为 .pdf
    return filePath.replace(/\.pdf$/i, `${suffix}.pdf`)
  }
  return `${filePath}${suffix}.pdf`
}

/**
 * 读取图片的 MIME 类型（BUG-07）
 * 通过 <img> 解码探测真实类型，避免前端硬编码 image/png 导致 bmp/webp 预览破裂。
 * @param base64 不含 data: 前缀的 Base64 内容
 * @returns 形如 image/bmp 的 MIME 字符串，探测失败回退 image/png
 */
export function detectImageMimeType(base64: string): string {
  // 先按魔数快速识别，避免异步解码
  const header = base64.slice(0, 16)
  if (header.startsWith('iVBORw0KGgo')) return 'image/png'
  if (header.startsWith('/9j/') || header.startsWith('/9k=')) return 'image/jpeg'
  if (/^Qk[0-3]/.test(header)) return 'image/bmp'
  if (header.startsWith('UklGR')) return 'image/webp'
  if (header.startsWith('R0lGOD')) return 'image/gif'
  return 'image/png'
}

/**
 * 构造可用于 img src 的 data URL，按真实 MIME 类型输出（BUG-07）
 */
export function toImageDataUrl(base64: string, mimeType?: string): string {
  return `data:${mimeType || detectImageMimeType(base64)};base64,${base64}`
}

/**
 * 将非 PNG/JPEG 格式图片（WebP / BMP / GIF）在渲染进程通过 Canvas 转为 PNG Base64，
 * 避免 Electron 主进程 nativeImage 不支持这些格式导致导出失败。
 */
export async function ensurePdfCompatibleImage(
  base64: string,
  mimeType?: string
): Promise<{ base64: string; mimeType: string; width: number; height: number }> {
  const detected = mimeType || detectImageMimeType(base64)
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片解码失败'))
    el.src = toImageDataUrl(base64, detected)
  })
  const width = img.naturalWidth || img.width || 200
  const height = img.naturalHeight || img.height || 200
  if (detected === 'image/png' || detected === 'image/jpeg') {
    return { base64, mimeType: detected, width, height }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, width, height)
  const dataUrl = canvas.toDataURL('image/png')
  return {
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    mimeType: 'image/png',
    width,
    height,
  }
}
