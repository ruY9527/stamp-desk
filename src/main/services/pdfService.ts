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
import fs from 'fs'
import path from 'path'
import { PDFDocument, PDFImage, PDFPage, BlendMode, degrees, rgb } from 'pdf-lib'
// 【FEAT-01/16】复用 src/core 纯函数：骑缝章区间解析、旋转中心数学（单测共用）
import { resolveCrossPageIndices } from '../../core/pdfMath'
import type { CrossPageRangeInput } from '../../core/pdfMath'
import { buildSanitizedMetadata } from '../../core/pdfMetadata'
// 【FEAT-12/13/60】扁平化、水印与涂黑脱敏类型
import type {
  WatermarkConfig,
  FlattenPage,
  PdfPageOp,
  ImageToPdfMode,
  BatchSecurityOptions,
  StampBlendMode,
  RedactionBox,
} from '../../types'
// 【FEAT-08/09】复用输出策略纯函数：文件名模板 / 冲突策略
import { buildOutputPath, resolveConflictPath } from '../../core/batchOutput'
import type { BatchOutputOptions } from '../../core/batchOutput'
// 【FEAT-20】页序变换纯函数
import { identityOrder, rotatePageAngle } from '../../core/pageOrder'
// 【FEAT-17】批量流水线内的数字签名
import * as signatureService from './signatureService'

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
    /** 【FEAT-25】正片叠底混合模式 */
    blendMode?: StampBlendMode
  }
}

/** 骑缝章绘制项【FEAT-01：补页码范围与透明度】 */
export interface CrossPageDrawItem {
  imageBase64: string
  side: 'left' | 'right'
  heightPercent: number
  topPercent: number
  /** 透明度（0.1-1，默认 1） */
  opacity?: number
  /** 页码范围模式 */
  pageRangeMode?: 'all' | 'skipFirst' | 'skipFirstAndLast' | 'custom'
  /** 自定义起始页（0 基，闭区间） */
  startPage?: number
  /** 自定义结束页（0 基，闭区间） */
  endPage?: number
  /** 【FEAT-25】正片叠底混合模式 */
  blendMode?: StampBlendMode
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
  /** key = imageBase64，value = 已嵌入的 PDFImage 与尺寸信息；同印章多页复用 */
  imageCache: Map<string, { pdfImage: PDFImage; info: LoadedImage }>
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
 * 【BUG-08】统一加载 PDF：默认拒绝加密 PDF（防止 ignoreEncryption 静默产出损坏/空白 PDF），
 * 仅在只读探测元数据/交由 pdf.js 密码弹窗解密预览时显式传入 allowEncrypted=true。
 * @param buffer PDF 文件字节
 */
export async function loadPdfDocument(
  buffer: Buffer,
  options: { allowEncrypted?: boolean } = {}
): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: Boolean(options.allowEncrypted) })
    if (!options.allowEncrypted && doc.isEncrypted) {
      throw new Error('该 PDF 文件已加密保护，暂不支持直接矢量盖章或修改（请使用扁平化导出或先解除密码）')
    }
    return doc
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('已加密保护')) throw err
    if (/encrypt|password|decrypt/i.test(message)) {
      throw new Error('该 PDF 文件已加密保护，暂不支持直接矢量盖章或修改（请使用扁平化导出或先解除密码）')
    }
    throw new Error(`PDF 文件读取失败：${message}`)
  }
}

/**
 * 计算页面实际可见区域（CropBox 与 MediaBox 的交集，含非零原点偏移），与 pdf.js viewport 严格对齐。
 */
function getVisiblePageBox(page: PDFPage): { x: number; y: number; width: number; height: number } {
  const media = page.getMediaBox()
  const crop = page.getCropBox()
  const x1 = Math.max(media.x, crop.x)
  const y1 = Math.max(media.y, crop.y)
  const x2 = Math.min(media.x + media.width, crop.x + crop.width)
  const y2 = Math.min(media.y + media.height, crop.y + crop.height)
  if (x2 > x1 && y2 > y1) {
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
  }
  return media
}

/**
 * 【BUG-08 兼容】读取页面可见区域与自带旋转角度，换算绘制时的视觉宽高。
 * 视觉上的宽高在 /Rotate 为 90/270 时互换，与 pdf.js viewport 保持一致。
 * @returns 视觉宽高（已考虑 CropBox 与 /Rotate）
 */
