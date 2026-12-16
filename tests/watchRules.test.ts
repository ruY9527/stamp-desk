/**
 * FEAT-24 单测：热文件夹多规则纯函数（FEAT-22）
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WATCH_NAME_PATTERN,
  DEFAULT_WATCH_CONFLICT_STRATEGY,
  makeWatchRuleId,
  defaultWatchRuleName,
  normalizeWatchRule,
  migrateLegacyWatchConfig,
  normalizePathForCompare,
  validateWatchRules,
  findWatchDirConflict,
  countEnabledRules,
} from '../src/core/watchRules'
import type { WatchRuleLike } from '../src/core/watchRules'

function makeRule(overrides: Partial<WatchRuleLike> = {}): WatchRuleLike {
  return {
    id: 'rule_1',
    name: '规则一',
    enabled: true,
    watchDir: 'D:/watch/in',
    outputDir: 'D:/watch/out',
    templateId: 'tpl_1',
    ...overrides,
  }
}

describe('makeWatchRuleId / defaultWatchRuleName', () => {
  it('ID 以 rule_ 开头且带随机后缀，重复调用不碰撞', () => {
    const a = makeWatchRuleId(1000)
    const b = makeWatchRuleId(1000)
    expect(a.startsWith('rule_1000_')).toBe(true)
    expect(a).not.toBe(b)
  })

  it('规则名取目录末段 + 「自动盖章」', () => {
    expect(defaultWatchRuleName('D:/watch/in')).toBe('in 自动盖章')
    expect(defaultWatchRuleName('D:\\watch\\合同\\')).toBe('合同 自动盖章')
  })

  it('空目录回退为「热文件夹规则」', () => {
    expect(defaultWatchRuleName('')).toBe('热文件夹规则')
  })
})

describe('normalizeWatchRule 可选字段补默认值', () => {
  it('缺省名字 / 输出模板 / 冲突策略被补全', () => {
    const r = normalizeWatchRule({ ...makeRule(), name: '   ', namePattern: undefined })
    expect(r.name).toBe('in 自动盖章')
    expect(r.namePattern).toBe(DEFAULT_WATCH_NAME_PATTERN)
    expect(r.conflictStrategy).toBe(DEFAULT_WATCH_CONFLICT_STRATEGY)
    expect(r.enabled).toBe(true)
    expect(r.moveToProcessed).toBe(false)
  })

  it('已有值保持不变', () => {
    const r = normalizeWatchRule(
      makeRule({ name: '月度合同', namePattern: '{name}-{date}', conflictStrategy: 'overwrite', enabled: false })
    )
    expect(r.name).toBe('月度合同')
    expect(r.namePattern).toBe('{name}-{date}')
    expect(r.conflictStrategy).toBe('overwrite')
    expect(r.enabled).toBe(false)
  })

  it('namePattern 全空白视为未设置', () => {
    expect(normalizeWatchRule(makeRule({ namePattern: '   ' })).namePattern).toBe(DEFAULT_WATCH_NAME_PATTERN)
  })

  it('不改变入参对象', () => {
    const input = makeRule({ name: '' })
    normalizeWatchRule(input)
    expect(input.name).toBe('')
    expect(input.namePattern).toBeUndefined()
  })
})

describe('normalizePathForCompare 路径归一化', () => {
  it('统一分隔符并去掉尾部分隔符', () => {
    expect(normalizePathForCompare('D:\\watch\\in\\')).toBe('d:/watch/in')
    expect(normalizePathForCompare('D:/watch/in//')).toBe('d:/watch/in')
  })

  it('Windows 盘符路径忽略大小写', () => {
    expect(normalizePathForCompare('D:/Watch/In')).toBe(normalizePathForCompare('d:/watch/in'))
  })

  it('非盘符路径（UNC / 相对）保留大小写', () => {
    expect(normalizePathForCompare('/home/Watch')).toBe('/home/Watch')
  })

  it('空值安全', () => {
    expect(normalizePathForCompare('')).toBe('')
    expect(normalizePathForCompare(undefined as unknown as string)).toBe('')
  })
})

describe('migrateLegacyWatchConfig 旧配置迁移', () => {
  const legacy = {
    watchDir: 'D:/watch/in',
    outputDir: 'D:/watch/out',
    templateId: 'tpl_legacy',
    moveToProcessed: true,
  }

  it('旧配置转成 1 条启用规则', () => {
    const rule = migrateLegacyWatchConfig(legacy, [], 2026)
    expect(rule).not.toBeNull()
    expect(rule!.id.startsWith('rule_2026_')).toBe(true)
    expect(rule!.enabled).toBe(true)
    expect(rule!.watchDir).toBe('D:/watch/in')
    expect(rule!.outputDir).toBe('D:/watch/out')
    expect(rule!.templateId).toBe('tpl_legacy')
    expect(rule!.moveToProcessed).toBe(true)
    expect(rule!.namePattern).toBe(DEFAULT_WATCH_NAME_PATTERN)
    expect(rule!.conflictStrategy).toBe(DEFAULT_WATCH_CONFLICT_STRATEGY)
  })

  it('旧配置为空 / 缺关键字段时返回 null', () => {
    expect(migrateLegacyWatchConfig(null)).toBeNull()
    expect(migrateLegacyWatchConfig(undefined)).toBeNull()
    expect(migrateLegacyWatchConfig({ ...legacy, watchDir: '' })).toBeNull()
    expect(migrateLegacyWatchConfig({ ...legacy, templateId: '' })).toBeNull()
  })

  it('outputDir 缺失时回退到监控目录', () => {
    const rule = migrateLegacyWatchConfig({ ...legacy, outputDir: '' })
    expect(rule!.outputDir).toBe('D:/watch/in')
  })

  it('已存在同目录规则时不重复迁移（含大小写/分隔符差异）', () => {
    const existing = [makeRule({ id: 'exist', watchDir: 'd:\\watch\\in\\' })]
    expect(migrateLegacyWatchConfig(legacy, existing)).toBeNull()
  })

  it('不同目录仍可迁移', () => {
    const existing = [makeRule({ id: 'other', watchDir: 'D:/watch/other' })]
    expect(migrateLegacyWatchConfig(legacy, existing)).not.toBeNull()
  })
})

describe('validateWatchRules 规则集合校验', () => {
  it('完整规则通过', () => {
    expect(validateWatchRules([makeRule()])).toEqual({ ok: true, errors: [] })
  })

  it('必填字段缺失逐条报错', () => {
    const r = validateWatchRules([makeRule({ watchDir: '', outputDir: '', templateId: '' })])
    expect(r.ok).toBe(false)
    expect(r.errors).toHaveLength(3)
    expect(r.errors.some((e) => e.includes('监控目录'))).toBe(true)
    expect(r.errors.some((e) => e.includes('输出目录'))).toBe(true)
    expect(r.errors.some((e) => e.includes('未绑定模板'))).toBe(true)
  })

  it('同一目录被两条启用规则监控时报冲突', () => {
    const r = validateWatchRules([
      makeRule({ id: 'a', name: '规则A', watchDir: 'D:/watch/in' }),
      makeRule({ id: 'b', name: '规则B', watchDir: 'd:\\watch\\in\\' }),
    ])
    expect(r.ok).toBe(false)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toContain('规则A')
    expect(r.errors[0]).toContain('规则B')
  })

  it('未启用规则不参与目录冲突判定，但仍校验必填', () => {
    const ok = validateWatchRules([
      makeRule({ id: 'a', name: '规则A', watchDir: 'D:/watch/in' }),
      makeRule({ id: 'b', name: '规则B', watchDir: 'D:/watch/in', enabled: false }),
    ])
    expect(ok.ok).toBe(true)

    const bad = validateWatchRules([makeRule({ name: '停用', enabled: false, templateId: '' })])
    expect(bad.ok).toBe(false)
    expect(bad.errors[0]).toContain('停用')
  })

  it('不同目录共存不报错', () => {
    expect(
      validateWatchRules([
        makeRule({ id: 'a', watchDir: 'D:/watch/a' }),
        makeRule({ id: 'b', watchDir: 'D:/watch/b' }),
      ]).ok
    ).toBe(true)
  })

  it('空数组通过', () => {
    expect(validateWatchRules([])).toEqual({ ok: true, errors: [] })
  })
})

describe('findWatchDirConflict 目录冲突查找', () => {
  const rules = [
    makeRule({ id: 'a', name: '规则A', watchDir: 'D:/watch/in' }),
    makeRule({ id: 'b', name: '规则B', watchDir: 'D:/watch/in2', enabled: false }),
  ]

  it('命中启用且非自身的规则', () => {
    const hit = findWatchDirConflict(rules, { id: 'new', watchDir: 'd:\\watch\\in' })
    expect(hit?.name).toBe('规则A')
  })

  it('排除自身 ID', () => {
    expect(findWatchDirConflict(rules, { id: 'a', watchDir: 'D:/watch/in' })).toBeNull()
  })

  it('未启用规则不算冲突', () => {
    expect(findWatchDirConflict(rules, { id: 'new', watchDir: 'D:/watch/in2' })).toBeNull()
  })

  it('空目录返回 null', () => {
    expect(findWatchDirConflict(rules, { id: 'new', watchDir: '' })).toBeNull()
  })
})

describe('countEnabledRules 启用规则计数', () => {
  it('仅统计 enabled 规则', () => {
    expect(
      countEnabledRules([
        makeRule({ id: 'a', enabled: true }),
        makeRule({ id: 'b', enabled: false }),
        makeRule({ id: 'c', enabled: true }),
      ])
    ).toBe(2)
  })

  it('空数组为 0', () => {
    expect(countEnabledRules([])).toBe(0)
  })
})
