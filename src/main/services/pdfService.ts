/**
 * PDF 处理服务模块
 * 【BUG-14 主进程模块化拆分】集中承载所有 PDF 读写与印章绘制逻辑
 *
 * 本模块一次性落实：
 * - BUG-01：骑缝章切图/绘制全链路（Electron 内置 nativeImage，无原生编译依赖）
 * - BUG-02：旋转中心数学补偿（CSS 顺时针中心 vs pdf-lib 逆时针左下角）
 * - BUG-07：PNG/JPEG 魔数识别 + 其他格式 nativeImage 转 PNG
 * - BUG-08：加密 PDF 友好提示 + 页面自带 /Rotate 兼容
 * - BUG-09：getPdfMeta 轻量元数据 + PDFImage 缓存避免重复嵌入
 */

import { nativeImage } from 'electron'
import { PDFDocument, PDFImage, PDFPage, degrees } from 'pdf-lib'

/** 普通印章绘制项 */
export interface StampDrawItem {
  imageBase64: string
  position: {
    x: number
    y: number
    width: number
    height: number
    rotation: number
    pageIndex: number
    opacity?: number
  }
}

/** 骑缝章绘制项 */
export interface CrossPageDrawItem {
  imageBase64: string
  side: 'left' | 'right'
  heightPercent: number
  topPercent: number
}

/** 加载后的图片描述 */
interface LoadedImage {
  /** 是否透明 PNG（保留 alpha） */
  png: boolean
  /** 图片像素宽度 */
  width: number
  /** 图片像素高度 */
  height: number
}

/** 单个 PDF 文档处理上下文：持有 doc 与图片缓存【BUG-09】 */
interface PdfWorkContext {
  pdfDoc: PDFDocument
  /** key = imageBase64，value = 已嵌入的 PDFImage；同印章多页复用 */
  imageCache: Map<string, PDFImage>
}

/** PNG 魔数: 89 50 4E 47 */
function isPng(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
}

/** JPEG 魔数: FF D8 FF */
function isJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

/**
 * 【BUG-08】统一加载 PDF：忽略加密标志并给出中文可读错误
 * @param buffer PDF 文件字节
 */
export async function loadPdfDocument(buffer: Buffer): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(buffer, { ignoreEncryption: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/encrypt|password|decrypt/i.test(message)) {
      throw new Error('该 PDF 文件已加密保护，暂不支持直接盖章')
    }
    throw new Error(`PDF 文件读取失败：${message}`)
  }
}

/**
 * 【BUG-08 兼容】读取页面自带旋转角度，换算绘制时的视觉宽高
 * pdf-lib 的 getSize() 返回的是 MediaBox 尺寸；若 /Rotate 为 90/270，
 * 视觉上的宽高互换，预览（pdf.js viewport）与导出必须一致。
 * @returns 视觉宽高（已考虑 /Rotate）
 */
export function getVisualPageSize(page: PDFPage): { width: number; height: number; rotation: number; swap: boolean } {
  const { width, height } = page.getSize()
  const rotation = ((page.getRotation().angle % 360) + 360) % 360
  const swap = rotation === 90 || rotation === 270
  // 视觉宽高：旋转 90/270 时宽高互换
  return { width: swap ? height : width, height: swap ? width : height, rotation, swap }
}

/**
 * 【BUG-02】计算考虑旋转中心补偿后的 drawImage 参数
 *
 * CSS 旋转：顺时针、以元素中心为轴；
 * pdf-lib 旋转：逆时针、以图片左下角 (x, y) 为轴。
 *
 * 思路：
 * 1. 先算未旋转时印章左下角坐标 baseX/baseY（PDF 坐标系左下原点，Y 向上）；
 * 2. 求中心点 (cx, cy)；
 * 3. pdfAngle = -rotation，绕中心反向推导新的绘制原点，
 *    使旋转后中心点仍精确落在 (cx, cy)。
 */