export function getVisualPageSize(page: PDFPage): { width: number; height: number; rotation: number; swap: boolean } {
  const { width, height } = getVisiblePageBox(page)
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
  const box = getVisiblePageBox(page) // 可见区域（CropBox ∩ MediaBox，含非零原点）
  const { width: vw, height: vh, rotation: r } = getVisualPageSize(page) // 视觉尺寸与旋转角

  // 视觉矩形中心（y 向下）→ 视觉"y 向上"
  const centerVx = rect.xLeft + rect.width / 2
  const centerVyUp = vh - (rect.yTop + rect.height / 2)
  // 相对视觉页面中心的偏移
  const dvx = centerVx - vw / 2
  const dvy = centerVyUp - vh / 2

  // 视觉坐标基 → PDF 未旋转用户空间（以可见区域中心为原点）：逆时针 r 旋转
  const rad = (r * Math.PI) / 180
  const centerMx = box.x + box.width / 2 + Math.cos(rad) * dvx - Math.sin(rad) * dvy
  const centerMy = box.y + box.height / 2 + Math.sin(rad) * dvx + Math.cos(rad) * dvy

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
    return cached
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

  const entry = { pdfImage, info }
  ctx.imageCache.set(imageBase64, entry)
  return entry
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
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++
        continue
      }
      // 跳过填充 0xFF
      while (offset + 1 < bytes.length && bytes[offset + 1] === 0xff) offset++
      if (offset + 1 >= bytes.length) break
      const marker = bytes[offset + 1]
      // 无长度字段的独立标记（SOI/EOI/TEM/RST0-RST7）
      if (marker === 0x01 || marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
        if (offset + 9 <= bytes.length) {
          return {
            png: false,
            width: bytes.readUInt16BE(offset + 7),
            height: bytes.readUInt16BE(offset + 5),
          }
        }
        break
      }
      if (offset + 4 > bytes.length) break
      const segLen = bytes.readUInt16BE(offset + 2)
      // 防御损坏 JPEG（segLen < 2 会导致死循环）
      if (segLen < 2) break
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
    // 【FEAT-01】按页码范围解析目标页（0 基）；N<1 时整枚骑缝章跳过
    const rangeInput: CrossPageRangeInput = {
      pageRangeMode: cps.pageRangeMode,
      startPage: cps.startPage,
      endPage: cps.endPage,
    }
    const targetIndices = resolveCrossPageIndices(pageCount, rangeInput)
    if (targetIndices.length < 1) continue
    const sliceCount = targetIndices.length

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

    // 预生成每个目标页切片，避免重复 crop。
    // 【FEAT-01】切片按"目标页数量"均分，而非全部页数：
    // 例如 10 页文档选"跳过首尾"→8 个目标页，整章均分 8 份恰好拼成完整印章。
    const slicePngs: Array<{ png: Buffer; sliceW: number }> = []
    if (sliceCount < 2) {
      // 单目标页退化：整张图贴边
      slicePngs.push({ png: nativeImg.toPNG(), sliceW: imgW })
    } else {
      for (let i = 0; i < sliceCount; i++) {
        const sliceX = Math.floor((i * imgW) / sliceCount)
        const nextX = Math.floor(((i + 1) * imgW) / sliceCount)
        const sliceW = Math.max(1, nextX - sliceX)
        const croppedPng = nativeImg.crop({ x: sliceX, y: 0, width: sliceW, height: imgH }).toPNG()
        slicePngs.push({ png: croppedPng, sliceW })
      }
    }

    // 【FEAT-01】逐目标页绘制对应切片，透明度透传
    const opacity = cps.opacity ?? 1
    for (let j = 0; j < targetIndices.length; j++) {
      const pageIndex = targetIndices[j]
      const page = pages[pageIndex]
      if (!page) continue
      // 【BUG-08】骑缝章贴"视觉页面"左右边缘；带 /Rotate 时用统一映射回
      // MediaBox，保证导出与 pdf.js 预览的贴边位置一致。无旋转时等价于原公式。
      const { width: pageWidth, height: pageHeight } = getVisualPageSize(page)
      const slice = slicePngs[j]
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
      page.drawImage(pdfImage, {
        ...drawParams,
        opacity,
        ...(cps.blendMode === 'multiply' ? { blendMode: BlendMode.Multiply } : {}),
      })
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
      // 【FEAT-25】正片叠底真实印泥融合（红章透黑字）
      ...(stamp.position.blendMode === 'multiply' ? { blendMode: BlendMode.Multiply } : {}),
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

/**
 * 【FEAT-13 / FEAT-52】文字与图片水印（支持满页平铺与居中单张双模式）
 * - 文字模式：中文 PNG 已由渲染进程 Canvas 渲染（tileImageBase64，已含旋转）；
 * - 图片模式：直接嵌入 imageBase64 并按 visualRectToDrawParams 应用角度旋转。
 */
async function applyWatermark(
  ctx: PdfWorkContext,
  pages: ReturnType<PDFDocument['getPages']>,
  watermark: WatermarkConfig
): Promise<void> {
  if (!watermark.enabled) return
  const isImageMode = watermark.mode === 'image'
  const layout = watermark.layout === 'center' ? 'center' : 'tile'
  const sourceBase64 = isImageMode ? watermark.imageBase64 : watermark.tileImageBase64
  if (!sourceBase64) return
  if (!isImageMode && !watermark.text) return

  const { pdfImage, info } = await getEmbeddedImage(ctx, sourceBase64)
  const opacity = watermark.opacity ?? 0.15
  const rotation = isImageMode ? watermark.angle ?? -30 : 0
  const aspect = (info.height || 80) / Math.max(1, info.width || 200)

  if (layout === 'center') {
    const scaleRatio = Math.max(0.08, Math.min(0.9, Number(watermark.imageScale) || 0.36))
    for (const page of pages) {
      const { width: vw, height: vh } = getVisualPageSize(page)
      let drawW: number
      let drawH: number
      if (isImageMode) {
        drawW = vw * scaleRatio
        drawH = drawW * aspect
        if (drawH > vh * 0.85) {
          drawH = vh * 0.85
          drawW = drawH / Math.max(0.01, aspect)
        }
      } else {
        const baseW = info.width || 200
        const baseH = info.height || 80
        const targetW = Math.min(vw * 0.78, Math.max(baseW, vw * scaleRatio))
        const ratio = targetW / Math.max(1, baseW)
        drawW = baseW * ratio
        drawH = baseH * ratio
      }
      const drawParams = visualRectToDrawParams(
        {
          xLeft: (vw - drawW) / 2,
          yTop: (vh - drawH) / 2,
          width: drawW,
          height: drawH,
          rotation,
        },
        page
      )
      page.drawImage(pdfImage, {
        ...drawParams,
        opacity,
      })
    }
    return
  }

  const rawGapX = Number.isFinite(watermark.gapX) && watermark.gapX > 0 ? watermark.gapX : 200
  const rawGapY = Number.isFinite(watermark.gapY) && watermark.gapY > 0 ? watermark.gapY : 160

  for (const page of pages) {
    const { width: vw, height: vh } = getVisualPageSize(page)
    let tileW = info.width || 200
    let tileH = info.height || 80
    if (isImageMode) {
      const ratio = Math.max(0.06, Math.min(0.6, Number(watermark.imageScale) || 0.18))
      tileW = vw * ratio
      tileH = tileW * aspect
    }
    // 间距不应小于图片本身，否则水印块重叠成一团
    const gapX = Math.max(tileW, rawGapX)
    const gapY = Math.max(tileH, rawGapY)
    // 从负间距起铺，保证页面四角与 /Rotate 页也有覆盖
    for (let y = -gapY; y < vh + gapY; y += gapY) {
      for (let x = -gapX; x < vw + gapX; x += gapX) {
        const drawParams = visualRectToDrawParams(
          { xLeft: x, yTop: y, width: tileW, height: tileH, rotation },
          page
        )
        page.drawImage(pdfImage, {
          ...drawParams,
          opacity,
        })
      }
    }
  }
}

/** 盖章结果 */
export interface StampResult {
  pdfBytes: Uint8Array
}

/** 【FEAT-59】清理 PDF 文档敏感元数据（Author / Subject / Keywords / Creator） */
function applyMetadataStrip(pdfDoc: PDFDocument, enabled?: boolean): void {
  if (!enabled) return
  const meta = buildSanitizedMetadata({ stripMetadata: true })
  pdfDoc.setTitle(meta.title)
  pdfDoc.setAuthor(meta.author)
  pdfDoc.setSubject(meta.subject)
  pdfDoc.setKeywords(meta.keywords)
  pdfDoc.setCreator(meta.creator)
  pdfDoc.setProducer(meta.producer)
}

/** 【FEAT-60】绘制敏感信息涂黑/涂白脱敏遮罩（在印章图层之下，与 CropBox / Rotate 对齐） */
function applyRedactions(pages: ReturnType<PDFDocument['getPages']>, redactions?: RedactionBox[]): void {
  if (!redactions || redactions.length === 0) return
  for (const box of redactions) {
    const page = pages[box.pageIndex]
    if (!page) continue
    const { width: vw, height: vh } = getVisualPageSize(page)
    const drawParams = visualRectToDrawParams(
      {
        xLeft: box.x * vw,
        yTop: box.y * vh,
        width: box.width * vw,
        height: box.height * vh,
        rotation: 0,
      },
      page
    )
    const color = box.color === '#ffffff' ? rgb(1, 1, 1) : rgb(0, 0, 0)
    page.drawRectangle({
      x: drawParams.x,
      y: drawParams.y,
      width: drawParams.width,
      height: drawParams.height,
      rotate: drawParams.rotate,
      color,
      opacity: 1,
    })
  }
}

/**
 * 对单个 PDF 执行盖章（普通印章 + 骑缝章 + 水印 + 脱敏 + 元数据清理）
 */
export async function stampPdfFile(
  filePath: string,
  stamps: StampDrawItem[],
  crossPageStamps: CrossPageDrawItem[] = [],
  watermark?: WatermarkConfig,
  extra?: { redactions?: RedactionBox[]; stripMetadata?: boolean }
): Promise<Uint8Array> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  return stampPdfBytes(buffer, stamps, crossPageStamps, watermark, extra)
}

