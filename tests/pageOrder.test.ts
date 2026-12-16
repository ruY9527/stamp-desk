/**
 * FEAT-24 单测：页面操作与印章页码重映射（FEAT-20）
 */
import { describe, it, expect } from 'vitest'
import {
  identityOrder,
  applyPageOps,
  buildPageIndexMap,
  remapStampsAfterPageOps,
  remapPageRange,
  normalizeRotation,
  rotatePageAngle,
} from '../src/core/pageOrder'

/** 测试用最小印章结构（与 PageStamp 结构兼容） */
interface FakeStamp {
  id: string
  position: { pageIndex: number; x: number; y: number }
  pageRule?: { type: string; pageIndex?: number }
}

/** 构造「每页一枚章」的布局 */
function layout(pageCount: number): Record<number, FakeStamp[]> {
  const out: Record<number, FakeStamp[]> = {}
  for (let i = 0; i < pageCount; i++) {
    out[i] = [
      { id: `s${i}`, position: { pageIndex: i, x: 0.1, y: 0.1 } },
    ]
  }
  return out
}

describe('applyPageOps 页序变换', () => {
  it('identityOrder 生成 0..n-1', () => {
    expect(identityOrder(3)).toEqual([0, 1, 2])
    expect(identityOrder(0)).toEqual([])
  })

  it('删除第 2 页（index 1）', () => {
    expect(applyPageOps(4, [{ type: 'delete', pageIndex: 1 }])).toEqual([0, 2, 3])
  })

  it('仅剩 1 页时删除被忽略', () => {
    expect(applyPageOps(1, [{ type: 'delete', pageIndex: 0 }])).toEqual([0])
  })

  it('上移 / 下移：move 到目标位置', () => {
    expect(applyPageOps(4, [{ type: 'move', from: 2, to: 1 }])).toEqual([0, 2, 1, 3])
    expect(applyPageOps(4, [{ type: 'move', from: 0, to: 3 }])).toEqual([1, 2, 3, 0])
  })

  it('同位置移动不改变页序', () => {
    expect(applyPageOps(3, [{ type: 'move', from: 1, to: 1 }])).toEqual([0, 1, 2])
  })

  it('任意重排 reorder 过滤越界与重复', () => {
    expect(applyPageOps(4, [{ type: 'reorder', order: [3, 1, 99, 1, 0] }])).toEqual([3, 1, 0])
  })

  it('多次操作按顺序累积', () => {
    const ops = [
      { type: 'delete' as const, pageIndex: 3 },
      { type: 'move' as const, from: 0, to: 2 },
    ]
    expect(applyPageOps(4, ops)).toEqual([1, 2, 0])
  })

  it('rotate 不改变页序', () => {
    expect(applyPageOps(3, [{ type: 'rotate', pageIndex: 0, delta: 90 }])).toEqual([0, 1, 2])
  })
})