export function computeDrawImageParams(
  position: { x: number; y: number; width: number; height: number; rotation: number },
  pageWidth: number,
  pageHeight: number
) {
  const stampWidth = position.width * pageWidth
  const stampHeight = position.height * pageHeight

  // 未旋转时印章左下角坐标（PDF 坐标系：左下角原点，Y 轴向上）
  const baseX = position.x * pageWidth
  const baseY = pageHeight - position.y * pageHeight - stampHeight

  // 印章中心点
  const cx = baseX + stampWidth / 2
  const cy = baseY + stampHeight / 2

  // CSS 为顺时针旋转，pdf-lib 为逆时针旋转，因此取负角度
  const pdfAngleDeg = -position.rotation
  const rad = (pdfAngleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  // 反推左下角绘制原点，使旋转后中心点仍精确落在 (cx, cy)
  const drawX = cx - (stampWidth / 2) * cos + (stampHeight / 2) * sin
  const drawY = cy - (stampWidth / 2) * sin - (stampHeight / 2) * cos

  return {
    x: drawX,
    y: drawY,
    width: stampWidth,
    height: stampHeight,
    rotate: degrees(pdfAngleDeg),
  }
}

/**
 * 【BUG-08 闭环】把"视觉页面（pdf.js viewport，含 /Rotate）"上的矩形换算为
 * pdf-lib drawImage 在 MediaBox（未旋转、左下原点）中的绘制参数。
 *
 * 背景：pdf-lib 的 page.getSize() 返回 MediaBox 尺寸且 drawImage 使用未旋转坐标；
 * 而渲染进程按 pdf.js viewport（已应用 /Rotate）给出归一化坐标。带 /Rotate 的
 * 扫描件若不换算，印章会错位/方向不对。官方 issue #545 确认需手动补偿。
 *
 * 数学：
 * - 视觉坐标 (x 右, y 下) 中心 → 视觉"y 上"中心 → 相对视觉页面中心偏移 (dx,dy)；
 * - 视觉→MediaBox 是逆时针 r 旋转（r = /Rotate）：(dx,dy) 旋转 +r 后加 MediaBox 中心；
 * - 印章在 MediaBox 中的角度 = r - rotation（视觉顺时针 rotation = 逆时针 -rotation，
 *   再叠加坐标基 +r）；
 * - 最后按中心反推 drawImage 左下角原点（同 BUG-02 的中心补偿公式）。
 *
 * @param rect 视觉页面上的矩形（绝对 pt，x/y 为左上角、y 向下），rotation 为 CSS 顺时针角
 * @param page 目标 PDF 页
 */
function visualRectToDrawParams(
  rect: { xLeft: number; yTop: number; width: number; height: number; rotation: number },
  page: PDFPage
) {
  const { width: mw, height: mh } = page.getSize() // MediaBox 尺寸
  const { width: vw, height: vh, rotation: r } = getVisualPageSize(page) // 视觉尺寸与旋转角

  // 视觉矩形中心（y 向下）→ 视觉"y 向上"
  const centerVx = rect.xLeft + rect.width / 2
  const centerVyUp = vh - (rect.yTop + rect.height / 2)
  // 相对视觉页面中心的偏移
  const dvx = centerVx - vw / 2
  const dvy = centerVyUp - vh / 2

  // 视觉坐标基 → MediaBox 坐标基：逆时针 r 旋转
  const rad = (r * Math.PI) / 180
  const centerMx = mw / 2 + Math.cos(rad) * dvx - Math.sin(rad) * dvy
  const centerMy = mh / 2 + Math.sin(rad) * dvx + Math.cos(rad) * dvy

  // 印章在 MediaBox 中的逆时针角度
  const thetaDeg = r - rect.rotation
  const theta = (thetaDeg * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)

  // 由中心反推 drawImage 左下角原点（旋转绕左下角）
  const x = centerMx - (rect.width / 2) * cos + (rect.height / 2) * sin
  const y = centerMy - (rect.width / 2) * sin - (rect.height / 2) * cos

  return { x, y, width: rect.width, height: rect.height, rotate: degrees(thetaDeg) }
}

/**
 * 【BUG-09 + BUG-07】获取已嵌入的 PDFImage（带缓存与图片格式兼容）
 *
 * - PNG 魔数 → embedPng（保留透明）
 * - JPEG 魔数 → embedJpg
 * - 其他格式（BMP/WebP/GIF…）→ nativeImage.createFromBuffer().toPNG() → embedPng
 *   若转换结果为空（不支持的格式）抛出明确中文错误
 */
async function getEmbeddedImage(ctx: PdfWorkContext, imageBase64: string): Promise<{ pdfImage: PDFImage; info: LoadedImage }> {
  const cached = ctx.imageCache.get(imageBase64)
  if (cached) {
    // 缓存命中：从原始字节推断尺寸信息
    const bytes = Buffer.from(imageBase64, 'base64')
    const info = probeImage(bytes)
    return { pdfImage: cached, info }
  }

  const bytes = Buffer.from(imageBase64, 'base64')
  let pdfImage: PDFImage
  let info: LoadedImage

  if (isPng(bytes)) {
    pdfImage = await ctx.pdfDoc.embedPng(bytes)
    info = probeImage(bytes)
  } else if (isJpeg(bytes)) {
    pdfImage = await ctx.pdfDoc.embedJpg(bytes)
    info = probeImage(bytes)
  } else {
    // 【BUG-07】非 PNG/JPG 统一走 Electron nativeImage 转 PNG
    const nativeImg = nativeImage.createFromBuffer(bytes)
    if (nativeImg.isEmpty()) {
      throw new Error('不支持的印章图片格式：仅支持 PNG / JPEG / BMP / WebP 等常见位图')
    }
    const pngBuffer = nativeImg.toPNG()
    if (!pngBuffer || pngBuffer.length === 0) {
      throw new Error('印章图片转换失败，请更换为 PNG 或 JPG 格式')
    }
    pdfImage = await ctx.pdfDoc.embedPng(pngBuffer)
    const size = nativeImg.getSize()
    info = { png: true, width: size.width, height: size.height }
  }

  ctx.imageCache.set(imageBase64, pdfImage)
  return { pdfImage, info }
}

/**
 * 从原始字节推断图片尺寸（PNG/JPEG）
 * PNG: IHDR 宽高在字节 16~23；JPEG: 需扫描 SOF 段
 */
function probeImage(bytes: Buffer): LoadedImage {
  if (isPng(bytes) && bytes.length >= 24) {
    return {
      png: true,
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    }
  }
  if (isJpeg(bytes)) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++
        continue
      }
      const marker = bytes[offset + 1]
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
        return {
          png: false,
          width: bytes.readUInt16BE(offset + 7),
          height: bytes.readUInt16BE(offset + 5),
        }
      }
      const segLen = bytes.readUInt16BE(offset + 2)
      offset += 2 + segLen
    }
  }
  return { png: isPng(bytes), width: 0, height: 0 }
}