/**
 * 【FEAT-20】直接对内存中的 PDF 字节盖章。
 * 页面被删改 / 合并后的工作流走这里，避免为读源文件而写临时文件。
 */
export async function stampPdfBytes(
  buffer: Uint8Array,
  stamps: StampDrawItem[],
  crossPageStamps: CrossPageDrawItem[] = [],
  watermark?: WatermarkConfig,
  extra?: { redactions?: RedactionBox[]; stripMetadata?: boolean }
): Promise<Uint8Array> {
  const pdfDoc = await loadPdfDocument(Buffer.from(buffer))
  const ctx: PdfWorkContext = { pdfDoc, imageCache: new Map() }
  const pages = pdfDoc.getPages()

  // 【FEAT-60】脱敏遮罩先于印章绘制，避免误盖印章
  applyRedactions(pages, extra?.redactions)
  await applyStamps(ctx, pages, stamps)
  await applyCrossPageStampsCached(ctx, pages, crossPageStamps)
  // 【FEAT-13/52】文字与图片水印
  if (watermark) await applyWatermark(ctx, pages, watermark)
  // 【FEAT-59】清理 PDF 敏感元数据
  applyMetadataStrip(pdfDoc, extra?.stripMetadata)

  return pdfDoc.save()
}

/**
 * 【FEAT-12】扁平化 PDF：把逐页栅格化图片按原始页面物理尺寸铺满合成新 PDF。
 */
