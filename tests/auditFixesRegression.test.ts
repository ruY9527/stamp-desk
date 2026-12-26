import { describe, it, expect, vi } from 'vitest'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import forge from 'node-forge'
import { PDFDocument, degrees } from 'pdf-lib'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  nativeImage: {},
}))

vi.mock('../src/main/services/auditService', () => ({
  findAuditBySha256: vi.fn(async () => null),
}))

import { encodeQrMatrix } from '../src/core/qrEncoder'
import { resolveQrTemplate, checkQrContentDensity } from '../src/core/qrTemplate'
import { applyPageOps, remapStampsAfterPageOps } from '../src/core/pageOrder'
import { parsePageSelection } from '../src/core/pdfSplit'
import { findTabByPath, cloneStampForPaste } from '../src/core/docTabs'
import { buildSharedTemplatePackage, parseSharedTemplatePackage } from '../src/core/templateShare'
import { translate } from '../src/core/i18n'
import { parseSemver, compareSemver } from '../src/core/semver'
import { parseFixedDate } from '../src/core/dynamicStamp'
import { parseCliArgs } from '../src/core/cliArgs'
import { normalizePathForCompare, shouldProcessWatchFile } from '../src/core/watchRules'
import { buildOutputPath } from '../src/core/batchOutput'
import { renderNamePattern } from '../src/core/pdfMath'
import { validateSecurityPolicy } from '../src/core/pdfSecurity'
import { isValidAuditRecord, buildAuditCsv } from '../src/core/auditExport'
import { evaluateVerifyStatus } from '../src/core/verifyStatus'
import {
  generateSelfSignedCert,
  verifyCert,
  signPdf,
  verifyPdfSignatures,
} from '../src/main/services/signatureService'
import { transformPdfPages, stampPdfBytes } from '../src/main/services/pdfService'

/** 1x1 红色 PNG 的 base64（用于 PDF 绘制集成测试） */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/** 计算 ISO/IEC 18004 Format Info 的 BCH(15,5) 校验余数，合法格式信息余数必为 0 */
function formatBchRemainder(masked15: number): number {
  let rem = masked15 ^ 0x5412
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10)
  }
  return rem
}

describe('QR 编码器与防伪码模板回归验证', () => {
  it('Format Info 严格符合 ISO/IEC 18004 双副本位置、暗模块与 BCH 校验', () => {
    const cases: Array<{ text: string; ec: 'L' | 'M' | 'Q' | 'H'; ecBits: number }> = [
      { text: 'https://stampdesk.app', ec: 'L', ecBits: 0b01 },
      { text: 'https://stampdesk.app/verify?id=42', ec: 'M', ecBits: 0b00 },
      { text: '合同防伪核验：2026-12-25', ec: 'Q', ecBits: 0b11 },
      { text: 'STAMP-DESK-HIGH-EC-TEST', ec: 'H', ecBits: 0b10 },
    ]

    for (const c of cases) {
      const m = encodeQrMatrix(c.text, c.ec)
      const n = m.length
      // 固定暗模块 (n - 8, 8)
      expect(m[n - 8][8]).toBe(true)

      const copy1Coords: Array<[number, number]> = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
      ]
      const copy2Coords: Array<[number, number]> = [
        [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
        [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1],
      ]

      let bits1 = 0
      let bits2 = 0
      for (let i = 0; i < 15; i++) {
        bits1 = (bits1 << 1) | (m[copy1Coords[i][0]][copy1Coords[i][1]] ? 1 : 0)
        bits2 = (bits2 << 1) | (m[copy2Coords[i][0]][copy2Coords[i][1]] ? 1 : 0)
      }
      expect(bits1).toBe(bits2)
      expect(formatBchRemainder(bits1)).toBe(0)
      const unmasked = bits1 ^ 0x5412
      expect((unmasked >> 13) & 0b11).toBe(c.ecBits)
    }
  })

  it('Version 7+ 二维码正确绘制位于第 6 行/第 6 列的对齐图形', () => {
    // 115 字节 @ M -> Version 7 (45x45)，对齐中心为 [6, 22, 38]
    const m7 = encodeQrMatrix('A'.repeat(115), 'M')
    expect(m7.length).toBe(45)
    for (const [cr, cc] of [
      [6, 22],
      [22, 6],
      [22, 22],
      [38, 38],
    ]) {
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const expected = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          expect(m7[cr + dr][cc + dc]).toBe(expected)
        }
      }
    }

    // 130 字节 @ M -> Version 8 (49x49)，对齐中心为 [6, 24, 42]
    const m8 = encodeQrMatrix('A'.repeat(130), 'M')
    expect(m8.length).toBe(49)
    for (const [cr, cc] of [
      [6, 24],
      [24, 6],
      [24, 24],
      [42, 42],
    ]) {
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const expected = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
          expect(m8[cr + dr][cc + dc]).toBe(expected)
        }
      }
    }
  })

  it('checkQrContentDensity 按真实纠错等级容量分级，resolveQrTemplate 防止二次插值', () => {
    // H 级 V14 上限为 194 字节
    expect(checkQrContentDensity('x'.repeat(200), 'H').level).toBe('overflow')
    expect(checkQrContentDensity('x'.repeat(200), 'L').level).toBe('ok')

    const out = resolveQrTemplate(
      'F={fileName}|D={date}',
      { serialPrefix: 'S-', serialStart: 1, serialPadLength: 3 },
      {
        fileName: '合同_{date}_{serial}.pdf',
        sha256: '0123456789abcdef',
        pageCount: 2,
        indexOffset: 0,
        date: new Date(2026, 11, 25),
      }
    )
    expect(out).toBe('F=合同_{date}_{serial}.pdf|D=2026-12-25')
  })
})