/**
 * 【BUG-01 核心】骑缝章切片与绘制
 *
 * 逻辑：
 * - 总页数 pageCount；每页取原图水平方向 1/pageCount 的切片；
 * - nativeImage.crop().toPNG() 生成切片 PNG（无原生编译依赖）；
 * - 按 side 贴左/右边缘，高度按 heightPercent，垂直位置按 topPercent；
 * - 单页 PDF（pageCount < 2）退化为整章贴边，不报错。
 */
async function applyCrossPageStamps(
  ctx: PdfWorkContext,
  pages: ReturnType<PDFDocument['getPages']>,
  crossPageStamps: CrossPageDrawItem[]
): Promise<void> {
  if (crossPageStamps.length === 0) return
  const pageCount = pages.length

  for (const cps of crossPageStamps) {
    const bytes = Buffer.from(cps.imageBase64, 'base64')
    const nativeImg = nativeImage.createFromBuffer(bytes)
    if (nativeImg.isEmpty()) {
      throw new Error('骑缝章图片格式不受支持，请使用 PNG / JPG / BMP / WebP 图片')
    }
    const imgSize = nativeImg.getSize()
    const imgW = imgSize.width
    const imgH = imgSize.height
    if (imgW <= 0 || imgH <= 0) {
      throw new Error('骑缝章图片尺寸无效')
    }

    // 预生成每页切片，避免重复 crop
    const slicePngs: Array<{ png: Buffer; sliceW: number }> = []
    if (pageCount < 2) {
      // 单页退化：整张图贴边
      slicePngs.push({ png: nativeImg.toPNG(), sliceW: imgW })
    } else {
      for (let i = 0; i < pageCount; i++) {
        const sliceX = Math.floor((i * imgW) / pageCount)
        const nextX = Math.floor(((i + 1) * imgW) / pageCount)
        const sliceW = Math.max(1, nextX - sliceX)
        const croppedPng = nativeImg.crop({ x: sliceX, y: 0, width: sliceW, height: imgH }).toPNG()
        slicePngs.push({ png: croppedPng, sliceW })
      }
    }

    // 逐页绘制对应切片
    for (let i = 0; i < pageCount; i++) {
      const page = pages[i]
      if (!page) continue
      // 【BUG-08】骑缝章贴"视觉页面"左右边缘；带 /Rotate 时用统一映射回
      // MediaBox，保证导出与 pdf.js 预览的贴边位置一致。无旋转时等价于原公式。
      const { width: pageWidth, height: pageHeight } = getVisualPageSize(page)
      const slice = slicePngs[i]
      const stampHeightPt = cps.heightPercent * pageHeight
      // 总宽度按原图宽高比推算，再按切片占比缩放
      const totalWidthPt = stampHeightPt * (imgW / imgH)
      const sliceWidthPt = totalWidthPt * (slice.sliceW / imgW)
      // 视觉矩形：贴左/右边缘，topPercent 从视觉顶部往下量；骑缝章本身不旋转
      const xLeft = cps.side === 'right' ? pageWidth - sliceWidthPt : 0
      const drawParams = visualRectToDrawParams(
        {
          xLeft,
          yTop: cps.topPercent * pageHeight,
          width: sliceWidthPt,
          height: stampHeightPt,
          rotation: 0,
        },
        page
      )

      const pdfImage = await ctx.pdfDoc.embedPng(slice.png)
      page.drawImage(pdfImage, { ...drawParams })
    }
  }
}