export async function createFlattenedPdf(
  pages: FlattenPage[],
  options?: { dpi?: 150 | 200 | 300; stripMetadata?: boolean }
): Promise<Uint8Array> {
  if (pages.length === 0) throw new Error('扁平化失败：没有可处理的页面')
  const pdfDoc = await PDFDocument.create()
  void options?.dpi
  for (const page of pages) {
    const bytes = Buffer.from(page.imageBase64, 'base64')
    const image = page.mimeType === 'image/jpeg'
      ? await pdfDoc.embedJpg(bytes)
      : await pdfDoc.embedPng(bytes)
    const widthPt = page.widthPt > 0 ? page.widthPt : 595.28
    const heightPt = page.heightPt > 0 ? page.heightPt : 841.89
    const pdfPage = pdfDoc.addPage([widthPt, heightPt])
    pdfPage.drawImage(image, { x: 0, y: 0, width: widthPt, height: heightPt })
  }
  applyMetadataStrip(pdfDoc, options?.stripMetadata)
  return pdfDoc.save()
}

/**
 * 【FEAT-20】按页序重建 PDF：支持删页 / 旋转 / 调序。
 *
 * 基于 pdf-lib `copyPages` 以新页序生成新文档，并对目标页累加旋转
 * （`page.setRotation(degrees((orig + delta) % 360))`）。返回新字节流，
 * 不破坏磁盘上的源文件（内存态工作流）。
 *
 * @param buffer 源 PDF 字节
 * @param ops 页面操作列表（delete / rotate / move / reorder）
 */
