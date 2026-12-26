import { describe, it, expect, beforeEach } from 'vitest'
import { useStampStore } from '../src/renderer/src/stores/useStampStore'
import type { StampConfig } from '../src/types'

const SAMPLE_STAMP: StampConfig = {
  id: 'stamp-1',
  name: '测试公章',
  imageBase64: 'AAAA',
  mimeType: 'image/png',
  defaultWidth: 100,
  defaultHeight: 100,
}

const PIN_STAMP: StampConfig = {
  id: 'stamp-pin',
  name: '加密公章',
  imageBase64: 'BBBB',
  mimeType: 'image/png',
  defaultWidth: 100,
  defaultHeight: 100,
  pinHash: 'deadbeef',
  pinSalt: 'salt1234',
}

describe('v1.6.0 FEAT-58：Zustand Store 核心工作流回归测试', () => {
  beforeEach(() => {
    useStampStore.getState().resetWorkspace()
    useStampStore.getState().setStampConfigs([SAMPLE_STAMP, PIN_STAMP])
    useStampStore.getState().lockAllStamps()
  })

  it('多标签页隔离文档印章、切换与关闭后状态保持一致', () => {
    const store = useStampStore.getState()
    store.openDocumentTab(
      { filePath: '/a.pdf', fileName: 'a.pdf', pageCount: 2, fileSize: 100 },
      new ArrayBuffer(8)
    )
    const idA = useStampStore.getState().activeTabId!
    expect(idA).toBeTruthy()
    useStampStore.getState().placeStamp(0, {
      stampConfigId: 'stamp-1',
      position: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0, pageIndex: 0, opacity: 1 },
    })
    expect(useStampStore.getState().pageStamps[0]).toHaveLength(1)

    useStampStore.getState().openDocumentTab(
      { filePath: '/b.pdf', fileName: 'b.pdf', pageCount: 3, fileSize: 200 },
      new ArrayBuffer(16)
    )
    const idB = useStampStore.getState().activeTabId!
    expect(idB).toBeTruthy()
    expect(idB).not.toBe(idA)
    expect(useStampStore.getState().pageStamps[0] || []).toHaveLength(0)

    useStampStore.getState().switchTab(idA)
    expect(useStampStore.getState().pdfFile?.fileName).toBe('a.pdf')
    expect(useStampStore.getState().pageStamps[0]).toHaveLength(1)

    useStampStore.getState().closeTab(idA)
    expect(useStampStore.getState().activeTabId).toBe(idB)
    expect(useStampStore.getState().pdfFile?.fileName).toBe('b.pdf')
  })

  it('撤销与重做准确还原印章位置变更', () => {
    useStampStore.getState().openDocumentTab(
      { filePath: '/doc.pdf', fileName: 'doc.pdf', pageCount: 1, fileSize: 100 },
      new ArrayBuffer(8)
    )
    useStampStore.getState().placeStamp(0, {
      stampConfigId: 'stamp-1',
      position: { x: 0.1, y: 0.1, width: 0.2, height: 0.2, rotation: 0, pageIndex: 0, opacity: 1 },
    })
    const placedId = useStampStore.getState().pageStamps[0][0].id
    useStampStore.getState().selectPlacedStamp(placedId)
    useStampStore.getState().updateSelectedStamp({ x: 0.5 })
    expect(useStampStore.getState().pageStamps[0][0].position.x).toBe(0.5)

    useStampStore.getState().undo()
    expect(useStampStore.getState().pageStamps[0][0].position.x).toBe(0.1)

    useStampStore.getState().redo()
    expect(useStampStore.getState().pageStamps[0][0].position.x).toBe(0.5)
  })

  it('受 PIN 保护印章未解锁时禁止粘贴，解锁后允许使用', () => {
    useStampStore.getState().openDocumentTab(
      { filePath: '/pin.pdf', fileName: 'pin.pdf', pageCount: 1, fileSize: 100 },
      new ArrayBuffer(8)
    )
    // 先解锁放置并复制
    useStampStore.getState().unlockStamp('stamp-pin')
    useStampStore.getState().placeStamp(0, {
      stampConfigId: 'stamp-pin',
      position: { x: 0.2, y: 0.2, width: 0.2, height: 0.2, rotation: 0, pageIndex: 0, opacity: 1 },
    })
    const placedId = useStampStore.getState().pageStamps[0][0].id
    useStampStore.getState().selectPlacedStamp(placedId)
    useStampStore.getState().copySelectedStamp()

    // 重新锁定后会自动清空含该印章的剪贴板并拒绝粘贴
    useStampStore.getState().lockStamp('stamp-pin')
    expect(useStampStore.getState().clipboard).toBeNull()
    useStampStore.getState().pasteStamp()
    expect(useStampStore.getState().pageStamps[0]).toHaveLength(1)

    // 再次解锁后允许复制与粘贴
    useStampStore.getState().unlockStamp('stamp-pin')
    useStampStore.getState().selectPlacedStamp(placedId)
    useStampStore.getState().copySelectedStamp()
    useStampStore.getState().pasteStamp()
    expect(useStampStore.getState().pageStamps[0]).toHaveLength(2)
  })
})
