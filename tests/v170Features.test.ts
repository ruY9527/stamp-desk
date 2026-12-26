import { describe, it, expect, vi, beforeEach } from 'vitest'
import os from 'os'
import { PDFDocument, degrees } from 'pdf-lib'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  nativeImage: {},
}))

import { buildSanitizedMetadata } from '../src/core/pdfMetadata'
import {
  buildStampGroupFromSelection,
  getStampGroupBounds,
  expandStampGroupToPage,
} from '../src/core/stampGroup'
import {
  sha256Hex,
  GENESIS_PREV_HASH,
  computeAuditEntryHash,
  verifyAuditChain,
  summarizeAuditRecords,
} from '../src/core/auditChain'
import type { AuditRecord } from '../src/core/auditExport'
import { parseCliArgs } from '../src/core/cliArgs'
import { stampPdfBytes } from '../src/main/services/pdfService'
import { useStampStore } from '../src/renderer/src/stores/useStampStore'

describe('v1.7.0 FEAT-59 / FEAT-60：敏感元数据清理与涂黑脱敏遮罩', () => {
  it('buildSanitizedMetadata 返回脱敏元数据，stampPdfBytes 清理原文档 Author/Subject/Creator', async () => {
    const clean = buildSanitizedMetadata({ stripMetadata: true, customTitle: '对外合同' })
    expect(clean.author).toBe('')
    expect(clean.producer).toBe('StampDesk')
    expect(clean.title).toBe('对外合同')

    const doc = await PDFDocument.create()
    const page = doc.addPage([595, 842])
    page.setRotation(degrees(90))
    doc.setAuthor('内部员工张三')
    doc.setSubject('机密底稿')
    doc.setCreator('Internal ERP v2')
    const base = await doc.save()

    const out = await stampPdfBytes(base, [], [], undefined, {
      stripMetadata: true,
      redactions: [
        { id: 'r1', pageIndex: 0, x: 0.1, y: 0.2, width: 0.3, height: 0.05, color: '#000000' },
        { id: 'r2', pageIndex: 0, x: 0.5, y: 0.5, width: 0.2, height: 0.04, color: '#ffffff' },
      ],
    })
    const loaded = await PDFDocument.load(out, { updateMetadata: false })
    expect(loaded.getAuthor() || '').toBe('')
    expect(loaded.getSubject() || '').toBe('')
    expect(loaded.getCreator()).toBe('StampDesk')
    expect(loaded.getProducer()).toBe('StampDesk')
  })

  it('CLI 正确解析 --strip-metadata 参数', () => {
    const parsed = parseCliArgs([
      'StampDesk',
      '--cli',
      '--strip-metadata',
      '-i',
      'in.pdf',
      '-t',
      'tpl1',
      '-o',
      'out.pdf',
    ])
    expect(parsed.mode).toBe('run')
    expect(parsed.stripMetadata).toBe(true)
  })
})

describe('v1.7.0 FEAT-61：印章组合预设（落款套件）', () => {
  it('多选印章构建组合并在目标页边缘自动整体钳制保持相对几何', () => {
    const group = buildStampGroupFromSelection('g1', '合同三件套', [
      {
        stampConfigId: 'seal',
        position: { x: 0.6, y: 0.7, width: 0.15, height: 0.15, rotation: 0, opacity: 1 },
      },
      {
        stampConfigId: 'date',
        position: { x: 0.62, y: 0.86, width: 0.12, height: 0.04, rotation: 0, opacity: 0.9 },
      },
    ])
    expect(group).not.toBeNull()
    const bounds = getStampGroupBounds(group!)
    expect(bounds.width).toBeCloseTo(0.15, 4)
    expect(bounds.height).toBeCloseTo(0.2, 4)

    // 锚点给在极右下角 (0.95, 0.95) -> 整体向左上方回退，成员相对间距保持不变
    const placed = expandStampGroupToPage(group!, 2, { x: 0.95, y: 0.95 })
    expect(placed).toHaveLength(2)
    expect(placed[0].position.pageIndex).toBe(2)
    expect(placed[1].position.x - placed[0].position.x).toBeCloseTo(0.02, 4)
    expect(placed[1].position.y - placed[0].position.y).toBeCloseTo(0.16, 4)
    expect(placed[1].position.y + placed[1].position.height).toBeLessThanOrEqual(1.0001)
  })
})