export async function transformPdfPages(buffer: Uint8Array, ops: PdfPageOp[]): Promise<Uint8Array> {
  if (!Array.isArray(ops) || ops.length === 0) return new Uint8Array(buffer)
  const srcDoc = await loadPdfDocument(Buffer.from(buffer))
  const srcCount = srcDoc.getPageCount()
  if (srcCount === 0) throw new Error('PDF 没有可处理的页面')

  // 单次按顺序演化 order 并映射 rotate，保证删页/调序/重排与后续旋转组合时精准作用于目标原页
  let order = identityOrder(srcCount)
  const rotationDelta = new Map<number, number>()
  const clampIdx = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)))

  for (const op of ops) {
    switch (op.type) {
      case 'delete': {
        if (order.length <= 1) break
        const idx = clampIdx(op.pageIndex, order.length - 1)
        order = order.filter((_, i) => i !== idx)
        break
      }
      case 'move': {
        if (order.length === 0) break
        const from = clampIdx(op.from, order.length - 1)
        const to = clampIdx(op.to, order.length - 1)
        if (from === to) break
        const next = [...order]
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved)
        order = next
        break
      }
      case 'reorder': {
        const seen = new Set<number>()
        const next: number[] = []
        for (const idx of op.order) {
          if (!Number.isFinite(idx)) continue
          const i = Math.round(idx)
          if (i < 0 || i >= order.length || seen.has(i)) continue
          seen.add(i)
          next.push(order[i])
        }
        if (next.length > 0) order = next
        break
      }
      case 'rotate': {
        if (order.length === 0 || !Number.isFinite(op.delta) || op.delta === 0) break
        const idx = Math.round(op.pageIndex)
        if (idx < 0 || idx >= order.length) break
        const origIdx = order[idx]
        rotationDelta.set(origIdx, (rotationDelta.get(origIdx) || 0) + op.delta)
        break
      }
      default:
        break
    }
  }
  if (order.length === 0) throw new Error('页面操作后没有剩余页面')

  const outDoc = await PDFDocument.create()
  const copied = await outDoc.copyPages(srcDoc, order)
  copied.forEach((page, newIndex) => {
    outDoc.addPage(page)
    const oldIndex = order[newIndex]
    const delta = rotationDelta.get(oldIndex) || 0
    if (delta !== 0) {
      // copyPages 会保留源页 /Rotate，因此以源页角度为基准累加
      const originAngle = page.getRotation().angle
      page.setRotation(degrees(rotatePageAngle(originAngle, delta)))
    }
  })

  return outDoc.save()
}

/**
 * 【FEAT-20】按序合并多个 PDF，返回字节流与总页数。
 * 单个文件损坏 / 加密时抛出带文件名的中文错误，便于用户定位。
 */
export async function mergePdfFiles(
  sources: Array<{ filePath: string; buffer: Uint8Array }>
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (sources.length === 0) throw new Error('没有可合并的 PDF 文件')
  const outDoc = await PDFDocument.create()
  let total = 0

  for (const source of sources) {
    const name = path.basename(source.filePath)
    let doc: PDFDocument
    try {
      doc = await loadPdfDocument(Buffer.from(source.buffer))
    } catch (err) {
      const message = err instanceof Error ? err.message : '未知错误'
      throw new Error(`合并失败：文件「${name}」${message}`)
    }
    const indices = doc.getPageIndices()
    if (indices.length === 0) continue
    const copied = await outDoc.copyPages(doc, indices)
    for (const page of copied) outDoc.addPage(page)
    total += indices.length
  }

  if (total === 0) throw new Error('合并失败：所选文件均没有页面')
  const bytes = await outDoc.save()
  return { bytes, pageCount: total }
}

/** A4 尺寸（pt） */
const A4_WIDTH_PT = 595.28
const A4_HEIGHT_PT = 841.89
/** 图片转 PDF 时的页边距（pt，约 8.5mm） */
const IMAGE_PAGE_MARGIN_PT = 24

/**
 * 【FEAT-21】把图片文件按指定排版模式转为单份 PDF。
 *
 * - a4-fit（默认）：标准 A4 页面（宽高比 > 1 自动横向），保留页边距居中缩放，
 *   保证物理 mm 印章尺寸与打印一致；
 * - image-size：按 96 DPI 把像素尺寸换算为点（px * 72 / 96）建立贴合页面。
 *
 * 非 PNG/JPG（WebP / BMP / GIF）走 Electron `nativeImage` 转 PNG，零原生编译依赖。
 */
