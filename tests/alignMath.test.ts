import { describe, it, expect } from 'vitest'
import { alignStamps, distributeStamps } from '../src/core/alignMath'

describe('alignMath (FEAT-25)', () => {
  const boxes = [
    { id: 'a', x: 0.1, y: 0.2, width: 0.1, height: 0.1 },
    { id: 'b', x: 0.5, y: 0.4, width: 0.2, height: 0.1 },
    { id: 'c', x: 0.3, y: 0.7, width: 0.1, height: 0.2 },
  ]

  it('选中不足 2 枚时不移动', () => {
    expect(alignStamps([boxes[0]], 'left')).toEqual({})
  })

  it('左对齐 / 右对齐 / 顶对齐 / 底对齐计算准确', () => {
    const left = alignStamps(boxes, 'left')
    expect(left.a.x).toBeCloseTo(0.1)
    expect(left.b.x).toBeCloseTo(0.1)
    expect(left.c.x).toBeCloseTo(0.1)

    const right = alignStamps(boxes, 'right')
    // maxRight = 0.5 + 0.2 = 0.7
    expect(right.a.x).toBeCloseTo(0.6)
    expect(right.b.x).toBeCloseTo(0.5)
    expect(right.c.x).toBeCloseTo(0.6)

    const top = alignStamps(boxes, 'top')
    expect(top.a.y).toBeCloseTo(0.2)
    expect(top.c.y).toBeCloseTo(0.2)

    const bottom = alignStamps(boxes, 'bottom')
    // maxBottom = 0.7 + 0.2 = 0.9
    expect(bottom.a.y).toBeCloseTo(0.8)
    expect(bottom.c.y).toBeCloseTo(0.7)
  })

  it('锁定元素跳过移动', () => {
    const withLocked = [
      { id: 'a', x: 0.1, y: 0.2, width: 0.1, height: 0.1, locked: true },
      { id: 'b', x: 0.5, y: 0.4, width: 0.1, height: 0.1 },
    ]
    const moved = alignStamps(withLocked, 'left')
    expect(moved.a).toBeUndefined()
    expect(moved.b.x).toBeCloseTo(0.1)
  })

  it('水平与垂直等距分布保持首尾不动并均分间距', () => {
    const row = [
      { id: '1', x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
      { id: '2', x: 0.25, y: 0.1, width: 0.1, height: 0.1 },
      { id: '3', x: 0.7, y: 0.1, width: 0.1, height: 0.1 },
    ]
    // totalSpan = 0.8 - 0.1 = 0.7; sumWidth = 0.3; gap = 0.2; mid.x = 0.1 + 0.1 + 0.2 = 0.4
    const res = distributeStamps(row, 'horizontal')
    expect(res['1']).toBeUndefined()
    expect(res['3']).toBeUndefined()
    expect(res['2'].x).toBeCloseTo(0.4)
  })
})
