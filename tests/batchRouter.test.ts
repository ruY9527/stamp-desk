import { describe, it, expect } from 'vitest'
import { matchTemplateByFileName, testRoutingRule, type BatchRoutingRule } from '../src/core/batchRouter'

describe('batchRouter (FEAT-28)', () => {
  const rules: BatchRoutingRule[] = [
    {
      id: 'r1',
      name: '合同类',
      matchType: 'contains',
      pattern: '合同,协议',
      templateId: 'tpl_contract',
      priority: 1,
      enabled: true,
    },
    {
      id: 'r2',
      name: '财务通配',
      matchType: 'glob',
      pattern: '*报销*.pdf,*发票*.pdf',
      templateId: 'tpl_finance',
      priority: 2,
      enabled: true,
    },
    {
      id: 'r3',
      name: '编号正则',
      matchType: 'regex',
      pattern: '^HT-\\d{4}-',
      templateId: 'tpl_regex',
      priority: 0,
      enabled: true,
    },
    {
      id: 'r4',
      name: '停用规则',
      matchType: 'contains',
      pattern: '禁用',
      templateId: 'tpl_off',
      priority: 0,
      enabled: false,
    },
  ]

  it('按优先级匹配正则 / 关键字 / 通配符', () => {
    expect(matchTemplateByFileName('HT-2026-采购合同.pdf', rules, 'tpl_def')).toEqual({
      templateId: 'tpl_regex',
      matchedRuleName: '编号正则',
    })
    expect(matchTemplateByFileName('2026保密协议.pdf', rules, 'tpl_def')).toEqual({
      templateId: 'tpl_contract',
      matchedRuleName: '合同类',
    })
    expect(matchTemplateByFileName('12月差旅报销单.pdf', rules, 'tpl_def')).toEqual({
      templateId: 'tpl_finance',
      matchedRuleName: '财务通配',
    })
  })

  it('停用规则与无效模板会被忽略并回退到默认模板', () => {
    expect(matchTemplateByFileName('禁用测试.pdf', rules, 'tpl_def')).toEqual({
      templateId: 'tpl_def',
    })
    expect(
      matchTemplateByFileName('2026保密协议.pdf', rules, 'tpl_def', new Set(['tpl_finance']))
    ).toEqual({
      templateId: 'tpl_def',
    })
  })

  it('非法正则表达式安全兜底为 false 不抛异常', () => {
    expect(testRoutingRule('a.pdf', { matchType: 'regex', pattern: '[invalid(' })).toBe(false)
  })
})