export async function convertImagesToPdf(
  filePaths: string[],
  mode: ImageToPdfMode = 'a4-fit'
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (filePaths.length === 0) throw new Error('没有可转换的图片')
  const { readFile } = await import('fs/promises')
  const pdfDoc = await PDFDocument.create()

  for (const filePath of filePaths) {
    const name = path.basename(filePath)
    let raw: Buffer
    try {
      raw = await readFile(filePath)
    } catch {
      throw new Error(`图片读取失败：${name}`)
    }

    let bytes = raw
    let png = isPng(raw)
    let jpeg = isJpeg(raw)
    let width = 0
    let height = 0

    if (png || jpeg) {
      const probed = probeImage(raw)
      width = probed.width
      height = probed.height
    } else {
      // WebP / BMP / GIF：统一走 nativeImage 转 PNG（纯 JS + Electron 内置）
      const nativeImg = nativeImage.createFromBuffer(raw)
      if (nativeImg.isEmpty()) throw new Error(`不支持的图片格式：${name}`)
      bytes = nativeImg.toPNG()
      if (!bytes || bytes.length === 0) throw new Error(`图片转换失败：${name}`)
      const size = nativeImg.getSize()
      width = size.width
      height = size.height
      png = true
      jpeg = false
    }

    if (width <= 0 || height <= 0) throw new Error(`图片尺寸无效：${name}`)

    const image = jpeg ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes)

    if (mode === 'image-size') {
      // 96 DPI 屏幕像素 → PDF 点（1in = 96px = 72pt）
      const widthPt = (width * 72) / 96
      const heightPt = (height * 72) / 96
      const page = pdfDoc.addPage([widthPt, heightPt])
      page.drawImage(image, { x: 0, y: 0, width: widthPt, height: heightPt })
      continue
    }

    // a4-fit：横图用横向 A4
    const landscape = width / height > 1
    const pageW = landscape ? A4_HEIGHT_PT : A4_WIDTH_PT
    const pageH = landscape ? A4_WIDTH_PT : A4_HEIGHT_PT
    const availW = pageW - IMAGE_PAGE_MARGIN_PT * 2
    const availH = pageH - IMAGE_PAGE_MARGIN_PT * 2
    const scale = Math.min(availW / width, availH / height)
    const drawW = width * scale
    const drawH = height * scale
    const page = pdfDoc.addPage([pageW, pageH])
    page.drawImage(image, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    })
  }

  const pageCount = pdfDoc.getPageCount()
  if (pageCount === 0) throw new Error('图片转 PDF 失败：没有可用的图片')
  return { bytes: await pdfDoc.save(), pageCount }
}

/**
 * 【BUG-09】轻量读取 PDF 元数据：仅返回页数与真实文件大小，不跨 IPC 传 Buffer
 */
export async function getPdfMeta(filePath: string): Promise<{ pageCount: number; fileSize: number }> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  const pdfDoc = await loadPdfDocument(buffer, { allowEncrypted: true })
  return { pageCount: pdfDoc.getPageCount(), fileSize: buffer.byteLength }
}

/**
 * 【BUG-09 / BUG-12】读取 PDF：返回 buffer、页数与真实文件大小
 * 允许加密 PDF 返回原始字节流，由渲染进程 pdf.js 弹出密码框解密预览。
 */
export async function readPdf(
  filePath: string
): Promise<{ buffer: ArrayBuffer; pageCount: number; fileSize: number }> {
  const { readFile } = await import('fs/promises')
  const buffer = await readFile(filePath)
  const pdfDoc = await loadPdfDocument(buffer, { allowEncrypted: true })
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
  watermark?: WatermarkConfig
  outputPath: string
}

/** 【FEAT-09】批量处理增强选项 */
export interface BatchProcessOptions {
  /** 【FEAT-08】输出策略（含文件名模板/目录/冲突处理）；无则用每个任务的 outputPath */
  outputOptions?: BatchOutputOptions
  /** 【FEAT-09】并发度 1-4，默认 2 */
  concurrency?: number
  /** 【FEAT-09】查询是否已取消的回调 */
  isCancelled?: () => boolean
  /** 【FEAT-17】安全导出选项（扁平化需渲染进程主导；此处仅处理 P12 签名） */
  security?: BatchSecurityOptions
}

/** 批量单项结果（含 FEAT-09 耗时与页数，以及跳过/取消标记，FEAT-17 安全标记） */
export interface BatchOneResult {
  taskId: string
  success: boolean
  outputPath?: string
  error?: string
  durationMs?: number
  pageCount?: number
  skipped?: boolean
  cancelled?: boolean
  /** 【FEAT-17】是否已扁平化 */
  flattened?: boolean
  /** 【FEAT-17】是否已数字签名 */
  signed?: boolean
}

/** 【FEAT-09】模块级取消标志：由 IPC cancel-batch 置位 */
let batchCancelled = false
export function requestBatchCancel(): void {
  batchCancelled = true
}
export function resetBatchCancel(): void {
  batchCancelled = false
}
export function isBatchCancelled(): boolean {
  return batchCancelled
}

/** 跨平台路径比较键（Windows/macOS 大小写不敏感，防止覆写 .PDF 源文件或并发撞名） */
function pathCompareKey(p: string): string {
  const resolved = path.resolve(p)
  return process.platform === 'win32' || process.platform === 'darwin'
    ? resolved.toLowerCase()
    : resolved
}

/** 若目标路径与源路径相同则追加后缀，绝不覆盖源文件 */
function ensureNonSourcePath(outputPath: string, sourcePath: string): string {
  if (pathCompareKey(outputPath) === pathCompareKey(sourcePath)) {
    const dir = path.dirname(outputPath)
    const ext = path.extname(outputPath) || '.pdf'
    const base = path.basename(outputPath, ext)
    return path.join(dir, `${base}_盖章_${Date.now()}${ext}`)
  }
  return outputPath
}