describe('v1.7.0 FEAT-64：防篡改链式审计台账与用印统计', () => {
  const makeRec = (id: string, ts: number, source: AuditRecord['source'], stamps: string[]): AuditRecord => ({
    id,
    timestamp: ts,
    source,
    sourceFileName: `${id}.pdf`,
    sourceFilePath: `/docs/${id}.pdf`,
    outputPath: `/out/${id}.pdf`,
    pageCount: 2,
    stampNames: stamps,
    status: 'success',
  })

  it('内建纯 JS SHA-256 严格符合 FIPS 180-4 标准向量', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })

  it('verifyAuditChain 兼容历史旧记录并能精准检出篡改与删行断链', () => {
    const legacy = makeRec('old', 1000, 'single', ['旧公章'])
    const r1Base = makeRec('r1', 2000, 'single', ['合同章'])
    const r1: AuditRecord = {
      ...r1Base,
      prevHash: GENESIS_PREV_HASH,
      entryHash: computeAuditEntryHash(r1Base, GENESIS_PREV_HASH),
    }
    const r2Base = makeRec('r2', 3000, 'batch', ['合同章', '日期章'])
    const r2: AuditRecord = {
      ...r2Base,
      prevHash: r1.entryHash,
      entryHash: computeAuditEntryHash(r2Base, r1.entryHash!),
    }
    const r3Base = makeRec('r3', 4000, 'cli', ['财务章'])
    const r3: AuditRecord = {
      ...r3Base,
      prevHash: r2.entryHash,
      entryHash: computeAuditEntryHash(r3Base, r2.entryHash!),
    }

    // 1. 合法链路（含历史无哈希旧记录）
    const ok = verifyAuditChain([r3, legacy, r1, r2])
    expect(ok.intact).toBe(true)
    expect(ok.checkedCount).toBe(3)
    expect(ok.legacyCount).toBe(1)

    // 2. 篡改 r2 文件名 -> r2 哈希不匹配
    const tamperedR2 = { ...r2, sourceFileName: 'forged.pdf' }
    const bad1 = verifyAuditChain([r1, tamperedR2, r3])
    expect(bad1.intact).toBe(false)
    expect(bad1.brokenIds).toContain('r2')

    // 3. 删除中间记录 r2 -> r3 的 prevHash 与 r1.entryHash 断链
    const bad2 = verifyAuditChain([r1, r3])
    expect(bad2.intact).toBe(false)
    expect(bad2.brokenIds).toContain('r3')
  })

  it('summarizeAuditRecords 按时间窗口聚合来源分布与高频印章 Top 5', () => {
    const now = 1_800_000_000_000
    const records: AuditRecord[] = [
      makeRec('a', now - 1_000, 'single', ['公章', '日期章']),
      makeRec('b', now - 2_000, 'batch', ['公章']),
      { ...makeRec('c', now - 3_000, 'cli', ['财务章']), status: 'failed' },
      makeRec('old', now - 60 * 86_400_000, 'watch', ['过期章']),
    ]
    const stats = summarizeAuditRecords(records, 30, now)
    expect(stats.total).toBe(3)
    expect(stats.successCount).toBe(2)
    expect(stats.failedCount).toBe(1)
    expect(stats.bySource).toEqual({ single: 1, batch: 1, watch: 0, cli: 1 })
    expect(stats.topStamps[0]).toEqual({ name: '公章', count: 2 })
  })
})

describe('v1.7.0 Store 涂黑脱敏撤销/重做与多标签隔离', () => {
  beforeEach(() => {
    useStampStore.getState().resetWorkspace()
  })

  it('涂黑脱敏框支持撤销/重做并按标签页独立隔离', () => {
    useStampStore.getState().openDocumentTab(
      { filePath: '/p1.pdf', fileName: 'p1.pdf', pageCount: 1, fileSize: 100 },
      new ArrayBuffer(8)
    )
    const tab1 = useStampStore.getState().activeTabId!
    useStampStore.getState().addRedaction({
      pageIndex: 0,
      x: 0.1,
      y: 0.1,
      width: 0.2,
      height: 0.05,
      color: '#000000',
    })
    expect(useStampStore.getState().redactions).toHaveLength(1)

    useStampStore.getState().undo()
    expect(useStampStore.getState().redactions).toHaveLength(0)

    useStampStore.getState().redo()
    expect(useStampStore.getState().redactions).toHaveLength(1)

    useStampStore.getState().openDocumentTab(
      { filePath: '/p2.pdf', fileName: 'p2.pdf', pageCount: 1, fileSize: 100 },
      new ArrayBuffer(8)
    )
    expect(useStampStore.getState().redactions).toHaveLength(0)

    useStampStore.getState().switchTab(tab1)
    expect(useStampStore.getState().redactions).toHaveLength(1)
  })
})