describe('Core 纯逻辑回归验证', () => {
  it('applyPageOps 组合 delete + reorder 保留正确原页索引', () => {
    // 初始 [0, 1, 2, 3]，先删 index=1 -> [0, 2, 3]，再重排 [2, 0, 1] -> [3, 0, 2]
    const result = applyPageOps(4, [
      { type: 'delete', pageIndex: 1 },
      { type: 'reorder', order: [2, 0, 1] },
    ])
    expect(result).toEqual([3, 0, 2])
  })

  it('remapStampsAfterPageOps 同页混合规则逐章迁移且锚点页被删时保留全局规则', () => {
    const stampsByPage = {
      0: [
        {
          id: 'exact-0',
          position: { pageIndex: 0 },
          pageRule: { type: 'exact' as const, pageIndex: 0 },
        },
        {
          id: 'all-0',
          position: { pageIndex: 0 },
          pageRule: { type: 'all' as const },
        },
      ],
      1: [
        {
          id: 'exact-1',
          position: { pageIndex: 1 },
          pageRule: { type: 'exact' as const, pageIndex: 1 },
        },
      ],
    }
    // 删除原第 0 页，原第 1 页变为新第 0 页
    const remapped = remapStampsAfterPageOps(stampsByPage, [{ type: 'delete', pageIndex: 0 }], 2)
    const page0Ids = (remapped[0] ?? []).map((s) => s.id)
    expect(page0Ids).not.toContain('exact-0')
    expect(page0Ids).toContain('all-0')
    expect(page0Ids).toContain('exact-1')
  })

  it('parsePageSelection 拒绝空端点、多连字符与完全越界范围', () => {
    expect(parsePageSelection('-3', 5)).toEqual([])
    expect(parsePageSelection('5-', 5)).toEqual([])
    expect(parsePageSelection('-', 5)).toEqual([])
    expect(parsePageSelection('1-3-5', 5)).toEqual([])
    expect(parsePageSelection('10-20', 5)).toEqual([])
    expect(parsePageSelection('0-0', 5)).toEqual([])
    expect(parsePageSelection('2-4', 5)).toEqual([1, 2, 3])
  })

  it('docTabs: findTabByPath 归一化斜杠，cloneStampForPaste 深拷贝并同步 exact pageRule', () => {
    const tabs = [{ id: 't1', filePath: 'D:\\docs\\contract.pdf', fileName: 'contract.pdf' }]
    expect(findTabByPath(tabs, 'D:/docs/contract.pdf')?.id).toBe('t1')

    const src = {
      id: 'old',
      position: { id: 'old', pageIndex: 0 },
      pageRule: { type: 'exact' as const, pageIndex: 0 },
    }
    const cloned = cloneStampForPaste(src, 3, () => 'new-id')
    expect(cloned.id).toBe('new-id')
    expect(cloned.position).toEqual({ id: 'new-id', pageIndex: 3 })
    expect(cloned.pageRule).toEqual({ type: 'exact', pageIndex: 3 })
    expect(cloned.pageRule).not.toBe(src.pageRule)
  })

  it('templateShare 保留 dynamicSpec、剥离 PIN 哈希并校验版本与 ID', () => {
    const template = {
      id: 'tpl-1',
      name: '动态日期模板',
      stamps: [{ stampConfigId: 's1', x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0, opacity: 1 }],
    }
    const stamp = {
      id: 's1',
      name: '日期章',
      imageBase64: 'AAAA',
      defaultWidth: 100,
      defaultHeight: 100,
      pinHash: 'secret-hash',
      pinSalt: 'secret-salt',
      dynamicSpec: { kind: 'date' as const, format: 'YYYY-MM-DD', color: '#dc2626', style: 'plain' as const },
    }
    const pkg = buildSharedTemplatePackage(template, [stamp], { includeStamps: true })
    expect(pkg.stamps).toHaveLength(1)
    expect(pkg.stamps[0].dynamicSpec).toEqual(stamp.dynamicSpec)
    expect((pkg.stamps[0] as unknown as Record<string, unknown>).pinHash).toBeUndefined()

    // 注入非法 pinHash 并在导入时验证被剥离
    const polluted = JSON.parse(JSON.stringify(pkg))
    polluted.stamps[0].pinHash = 'injected'
    const parsed = parseSharedTemplatePackage(JSON.stringify(polluted))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect((parsed.data.stamps[0] as unknown as Record<string, unknown>).pinHash).toBeUndefined()
      expect(parsed.data.stamps[0].dynamicSpec).toEqual(stamp.dynamicSpec)
    }

    // 拒绝未来不兼容版本与缺 ID 模板
    const badVer = parseSharedTemplatePackage(JSON.stringify({ ...pkg, version: 99 }))
    expect(badVer.ok).toBe(false)
    const noId = parseSharedTemplatePackage(JSON.stringify({ ...pkg, template: { ...pkg.template, id: '' } }))
    expect(noId.ok).toBe(false)
  })

  it('i18n.translate 单次替换避免 $& 与变量间二次插值', () => {
    const out = translate('zh-CN', 'tab.closeConfirmMessage', { fileName: '$&{count}.pdf', count: 9 })
    expect(out).toContain('$&{count}.pdf')
    expect(out).toContain('9')
  })

  it('semver 拒绝非法尾缀并按 SemVer 2.0.0 数值比较 prerelease', () => {
    expect(parseSemver('1.2.3abc')).toBeNull()
    expect(parseSemver('1.2.3+build.1')?.patch).toBe(3)
    expect(compareSemver('1.3.0-beta.10', '1.3.0-beta.2')).toBeGreaterThan(0)
    expect(compareSemver('1.3.0-alpha.1', '1.3.0-alpha.beta')).toBeLessThan(0)
  })

  it('parseFixedDate 拒绝日历溢出日期', () => {
    expect(parseFixedDate('2026-02-31')).toBeNull()
    expect(parseFixedDate('2026-02-29')).toBeNull()
    expect(parseFixedDate('2024-02-29')).not.toBeNull()
  })

  it('cliArgs 处理参数顺序、未知参数与缺值防吞并', () => {
    const ver = parseCliArgs(['StampDesk', '--version', '--json'])
    expect(ver.mode).toBe('version')
    expect(ver.json).toBe(true)

    const unknownBeforeCli = parseCliArgs([
      'StampDesk', '--bogus', '--cli', '-i', 'a.pdf', '-t', 'T', '-o', 'b.pdf',
    ])
    expect(unknownBeforeCli.mode).toBe('error')

    const missingVal = parseCliArgs(['StampDesk', '--cli', '--input', '--template', 'T', '-o', 'b.pdf'])
    expect(missingVal.mode).toBe('error')
  })

  it('watchRules / batchOutput / pdfMath / pdfSecurity / auditExport / verifyStatus 边界条件', () => {
    expect(normalizePathForCompare('/')).toBe('/')
    expect(
      buildOutputPath('/report.pdf', { namePattern: '{name}_out', conflictStrategy: 'rename' }, 1)
    ).toBe('/report_out.pdf')
    expect(shouldProcessWatchFile('a.pdf', { includePattern: ' , ， ' })).toBe(true)

    expect(
      renderNamePattern('{name}_{date}', {
        name: 'A_{date}',
        date: '2026-12-25',
        time: '120000',
        index: 1,
      })
    ).toBe('A_{date}_2026-12-25')

    expect(validateSecurityPolicy({ flatten: true, flattenDpi: 0 as never }).ok).toBe(false)

    expect(
      isValidAuditRecord({
        id: '1',
        timestamp: NaN,
        source: 'single',
        sourceFileName: 'a.pdf',
        status: 'success',
      })
    ).toBe(false)

    const csv = buildAuditCsv([
      {
        id: '1',
        timestamp: Date.now(),
        source: 'cli',
        sourceFileName: 'a.pdf',
        sourceFilePath: '/a.pdf',
        outputPath: '/b.pdf',
        pageCount: 1,
        stampNames: null as unknown as string[],
        flattened: false,
        signed: false,
        watermarked: false,
        status: 'success',
      },
    ])
    expect(csv).toContain('命令行 CLI')

    // 多签：早期签名未覆盖全文但最新签名覆盖全文时应判定 verified 而非 warning
    expect(
      evaluateVerifyStatus(
        [
          {
            signerCN: 'A',
            issuerCN: 'CA',
            validFrom: '2025-01-01T00:00:00.000Z',
            validTo: '2030-01-01T00:00:00.000Z',
            isSelfSigned: false,
            certNotExpired: true,
            integrityValid: true,
            coversWholeDocument: false,
          },
          {
            signerCN: 'B',
            issuerCN: 'CA',
            validFrom: '2025-01-01T00:00:00.000Z',
            validTo: '2030-01-01T00:00:00.000Z',
            isSelfSigned: false,
            certNotExpired: true,
            integrityValid: true,
            coversWholeDocument: true,
          },
        ],
        []
      ).overallStatus
    ).toBe('verified')
  })
})