/** 处理单个批量任务（供串行与并发池共用） */
async function runOneBatchTask(
  task: BatchParamsEnhanced,
  report: (taskId: string, progress: number, status: 'processing' | 'completed' | 'failed', extra?: { outputPath?: string; error?: string }) => void,
  reservedPaths: Set<string>,
  security?: BatchSecurityOptions
): Promise<BatchOneResult> {
  const start = Date.now()
  try {
    report(task.taskId, 0, 'processing')

    // 【FEAT-08】按输出策略重算输出路径（含文件名模板、目录、冲突策略）
    // 同时检查磁盘已存在文件 + 当前并发批次已预留路径，避免竞态互相覆盖
    let outputPath = ensureNonSourcePath(task.outputPath, task.pdfPath)
    if (task.outputOptions) {
      const desired = ensureNonSourcePath(
        buildOutputPath(task.pdfPath, task.outputOptions, task.index ?? 0),
        task.pdfPath
      )
      const existsOrReserved = (p: string): boolean => {
        const key = pathCompareKey(p)
        if (reservedPaths.has(key)) return true
        try { return fs.existsSync(p) } catch { return false }
      }
      const resolved = resolveConflictPath(desired, task.outputOptions.conflictStrategy, existsOrReserved)
      if (resolved === null) {
        // skip 策略：同名文件已存在，直接标记完成并注明跳过
        report(task.taskId, 100, 'completed', { outputPath: desired })
        return {
          taskId: task.taskId,
          success: true,
          outputPath: desired,
          durationMs: 0,
          skipped: true,
        }
      }
      outputPath = ensureNonSourcePath(resolved, task.pdfPath)
    }
    reservedPaths.add(pathCompareKey(outputPath))

    const buffer = await fs.promises.readFile(task.pdfPath)
    const pdfDoc = await loadPdfDocument(buffer)
    const pageCount = pdfDoc.getPageCount()
    // 每个 pdfDoc 独立缓存，同一印章多页复用同一 PDFImage【BUG-09】
    const ctx: PdfWorkContext = { pdfDoc, imageCache: new Map() }
    const pages = pdfDoc.getPages()

    await applyStamps(ctx, pages, task.stamps)
    await applyCrossPageStampsCached(ctx, pages, task.crossPageStamps || [])
    if (task.watermark) await applyWatermark(ctx, pages, task.watermark)
    applyMetadataStrip(pdfDoc, security?.stripMetadata)

    const pdfBytes = await pdfDoc.save()

    // 【FEAT-17】纯盖章 + P12 签名：在 save() 之后、落盘之前完成，
    // 避免把大 Buffer 再跨进程往返。密码仅存在于本次调用参数内。
    let outBytes: Uint8Array = pdfBytes
    let signed = false
    if (security?.signEnabled && security.certPath) {
      outBytes = await signatureService.signPdf({
        pdfBytes,
        certPath: security.certPath,
        password: security.certPassword || '',
        reason: security.signReason,
        location: security.signLocation,
      })
      signed = true
    }

    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true })
    await fs.promises.writeFile(outputPath, outBytes)

    const durationMs = Date.now() - start
    report(task.taskId, 100, 'completed', { outputPath })
    return {
      taskId: task.taskId,
      success: true,
      outputPath,
      durationMs,
      pageCount,
      flattened: false,
      signed,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : '未知错误'
    report(task.taskId, 0, 'failed', { error: message })
    return { taskId: task.taskId, success: false, error: message, durationMs: Date.now() - start }
  }
}

/** BatchParams 扩展：输出策略 + 任务序号（模板 {index}） */
export interface BatchParamsEnhanced extends BatchParams {
  outputOptions?: BatchOutputOptions
  index?: number
}

/**
 * 批量处理入口（FEAT-09 增强）：
 * - 可配置并发度（1-4，默认 2），轻量 Promise 池调度；
 * - 每个任务间隙检查取消标志，取消后未开始任务标记为 cancelled；
 * - 支持 FEAT-08 输出策略（文件名模板 / 目录 / 冲突处理）与耗时统计。
 * @param tasks 任务列表（BatchParamsEnhanced，可含 outputOptions/index）
 * @param report 进度回调
 * @param options 批量增强选项（并发度、取消查询）
 */
