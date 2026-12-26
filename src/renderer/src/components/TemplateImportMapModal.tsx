/**
 * 【FEAT-50】单模板分享包（.sdtemplate.json）导入与脱敏印章映射弹窗
 *
 * - 完整分享包（含印章图片）：自动去重合并印章并直接导入模板；
 * - 脱敏分享包（不含公章原图）或本机缺失部分印章：引导用户将模板引用的占位印章
 *   映射到本机已有公章，一键复刻全套布局、页码规则、骑缝章与水印。
 */
import { useMemo, useState } from 'react'
import { X, Share2, ShieldCheck, AlertTriangle } from 'lucide-react'
import type { SharedTemplatePackage, StampConfig, StampTemplate, PageStamp, CrossPageStampConfig, KeywordAnchorRule, WatermarkConfig } from '@shared/index'
import { generateId } from '../utils/file'
import { toast } from './Toast'

interface TemplateImportMapModalProps {
  pkg: SharedTemplatePackage
  localStamps: StampConfig[]
  existingTemplates: StampTemplate[]
  onClose: () => void
  onConfirmImport: (payload: { newStamps: StampConfig[]; template: StampTemplate }) => void
}

export function TemplateImportMapModal({
  pkg,
  localStamps,
  existingTemplates,
  onClose,
  onConfirmImport,
}: TemplateImportMapModalProps) {
  const defaultTemplateName = useMemo(() => {
    const exists = existingTemplates.some((t) => t.name === pkg.template.name)
    return exists ? `${pkg.template.name} (导入)` : pkg.template.name
  }, [existingTemplates, pkg.template.name])

  const [templateName, setTemplateName] = useState(defaultTemplateName)

  // 需要用户映射的印章：包内无 imageBase64 且本机也没有相同 ID 的印章
  const localById = useMemo(() => new Map(localStamps.map((s) => [s.id, s])), [localStamps])
  const stubsNeedingMap = useMemo(
    () => pkg.stamps.filter((stub) => !stub.imageBase64 && !localById.has(stub.id)),
    [pkg.stamps, localById]
  )

  const [mapping, setMapping] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    const fallbackId = localStamps[0]?.id || ''
    for (const stub of pkg.stamps) {
      if (!stub.imageBase64 && !localById.has(stub.id)) {
        // 优先按名称匹配本机同名印章
        const sameName = localStamps.find((s) => s.name === stub.name)
        init[stub.id] = sameName?.id || fallbackId
      }
    }
    return init
  })

  const handleConfirm = () => {
    const trimmedName = templateName.trim()
    if (!trimmedName) {
      toast.warning('请填写导入后的模板名称')
      return
    }
    for (const stub of stubsNeedingMap) {
      if (!mapping[stub.id]) {
        toast.warning(`请为脱敏占位印章「${stub.name}」选择本机替换印章`)
        return
      }
    }

    // 构建 ID 重写表：老 stampConfigId -> 目标本机 ID
    const idMap = new Map<string, string>()
    const newStamps: StampConfig[] = []

    for (const stub of pkg.stamps) {
      if (localById.has(stub.id)) {
        idMap.set(stub.id, stub.id)
      } else if (stub.imageBase64) {
        const created: StampConfig = {
          id: stub.id,
          name: stub.name,
          imageBase64: stub.imageBase64,
          mimeType: stub.mimeType || 'image/png',
          defaultWidth: stub.defaultWidth || 200,
          defaultHeight: stub.defaultHeight || 200,
          category: stub.category,
          defaultWidthMm: stub.defaultWidthMm,
          ...(stub.dynamicSpec ? { dynamicSpec: stub.dynamicSpec as StampConfig['dynamicSpec'] } : {}),
          createdAt: Date.now(),
        }
        newStamps.push(created)
        idMap.set(stub.id, created.id)
      } else if (mapping[stub.id]) {
        idMap.set(stub.id, mapping[stub.id])
      }
    }

    const remapId = (id: string) => idMap.get(id) || id
    const rawStamps = Array.isArray(pkg.template.stamps) ? (pkg.template.stamps as PageStamp[]) : []
    const rawCross = Array.isArray(pkg.template.crossPageStamps)
      ? (pkg.template.crossPageStamps as CrossPageStampConfig[])
      : undefined
    const rawKw = Array.isArray(pkg.template.keywordRules)
      ? (pkg.template.keywordRules as KeywordAnchorRule[])
      : undefined

    const idConflict = existingTemplates.some((t) => t.id === pkg.template.id)
    const template: StampTemplate = {
      id: idConflict ? generateId() : pkg.template.id,
      name: trimmedName,
      createdAt: Date.now(),
      stamps: rawStamps.map((s) => ({
        ...s,
        id: generateId(),
        stampConfigId: remapId(s.stampConfigId),
      })),
      ...(rawCross
        ? {
            crossPageStamps: rawCross.map((c) => ({
              ...c,
              id: generateId(),
              stampConfigId: remapId(c.stampConfigId),
            })),
          }
        : {}),
      ...(rawKw
        ? {
            keywordRules: rawKw.map((k) => ({
              ...k,
              id: generateId(),
              stampConfigId: remapId(k.stampConfigId),
            })),
          }
        : {}),
      ...(pkg.template.watermark ? { watermark: pkg.template.watermark as WatermarkConfig } : {}),
    }

    onConfirmImport({ newStamps, template })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45" onClick={onClose}>
      <div
        className="w-[500px] max-w-[95vw] max-h-[85vh] flex flex-col bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-200 dark:border-border flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Share2 size={16} className="text-blue-500" /> 导入单模板分享包
          </div>
          <button
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-foreground"
          >
            <X size={17} />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-auto text-xs">
          <div
            className={`p-2.5 rounded border flex items-start gap-2 ${
              pkg.redacted
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
            }`}
          >
            {pkg.redacted ? (
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck size={15} className="shrink-0 mt-0.5" />
            )}
            <div>
              <div className="font-medium">
                {pkg.redacted ? '脱敏布局包（不含公章原图）' : '完整模板包（含引用印章图，已自动剔除 PIN 锁）'}
              </div>
              <div className="opacity-80 mt-0.5">
                包含 {pkg.template.stamps.length} 个普通章位
                {pkg.template.crossPageStamps?.length ? `、${pkg.template.crossPageStamps.length} 个骑缝章` : ''}
                {pkg.template.keywordRules?.length ? `、${pkg.template.keywordRules.length} 条关键字规则` : ''}
                {pkg.template.watermark ? '、水印配置' : ''}
              </div>
            </div>
          </div>

          <label className="block">
            <span className="text-gray-600 dark:text-muted-foreground">导入后的模板名称</span>
            <input
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              className="w-full mt-1 border border-gray-200 dark:border-border rounded px-2.5 py-1.5 text-sm bg-white dark:bg-secondary"
            />
          </label>

          {stubsNeedingMap.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="font-medium text-gray-700 dark:text-foreground">
                脱敏印章映射（请指定本机替换公章）
              </div>
              {localStamps.length === 0 ? (
                <div className="p-2.5 rounded bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-900">
                  本机印章库为空，请先在右侧添加至少一枚印章后再导入脱敏模板。
                </div>
              ) : (
                stubsNeedingMap.map((stub) => (
                  <div
                    key={stub.id}
                    className="flex items-center gap-2 p-2 rounded border border-gray-200 dark:border-border bg-gray-50 dark:bg-secondary/40"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{stub.name}</div>
                      {stub.defaultWidthMm && (
                        <div className="text-[11px] text-gray-400">原物理宽约 {stub.defaultWidthMm} mm</div>
                      )}
                    </div>
                    <span className="text-gray-400">→</span>
                    <select
                      value={mapping[stub.id] || ''}
                      onChange={(e) => setMapping((prev) => ({ ...prev, [stub.id]: e.target.value }))}
                      className="w-44 border border-gray-200 dark:border-border rounded px-2 py-1 text-xs bg-white dark:bg-secondary"
                    >
                      {localStamps.map((ls) => (
                        <option key={ls.id} value={ls.id}>
                          {ls.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-gray-200 dark:border-border bg-gray-50 dark:bg-secondary/30 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-xs border border-gray-200 dark:border-border rounded hover:bg-white dark:hover:bg-secondary"
          >
            取消
          </button>
          <button
            onClick={handleConfirm}
            disabled={stubsNeedingMap.length > 0 && localStamps.length === 0}
            className="px-4 py-1.5 text-xs bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-40"
          >
            确认导入模板
          </button>
        </div>
      </div>
    </div>
  )
}