describe('remapStampsAfterPageOps 印章迁移', () => {
  it('删除第 2 页后，原第 3 页印章移动到新的第 2 页', () => {
    const result = remapStampsAfterPageOps(layout(3), [{ type: 'delete', pageIndex: 1 }], 3)
    expect(Object.keys(result).sort()).toEqual(['0', '1'])
    expect(result[0][0].position.pageIndex).toBe(0)
    expect(result[1][0].id).toBe('s2')
    expect(result[1][0].position.pageIndex).toBe(1)
  })

  it('被删页上的印章被移除', () => {
    const result = remapStampsAfterPageOps(layout(3), [{ type: 'delete', pageIndex: 0 }], 3)
    expect(Object.keys(result).sort()).toEqual(['0', '1'])
    // 原第 2/3 页移动到第 1/2 页，原第 1 页（s0）被删除
    const ids = Object.values(result).flat().map((s) => s.id)
    expect(ids).toEqual(['s1', 's2'])
  })

  it('上移一页后印章跟随页码变化', () => {
    const result = remapStampsAfterPageOps(
      layout(3),
      [{ type: 'move', from: 2, to: 0 }],
      3
    )
    // 新页序 [2,0,1]：原第 3 页印章到第 1 页
    expect(result[0][0].id).toBe('s2')
    expect(result[0][0].position.pageIndex).toBe(0)
    expect(result[1][0].id).toBe('s0')
    expect(result[2][0].id).toBe('s1')
  })

  it('同一页多枚印章按顺序保留', () => {
    const source: Record<number, FakeStamp[]> = {
      0: [
        { id: 'a', position: { pageIndex: 0, x: 0.1, y: 0.1 } },
        { id: 'b', position: { pageIndex: 0, x: 0.5, y: 0.5 } },
      ],
    }
    const result = remapStampsAfterPageOps(source, [{ type: 'delete', pageIndex: 1 }], 2)
    expect(result[0].map((s) => s.id)).toEqual(['a', 'b'])
  })

  it('exact 规则的印章同步迁移规则页码', () => {
    const source: Record<number, FakeStamp[]> = {
      2: [{ id: 'r', position: { pageIndex: 2, x: 0, y: 0 }, pageRule: { type: 'exact', pageIndex: 2 } }],
    }
    const result = remapStampsAfterPageOps(source, [{ type: 'delete', pageIndex: 0 }], 3)
    expect(result[1][0].pageRule).toEqual({ type: 'exact', pageIndex: 1 })
    expect(result[1][0].position.pageIndex).toBe(1)
  })

  it('规则所在页被删除时，该印章丢弃', () => {
    const source: Record<number, FakeStamp[]> = {
      0: [{ id: 'r', position: { pageIndex: 0, x: 0, y: 0 }, pageRule: { type: 'exact', pageIndex: 0 } }],
    }
    const result = remapStampsAfterPageOps(source, [{ type: 'delete', pageIndex: 0 }], 2)
    expect(Object.keys(result)).toEqual([])
  })

  it('非 exact 规则（all/odd）保持规则不变', () => {
    const source: Record<number, FakeStamp[]> = {
      0: [{ id: 'all', position: { pageIndex: 0, x: 0, y: 0 }, pageRule: { type: 'all' } }],
    }
    const result = remapStampsAfterPageOps(source, [{ type: 'move', from: 1, to: 0 }], 2)
    // 新页序 [1,0]：原第 1 页的印章落到新第 2 页，规则不变
    expect(result[1][0].pageRule).toEqual({ type: 'all' })
    expect(result[1][0].position.pageIndex).toBe(1)
  })

  it('空布局返回空对象', () => {
    expect(remapStampsAfterPageOps({}, [{ type: 'delete', pageIndex: 0 }], 2)).toEqual({})
  })
})

describe('buildPageIndexMap', () => {
  it('旧页码 → 新页码', () => {
    const map = buildPageIndexMap([2, 0, 1])
    expect(map.get(2)).toBe(0)
    expect(map.get(0)).toBe(1)
    expect(map.get(1)).toBe(2)
  })
})

describe('remapPageRange 骑缝章范围夹取', () => {
  it('页数减少时夹取到合法范围', () => {
    expect(remapPageRange(0, 9, 10, 3)).toEqual({ startPage: 0, endPage: 2 })
  })

  it('start > end 收敛为单页', () => {
    expect(remapPageRange(5, 2, 6, 3)).toEqual({ startPage: 2, endPage: 2 })
  })

  it('未设置范围时保持 undefined', () => {
    expect(remapPageRange(undefined, undefined, 3, 3)).toEqual({
      startPage: undefined,
      endPage: undefined,
    })
  })

  it('新页数为 0 时全部清空', () => {
    expect(remapPageRange(0, 1, 2, 0)).toEqual({ startPage: undefined, endPage: undefined })
  })
})

describe('旋转角度工具', () => {
  it('normalizeRotation 归一化到 [0,360)', () => {
    expect(normalizeRotation(90)).toBe(90)
    expect(normalizeRotation(-90)).toBe(270)
    expect(normalizeRotation(450)).toBe(90)
    expect(normalizeRotation(0)).toBe(0)
  })

  it('rotatePageAngle 累加并归一化', () => {
    expect(rotatePageAngle(0, 90)).toBe(90)
    expect(rotatePageAngle(270, 90)).toBe(0)
    expect(rotatePageAngle(90, -90)).toBe(0)
  })
})