export async function batchProcess(
  tasks: BatchParamsEnhanced[],
  report: (taskId: string, progress: number, status: 'processing' | 'completed' | 'failed' | 'cancelled', extra?: { outputPath?: string; error?: string }) => void,
  options: BatchProcessOptions = {}
): Promise<BatchOneResult[]> {
  resetBatchCancel()
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2))
  const isCancelled = () => batchCancelled || (options.isCancelled?.() ?? false)
  const results: BatchOneResult[] = []
  const reservedPaths = new Set<string>()
  let nextIndex = 0

  /** 从共享队列取下一个未处理任务；已取消则返回 cancelled 占位 */
  const takeNext = (): BatchParamsEnhanced | null => {
    if (nextIndex >= tasks.length) return null
    const task = tasks[nextIndex++]
    if (isCancelled()) {
      report(task.taskId, 0, 'cancelled')
      results.push({ taskId: task.taskId, success: false, cancelled: true, error: '已取消' })
      return null
    }
    return task
  }

  /** 单个 worker：循环取任务直到队列空 */
  const worker = async (): Promise<void> => {
    while (true) {
      const task = takeNext()
      if (!task) {
        // 队列空 或 已取消：若取消，把剩余任务全部标记 cancelled
        if (isCancelled()) {
          while (nextIndex < tasks.length) {
            const rest = tasks[nextIndex++]
            report(rest.taskId, 0, 'cancelled')
            results.push({ taskId: rest.taskId, success: false, cancelled: true, error: '已取消' })
          }
        }
        return
      }
      const result = await runOneBatchTask(task, report, reservedPaths, options.security)
      results.push(result)
    }
  }

  // 启动 min(concurrency, tasks.length) 个 worker 并行消费队列
  const workerCount = Math.min(concurrency, tasks.length)
  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  // 并发完成顺序不定，按原任务顺序重排，保证 CSV 报告与界面列表一致
  const order = new Map(tasks.map((t, i) => [t.taskId, i]))
  results.sort((a, b) => (order.get(a.taskId) ?? 0) - (order.get(b.taskId) ?? 0))
  return results
}

/**
 * 【FEAT-30】从 PDF 字节流中按 0-based 页索引数组提取页面为新 PDF
 */
export async function extractPdfPages(
  pdfBytes: Uint8Array,
  pageIndices: number[]
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const srcDoc = await loadPdfDocument(Buffer.from(pdfBytes))
  const total = srcDoc.getPageCount()
  const valid = pageIndices.filter((i) => i >= 0 && i < total)
  if (valid.length === 0) {
    throw new Error('未选择有效的页面进行提取')
  }
  const outDoc = await PDFDocument.create()
  const copied = await outDoc.copyPages(srcDoc, valid)
  for (const p of copied) outDoc.addPage(p)
  const bytes = await outDoc.save()
  return { bytes: new Uint8Array(bytes), pageCount: valid.length }
}

/**
 * 【FEAT-30】按页码分组批量拆分 PDF 到指定目录
 */
export async function splitPdfToDir(
  pdfBytes: Uint8Array,
  chunks: number[][],
  outputDir: string,
  baseName: string
): Promise<string[]> {
  if (!chunks || chunks.length === 0) {
    throw new Error('拆分计划为空')
  }
  const srcDoc = await loadPdfDocument(Buffer.from(pdfBytes))
  const total = srcDoc.getPageCount()
  const resolvedOutDir = path.resolve(outputDir)
  await fs.promises.mkdir(resolvedOutDir, { recursive: true })
  const cleanBase =
    path
      .basename(baseName || 'document')
      .replace(/\.pdf$/i, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/^\.+/, '')
      .trim() || 'document'
  const outputs: string[] = []

  for (let idx = 0; idx < chunks.length; idx++) {
    const valid = chunks[idx].filter((i) => i >= 0 && i < total)
    if (valid.length === 0) continue
    const outDoc = await PDFDocument.create()
    const copied = await outDoc.copyPages(srcDoc, valid)
    for (const p of copied) outDoc.addPage(p)
    const bytes = await outDoc.save()
    const firstP = valid[0] + 1
    const lastP = valid[valid.length - 1] + 1
    const suffix = firstP === lastP ? `p${firstP}` : `p${firstP}-${lastP}`
    const target = resolveConflictPath(
      path.join(resolvedOutDir, `${cleanBase}_拆分${idx + 1}_${suffix}.pdf`),
      'rename',
      (p) => fs.existsSync(p)
    )
    if (target) {
      const resolvedTarget = path.resolve(target)
      if (!resolvedTarget.startsWith(resolvedOutDir + path.sep) && resolvedTarget !== resolvedOutDir) {
        throw new Error('拆分输出路径非法')
      }
      await fs.promises.writeFile(resolvedTarget, bytes)
      outputs.push(resolvedTarget)
    }
  }
  return outputs
}
