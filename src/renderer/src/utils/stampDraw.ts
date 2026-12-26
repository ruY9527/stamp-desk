/**
 * 【FEAT-06】电子印章生成器（纯 Canvas 2D，600×600 透明背景）
 *
 * 支持圆形公章 / 椭圆章 / 方形法人章，中文文字由浏览器字体直接绘制，
 * 输出 dataURL 为透明 PNG 后可存入印章库或盖章（不经 pdf-lib 默认字体，中文兼容）。
 */

export type StampShape = 'circle' | 'ellipse' | 'square'

export interface StampDrawOptions {
  shape: StampShape
  /** 主标题（公司全称），沿弧线排列 */
  title: string
  /** 副标题（如"合同专用章"），水平排列在中心下方 */
  subtitle: string
  /** 防伪编码/税号，沿下弧排列 */
  code: string
  /** 中心是否绘制五角星 */
  star: boolean
  /** 印章颜色，默认中国红 #c8102e */
  color: string
  /** 做旧噪点强度 0-1，0 关闭 */
  distress: number
  /** 双环边框 */
  doubleRing: boolean
}

export const DEFAULT_STAMP_DRAW_OPTIONS: StampDrawOptions = {
  shape: 'circle',
  title: '示例有限公司',
  subtitle: '合同专用章',
  code: '91310000XXXXXXXXXX',
  star: true,
  color: '#c8102e',
  distress: 0.25,
  doubleRing: true,
}

const CANVAS_SIZE = 600
const CENTER = CANVAS_SIZE / 2

/**
 * 绘制沿圆弧或椭圆弧排列的文字。
 * 中文逐字放置，按椭圆参数角与切线方向旋转：
 * - 上半弧（默认 bottomArc=false）：字底朝中心，直立朝外
 * - 下半弧（bottomArc=true）：字顶朝中心，正向可读不倒立
 */
function drawArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number,
  startAngle: number,
  endAngle: number,
  fontSize: number,
  bottomArc = false
) {
  const chars = Array.from(text)
  if (chars.length === 0) return
  ctx.save()
  ctx.font = `bold ${fontSize}px "Noto Serif CJK SC", "SimSun", serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const angleStep = chars.length > 1 ? (endAngle - startAngle) / (chars.length - 1) : 0
  chars.forEach((ch, i) => {
    const angle = chars.length === 1 ? (startAngle + endAngle) / 2 : startAngle + angleStep * i
    const x = centerX + Math.cos(angle) * radiusX
    const y = centerY + Math.sin(angle) * radiusY
    // 椭圆切线方向 (-rx*sin(t), ry*cos(t))，顺时针上弧切线为正方向，下弧反向以保持字正向可读
    const tx = -radiusX * Math.sin(angle)
    const ty = radiusY * Math.cos(angle)
    const tangentAngle = Math.atan2(ty, tx)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(bottomArc ? tangentAngle + Math.PI : tangentAngle)
    ctx.fillText(ch, 0, 0)
    ctx.restore()
  })
  ctx.restore()
}

/** 绘制中心五角星 */
function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number) {
  const inner = outer * 0.382
  ctx.save()
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const x = cx + Math.cos(angle) * r
    const y = cy + Math.sin(angle) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/**
 * 生成印章透明 PNG 的 dataURL。
 */
export function generateStampDataUrl(options: StampDrawOptions): string {
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_SIZE
  canvas.height = CANVAS_SIZE
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE)
  ctx.fillStyle = options.color
  ctx.strokeStyle = options.color

  if (options.shape === 'circle' || options.shape === 'ellipse') {
    const isCircle = options.shape === 'circle'
    const rx = isCircle ? 250 : 270
    const ry = isCircle ? 250 : 200
    ctx.lineWidth = 14
    ctx.beginPath()
    ctx.ellipse(CENTER, CENTER, rx, ry, 0, 0, Math.PI * 2)
    ctx.stroke()
    if (options.doubleRing) {
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.ellipse(CENTER, CENTER, rx - 18, ry - 18, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
    // 上方弧形公司名（按椭圆/圆各自 rx/ry 分布）
    drawArcText(ctx, options.title, CENTER, CENTER, rx - 58, ry - 54, -Math.PI * 0.85, -Math.PI * 0.15, isCircle ? 42 : 36)
    if (options.star) drawStar(ctx, CENTER, isCircle ? CENTER + 10 : CENTER, isCircle ? 55 : 44)
    // 副标题（水平，椭圆章适度上移避免与底部防伪码重叠）
    if (options.subtitle) {
      ctx.font = `bold ${isCircle ? 40 : 34}px "Noto Serif CJK SC", "SimSun", serif`
      ctx.textAlign = 'center'
      ctx.fillText(options.subtitle, CENTER, CENTER + (isCircle ? 110 : 78))
    }
    // 底部防伪编码沿下弧（bottomArc=true 保证正向可读不倒立）
    if (options.code) {
      drawArcText(
        ctx,
        options.code,
        CENTER,
        CENTER,
        rx - 52,
        ry - 46,
        Math.PI * 0.78,
        Math.PI * 0.22,
        isCircle ? 26 : 22,
        true
      )
    }
  } else {
    // 方形法人章：圆角方框 + 竖排姓名
    const side = 460
    const x = CENTER - side / 2
    const y = CENTER - side / 2
    ctx.lineWidth = 14
    ctx.beginPath()
    ctx.roundRect(x, y, side, side, 24)
    ctx.stroke()
    if (options.doubleRing) {
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.roundRect(x + 18, y + 18, side - 36, side - 36, 16)
      ctx.stroke()
    }
    // 2×2 竖排姓名（田字格风格）
    const name = options.title || '张三'
    const chars = Array.from(name).slice(0, 4)
    const layout = chars.length <= 2 ? [...chars, '之', '印'] : chars.length === 3 ? [...chars, '印'] : chars
    ctx.font = 'bold 150px "Noto Serif CJK SC", "SimSun", serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // 传统竖排印章读序：右上 → 右下 → 左上 → 左下（如「张三之印」右列「张三」左列「之印」）
    const positions = [
      [CENTER + 100, CENTER - 100],
      [CENTER + 100, CENTER + 100],
      [CENTER - 100, CENTER - 100],
      [CENTER - 100, CENTER + 100],
    ]
    layout.slice(0, 4).forEach((ch, i) => ctx.fillText(ch, positions[i][0], positions[i][1]))
  }

  // 做旧噪点：确定性伪随机，轻微挖空像素模拟印泥不均
  if (options.distress > 0) {
    const image = ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)
    const data = image.data
    let seed = 20261207
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280
      return seed / 233280
    }
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0 && rand() < options.distress * 0.35) data[i] = Math.floor(data[i] * 0.35)
    }
    ctx.putImageData(image, 0, 0)
  }

  return canvas.toDataURL('image/png')
}