describe('数字签名与 PDF 服务集成回归验证', () => {
  it('中文主体自签名证书可正常生成、签章、验签并拦截伪造 digest 篡改', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stampdesk-sig-'))
    const certPath = path.join(tmpDir, 'cn-test.p12')
    const pdfPath = path.join(tmpDir, 'signed.pdf')
    const forgedPath = path.join(tmpDir, 'forged.pdf')
    const tamperedPath = path.join(tmpDir, 'tampered.pdf')

    try {
      const p12Buf = await generateSelfSignedCert({
        commonName: '张三科技有限公司',
        organization: '测试集团',
        organizationalUnit: '法务部',
        validYears: 1,
        keySize: 2048,
        password: 'pw-cn-123',
      })
      await fs.writeFile(certPath, p12Buf)

      const info = await verifyCert(certPath, 'pw-cn-123')
      expect(info.subjectCN).toBe('张三科技有限公司')
      expect(info.issuerCN).toBe('张三科技有限公司')

      const doc = await PDFDocument.create()
      const page = doc.addPage([400, 400])
      page.drawText('Original Contract Content 1000', { x: 40, y: 300 })
      const unsignedBytes = await doc.save()

      const signedBytes = await signPdf({
        pdfBytes: unsignedBytes,
        certPath,
        password: 'pw-cn-123',
      })
      await fs.writeFile(pdfPath, signedBytes)

      // 1. 合法签名验签通过（自签名证书综合状态为 warning，integrityValid 为 true），且中文 Reason 正确解码
      const okReport = await verifyPdfSignatures(pdfPath)
      expect(okReport.overallStatus).toBe('warning')
      expect(okReport.signatures).toHaveLength(1)
      expect(okReport.signatures[0].integrityValid).toBe(true)
      expect(okReport.signatures[0].signerCN).toBe('张三科技有限公司')
      expect(okReport.signatures[0].isSelfSigned).toBe(true)
      expect(okReport.signatures[0].reason).toBe('StampDesk 电子盖章')

      // 2. 直接篡改 PDF 正文 -> 被 digest 校验捕获
      const tampered = Buffer.from(signedBytes)
      const needle = Buffer.from('1000')
      const pos = tampered.indexOf(needle)
      if (pos >= 0) {
        tampered[pos] = '9'.charCodeAt(0)
      } else {
        tampered[10] ^= 0xff
      }
      await fs.writeFile(tamperedPath, tampered)
      const tamperedReport = await verifyPdfSignatures(tamperedPath)
      expect(tamperedReport.overallStatus).toBe('tampered')
      expect(tamperedReport.signatures[0].integrityValid).toBe(false)

      // 3. 篡改正文并同时伪造 PKCS#7 内 messageDigest -> 被非对称公钥验签捕获
      const forged = Buffer.from(tampered)
      const brMatch = Buffer.from(signedBytes)
        .toString('latin1')
        .match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/)
      expect(brMatch).not.toBeNull()
      const br = [Number(brMatch![1]), Number(brMatch![2]), Number(brMatch![3]), Number(brMatch![4])]
      const signedSlice = Buffer.concat([
        forged.subarray(br[0], br[0] + br[1]),
        forged.subarray(br[2], br[2] + br[3]),
      ])
      const oldSlice = Buffer.concat([
        Buffer.from(signedBytes).subarray(br[0], br[0] + br[1]),
        Buffer.from(signedBytes).subarray(br[2], br[2] + br[3]),
      ])
      const oldHashHex = forge.md.sha256.create().update(oldSlice.toString('binary')).digest().toHex()
      const newHashHex = forge.md.sha256.create().update(signedSlice.toString('binary')).digest().toHex()
      const contentsArea = forged.subarray(br[0] + br[1], br[2]).toString('latin1')
      const idxLower = contentsArea.toLowerCase().indexOf(oldHashHex.toLowerCase())
      expect(idxLower).toBeGreaterThan(-1)
      const replacedArea =
        contentsArea.slice(0, idxLower) + newHashHex + contentsArea.slice(idxLower + oldHashHex.length)
      Buffer.from(replacedArea, 'latin1').copy(forged, br[0] + br[1])
      await fs.writeFile(forgedPath, forged)

      const forgedReport = await verifyPdfSignatures(forgedPath)
      expect(forgedReport.overallStatus).toBe('tampered')
      expect(forgedReport.signatures[0].integrityValid).toBe(false)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }, 15000)

  it('pdfService 正确按序执行 delete + rotate + reorder 且支持 CropBox 旋转页盖章', async () => {
    const doc = await PDFDocument.create()
    const p0 = doc.addPage([600, 800])
    p0.setCropBox(50, 100, 300, 400)
    p0.setRotation(degrees(90))
    const p1 = doc.addPage([500, 500])
    p1.setRotation(degrees(0))
    const p2 = doc.addPage([200, 300])
    p2.setRotation(degrees(180))
    const bytes = await doc.save()

    // 在带非零 CropBox + 90° 旋转页上盖章，确保正常写出合法 PDF
    const stamped = await stampPdfBytes(bytes, [
      {
        imageBase64: TINY_PNG_BASE64,
        position: {
          pageIndex: 0,
          x: 0.5,
          y: 0.5,
          width: 0.2,
          height: 0.2,
          rotation: 0,
          opacity: 0.9,
        },
      },
    ])
    expect(stamped.byteLength).toBeGreaterThan(bytes.byteLength)

    // 删除第 1 页 -> 剩 [p0, p2] -> 旋转当前第 1 页(原 p2) +90° -> 倒序 [原 p2, 原 p0]
    const outBytes = await transformPdfPages(bytes, [
      { type: 'delete', pageIndex: 1 },
      { type: 'rotate', pageIndex: 1, delta: 90 },
      { type: 'reorder', order: [1, 0] },
    ])
    const outDoc = await PDFDocument.load(outBytes)
    expect(outDoc.getPageCount()).toBe(2)
    // 新第 0 页是原 p2（200x300），原旋转 180° + 90° = 270°
    expect(outDoc.getPage(0).getSize()).toEqual({ width: 200, height: 300 })
    expect(outDoc.getPage(0).getRotation().angle).toBe(270)
    // 新第 1 页是原 p0（600x800），保持 90°
    expect(outDoc.getPage(1).getSize()).toEqual({ width: 600, height: 800 })
    expect(outDoc.getPage(1).getRotation().angle).toBe(90)
  })
})