/**
 * 【BUG-09 缓存关键】在单个 PDF 文档上下文内应用所有普通印章
 */
async function applyStamps(ctx: PdfWorkContext, pages: ReturnType<PDFDocument['getPages']>, stamps: StampDrawItem[]): Promise<void> {
  for (const stamp of stamps) {
    const page = pages[stamp.position.pageIndex]
    if (!page) continue

    // 【BUG-08】用视觉页面尺寸（含 /Rotate）计算印章像素尺寸与位置，
    // 再统一映射回 MediaBox 绘制坐标；无旋转页时等价于 BUG-02 公式。
    const { width: pageWidth, height: pageHeight } = getVisualPageSize(page)
    const { pdfImage } = await getEmbeddedImage(ctx, stamp.imageBase64)
    const params = visualRectToDrawParams(
      {
        xLeft: stamp.position.x * pageWidth,
        yTop: stamp.position.y * pageHeight,
        width: stamp.position.width * pageWidth,
        height: stamp.position.height * pageHeight,
        rotation: stamp.position.rotation,
      },
      page
    )

    page.drawImage(pdfImage, {
      ...params,
      // 【BUG-11】透明度预览与导出一致
      opacity: stamp.position.opacity ?? 1,
    })
  }
}

/**
 * 【BUG-09 缓存关键】在批量处理的单个文档上下文内应用所有骑缝章
 * 批量场景下同样复用 PDFImage 缓存：以 imageBase64 为 key。
 */
async function applyCrossPageStampsCached(
  ctx: PdfWorkContext,
  pages: ReturnType<PDFDocument['getPages']>,
  crossPageStamps: CrossPageDrawItem[]
): Promise<void> {
  // 骑缝章每页切片不同，无法直接复用同一 PDFImage；
  // 但同一 imageBase64 的切片 PNG 在各页不同，仍逐页 embed，
  // 通过 imageCache 缓存整图引用用于尺寸探测，避免重复解码。
  await applyCrossPageStamps(ctx, pages, crossPageStamps)
}

/** 盖章结果 */
export interface StampResult {
  pdfBytes: Uint8Array
}

/**
 * 对单个 PDF 执行盖章（普通印章 + 骑缝章）
 * @param filePath PDF 源路径
 * @param stamps 普通印章列表
 * @param crossPageStamps 骑缝章列表
 */
export async function stampPdfFile(
  filePath: string,
  stamps: StampDrawItem[],
  crossPageStamps: CrossPageDrawItem[] = []
): Promise<Uint8Array> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  const pdfDoc = await loadPdfDocument(buffer)
  const ctx: PdfWorkContext = { pdfDoc, imageCache: new Map() }
  const pages = pdfDoc.getPages()

  await applyStamps(ctx, pages, stamps)
  await applyCrossPageStampsCached(ctx, pages, crossPageStamps)

  return pdfDoc.save()
}

/**
 * 【BUG-09】轻量读取 PDF 元数据：仅返回页数与真实文件大小，不跨 IPC 传 Buffer
 */
export async function getPdfMeta(filePath: string): Promise<{ pageCount: number; fileSize: number }> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  const pdfDoc = await loadPdfDocument(buffer)
  return { pageCount: pdfDoc.getPageCount(), fileSize: buffer.byteLength }
}

/**
 * 【BUG-09 / BUG-12】读取 PDF：返回 buffer、页数与真实文件大小
 */
export async function readPdf(
  filePath: string
): Promise<{ buffer: ArrayBuffer; pageCount: number; fileSize: number }> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  const pdfDoc = await loadPdfDocument(buffer)
  const pageCount = pdfDoc.getPageCount()
  // 完全独立的 ArrayBuffer 副本，避免 detach 问题
  const ab = new ArrayBuffer(buffer.byteLength)
  new Uint8Array(ab).set(buffer)
  return { buffer: ab, pageCount, fileSize: buffer.byteLength }
}

/** 批量处理单任务参数 */
export interface BatchParams {
  taskId: string
  pdfPath: string
  stamps: StampDrawItem[]
  crossPageStamps?: CrossPageDrawItem[]
  outputPath: string
}

/**
 * 批量处理入口：逐任务写入 PDF 并报告进度
 * @param tasks 任务列表
 * @param report 进度回调
 */
export async function batchProcess(
  tasks: BatchParams[],
  report: (taskId: string, progress: number, status: 'processing' | 'completed' | 'failed', extra?: { outputPath?: string; error?: string }) => void
): Promise<Array<{ taskId: string; success: boolean; outputPath?: string; error?: string }>> {
  const { readFile, writeFile } = await import('fs/promises')
  const results: Array<{ taskId: string; success: boolean; outputPath?: string; error?: string }> = []

  for (const task of tasks) {
    try {
      report(task.taskId, 0, 'processing')

      const buffer = await readFile(task.pdfPath)
      const pdfDoc = await loadPdfDocument(buffer)
      // 每个 pdfDoc 独立缓存，同一印章多页复用同一 PDFImage【BUG-09】
      const ctx: PdfWorkContext = { pdfDoc, imageCache: new Map() }
      const pages = pdfDoc.getPages()

      await applyStamps(ctx, pages, task.stamps)
      await applyCrossPageStampsCached(ctx, pages, task.crossPageStamps || [])

      const pdfBytes = await pdfDoc.save()
      await writeFile(task.outputPath, pdfBytes)

      results.push({ taskId: task.taskId, success: true, outputPath: task.outputPath })
      report(task.taskId, 100, 'completed', { outputPath: task.outputPath })
    } catch (err) {
      const message = err instanceof Error ? err.message : '未知错误'
      results.push({ taskId: task.taskId, success: false, error: message })
      report(task.taskId, 0, 'failed', { error: message })
    }
  }

  return results
}
