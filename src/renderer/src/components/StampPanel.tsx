/**
 * 印章面板组件
 * 管理印章库、模板、骑缝章配置
 */

import { useState } from 'react'
import { useStampStore } from '../stores/useStampStore'
import { arrayBufferToBase64, generateId, toImageDataUrl, detectImageMimeType } from '../utils/file'
import { clamp } from '../utils/coordinate'
import { toast } from './Toast'
import { confirmDialog } from './ConfirmDialog'
import type { StampConfig, CrossPageStampConfig } from '@shared/index'

export function StampPanel() {
  const stampConfigs = useStampStore((s) => s.stampConfigs)
  const selectedStampId = useStampStore((s) => s.selectedStampId)
  const selectStamp = useStampStore((s) => s.selectStamp)
  const addStampConfig = useStampStore((s) => s.addStampConfig)
  const removeStampConfig = useStampStore((s) => s.removeStampConfig)
  const templates = useStampStore((s) => s.templates)
  const loadFromTemplate = useStampStore((s) => s.loadFromTemplate)
  const deleteTemplate = useStampStore((s) => s.deleteTemplate)
  const defaultTemplateId = useStampStore((s) => s.defaultTemplateId)
  const setDefaultTemplateId = useStampStore((s) => s.setDefaultTemplateId)
  const crossPageStamps = useStampStore((s) => s.crossPageStamps)
  const addCrossPageStamp = useStampStore((s) => s.addCrossPageStamp)
  const removeCrossPageStamp = useStampStore((s) => s.removeCrossPageStamp)
  const updateCrossPageStamp = useStampStore((s) => s.updateCrossPageStamp)
  const pdfFile = useStampStore((s) => s.pdfFile)

  const [activeTab, setActiveTab] = useState<'stamps' | 'templates' | 'crosspage'>('stamps')
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [editingTemplateName, setEditingTemplateName] = useState('')
  const [viewingTemplateId, setViewingTemplateId] = useState<string | null>(null)

  /** 添加印章(从文件选择)：BUG-07 按真实 MIME 类型记录并解码 */
  const handleAddStamp = async () => {
    const filePath = await window.electronAPI.selectStamp()
    if (!filePath) return

    try {
      // 读取文件并转换为base64，保留原始图片不压缩
      const buffer = await window.electronAPI.readFile(filePath)
      const base64 = arrayBufferToBase64(buffer)
      const mimeType = detectImageMimeType(base64)

      // 获取图片实际尺寸（用真实 MIME 解码 bmp/webp）
      const { width, height } = await getImageSize(base64, mimeType)

      const config: StampConfig = {
        id: generateId(),
        name: filePath.split(/[/\\]/).pop() || '印章',
        imageBase64: base64,
        imagePath: filePath,
        mimeType,
        defaultWidth: width,
        defaultHeight: height,
      }

      addStampConfig(config)
      toast.success(`已添加印章：${config.name}`)
    } catch (err) {
      console.error('添加印章失败:', err)
      toast.error('添加印章失败：' + (err instanceof Error ? err.message : '未知错误'))
    }
  }

  /** 删除模板（BUG-14：非阻塞确认） */
  const handleDeleteTemplate = async (templateId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const ok = await confirmDialog({
      title: '删除模板',
      message: '确定删除此模板？此操作不可撤销。',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    await window.electronAPI.deleteTemplate(templateId)
    deleteTemplate(templateId)
    toast.info('模板已删除')
  }

  /** 开始重命名模板 */
  const handleStartRename = (tpl: { id: string; name: string }, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingTemplateId(tpl.id)
    setEditingTemplateName(tpl.name)
  }

  /** 切换默认模板 */
  const handleToggleDefault = async (templateId: string) => {
    const newDefaultId = defaultTemplateId === templateId ? null : templateId
    setDefaultTemplateId(newDefaultId)
    // 同步更新模板的 isDefault 字段并持久化
    const currentTemplates = useStampStore.getState().templates
    for (const t of currentTemplates) {
      const updated = { ...t, isDefault: t.id === newDefaultId }
      await window.electronAPI.saveTemplate(updated)
    }
    const fresh = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(fresh)
  }

  /** 保存重命名 */
  const handleSaveRename = async (templateId: string) => {
    if (!editingTemplateName.trim()) {
      setEditingTemplateId(null)
      return
    }
    const tpl = templates.find((t) => t.id === templateId)
    if (!tpl) return
    const updated = { ...tpl, name: editingTemplateName.trim() }
    await window.electronAPI.saveTemplate(updated)
    const fresh = await window.electronAPI.listTemplates()
    useStampStore.getState().setTemplates(fresh)
    setEditingTemplateId(null)
  }

  /** 添加骑缝章（BUG-01：补唯一 id，参数走编辑控件） */
  const handleAddCrossPageStamp = () => {
    if (!selectedStampId || !pdfFile) return
    const config: CrossPageStampConfig = {
      id: generateId(),
      stampConfigId: selectedStampId,
      side: 'right',
      heightPercent: 0.3,
      topPercent: 0.35,
    }
    addCrossPageStamp(config)
    setActiveTab('crosspage')
  }

  /** BUG-01：更新骑缝章参数（夹取到 0-1，页码夹取到合法范围） */
  const handleUpdateCrossPage = (
    id: string,
    patch: Partial<CrossPageStampConfig>
  ) => {
    const maxPage = pdfFile ? pdfFile.pageCount - 1 : 0
    const normalized: Partial<CrossPageStampConfig> = { ...patch }
    if (patch.heightPercent != null) normalized.heightPercent = clamp(patch.heightPercent, 0.05, 1)
    if (patch.topPercent != null) normalized.topPercent = clamp(patch.topPercent, 0, 1)
    if (patch.startPage != null) normalized.startPage = Math.round(clamp(patch.startPage, 0, maxPage))
    if (patch.endPage != null) normalized.endPage = Math.round(clamp(patch.endPage, 0, maxPage))
    updateCrossPageStamp(id, normalized)
  }

  return (
    <div className="flex flex-col h-full">
      {/* Tab 切换 */}
      <div className="flex border-b border-gray-200">
        {[
          { key: 'stamps', label: '印章库' },
          { key: 'templates', label: '模板' },
          { key: 'crosspage', label: '骑缝章' },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key as typeof activeTab)}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              activeTab === tab.key
                ? 'text-blue-600 border-b-2 border-blue-600'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab 内容 */}
      <div className="flex-1 overflow-auto p-3">
        {/* 印章库 */}
        {activeTab === 'stamps' && (
          <div className="space-y-3">
            <button
              onClick={handleAddStamp}
              className="w-full py-2 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-500 hover:border-blue-400 hover:text-blue-500 transition-colors"
            >
              + 添加印章图片
            </button>

            <div className="grid grid-cols-2 gap-2">
              {stampConfigs.map((config) => (
                <div
                  key={config.id}
                  onClick={() =>
                    selectStamp(selectedStampId === config.id ? null : config.id)
                  }
                  className={`relative p-2 border rounded-lg cursor-pointer transition-all group ${
                    selectedStampId === config.id
                      ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-200'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <img
                    src={toImageDataUrl(config.imageBase64, config.mimeType)}
                    alt={config.name}
                    className="w-full aspect-square object-contain"
                    draggable={false}
                  />
                  <p className="text-xs text-gray-600 mt-1 truncate">{config.name}</p>
                  {/* 删除按钮：BUG-14 非阻塞提示 */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      // 检查是否有模板引用此印章（含骑缝章引用）
                      const referencingTemplates = templates.filter((tpl) =>
                        tpl.stamps.some((s) => s.stampConfigId === config.id) ||
                        (tpl.crossPageStamps || []).some((c) => c.stampConfigId === config.id)
                      )
                      if (referencingTemplates.length > 0) {
                        const names = referencingTemplates.map((t) => `"${t.name}"`).join('、')
                        toast.warning(`无法删除，该印章被以下模板引用：${names}；请先删除相关模板`)
                        return
                      }
                      removeStampConfig(config.id)
                      toast.info('印章已删除')
                    }}
                    className="absolute top-1 right-1 w-5 h-5 bg-red-500 text-white rounded-full text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 hover:opacity-100 shadow"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {stampConfigs.length > 0 && (
              <p className="text-xs text-gray-400 text-center">
                点击选中印章，然后在PDF上点击放置
              </p>
            )}
          </div>
        )}

        {/* 模板列表 */}
        {activeTab === 'templates' && !viewingTemplateId && (
          <div className="space-y-2">
            {templates.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">
                暂无保存的模板
              </p>
            ) : (
              templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer group"
                  onClick={() => setViewingTemplateId(tpl.id)}
                >
                  {editingTemplateId === tpl.id ? (
                    <input
                      type="text"
                      value={editingTemplateName}
                      onChange={(e) => setEditingTemplateName(e.target.value)}
                      onBlur={() => handleSaveRename(tpl.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveRename(tpl.id)
                        if (e.key === 'Escape') setEditingTemplateId(null)
                      }}
                      onClick={(e) => e.stopPropagation()}
                      autoFocus
                      className="w-full text-sm font-medium border border-blue-400 rounded px-1 py-0.5 outline-none"
                    />
                  ) : (
                    <p className="text-sm font-medium">{tpl.name}</p>
                  )}
                  <div className="flex items-center justify-between mt-1">
                    <p className="text-xs text-gray-400">
                      {tpl.stamps.length} 个印章
                      {tpl.crossPageStamps && tpl.crossPageStamps.length > 0 &&
                        ` · ${tpl.crossPageStamps.length} 个骑缝章`} ·{' '}
                      {new Date(tpl.createdAt).toLocaleDateString()}
                      {defaultTemplateId === tpl.id && (
                        <span className="ml-1 text-amber-600">★ 默认</span>
                      )}
                    </p>
                    <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => handleStartRename(tpl, e)}
                        className="text-xs text-blue-500 hover:underline"
                      >
                        重命名
                      </button>
                      <button
                        onClick={(e) => handleDeleteTemplate(tpl.id, e)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* 模板详情 */}
        {activeTab === 'templates' && viewingTemplateId && (() => {
          const tpl = templates.find((t) => t.id === viewingTemplateId)
          if (!tpl) {
            setViewingTemplateId(null)
            return null
          }
          // 按页码分组
          const stampsByPage: Record<number, typeof tpl.stamps> = {}
          for (const stamp of tpl.stamps) {
            const page = stamp.position.pageIndex
            if (!stampsByPage[page]) stampsByPage[page] = []
            stampsByPage[page].push(stamp)
          }
          const sortedPages = Object.keys(stampsByPage).map(Number).sort((a, b) => a - b)

          return (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setViewingTemplateId(null)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  ← 返回
                </button>
                <h3 className="text-sm font-semibold flex-1 truncate">{tpl.name}</h3>
              </div>

              <div className="text-xs text-gray-400">
                {tpl.stamps.length} 个印章
                {tpl.crossPageStamps && tpl.crossPageStamps.length > 0 &&
                  ` · ${tpl.crossPageStamps.length} 个骑缝章`} · 创建于 {new Date(tpl.createdAt).toLocaleString()}
              </div>

              {sortedPages.map((pageIdx) => (
                <div key={pageIdx} className="space-y-2">
                  <h4 className="text-xs font-medium text-gray-500">第 {pageIdx + 1} 页</h4>
                  {stampsByPage[pageIdx].map((stamp) => {
                    const config = stampConfigs.find((c) => c.id === stamp.stampConfigId)
                    return (
                      <div
                        key={stamp.id}
                        className="flex items-center gap-2 p-2 border border-gray-100 rounded bg-gray-50"
                      >
                        {config ? (
                          <img
                            src={toImageDataUrl(config.imageBase64, config.mimeType)}
                            alt={config.name}
                            className="w-10 h-10 object-contain flex-shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 bg-gray-200 rounded flex items-center justify-center text-xs text-gray-400 flex-shrink-0">
                            ?
                          </div>
                        )}
                        <div className="text-xs text-gray-600 min-w-0">
                          <p className="truncate">{config?.name || '已删除的印章'}</p>
                          <p className="text-gray-400">
                            位置: ({Math.round(stamp.position.x * 100)}%, {Math.round(stamp.position.y * 100)}%)
                            {stamp.position.rotation !== 0 && ` · 旋转${stamp.position.rotation}°`}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}

              {/* BUG-01：模板详情中展示骑缝章配置 */}
              {(tpl.crossPageStamps || []).length > 0 && (
                <div className="space-y-1">
                  <h4 className="text-xs font-medium text-gray-500">骑缝章</h4>
                  {tpl.crossPageStamps!.map((cps) => {
                    const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
                    return (
                      <div key={cps.id} className="text-xs text-gray-600 p-2 border border-gray-100 rounded bg-gray-50">
                        {config?.name || '已删除的印章'} · {cps.side === 'left' ? '左侧' : '右侧'} ·
                        高度 {Math.round(cps.heightPercent * 100)}%
                      </div>
                    )
                  })}
                </div>
              )}

              <button
                onClick={() => handleToggleDefault(tpl.id)}
                className={`w-full py-2 text-sm rounded-lg transition-colors ${
                  defaultTemplateId === tpl.id
                    ? 'bg-amber-100 text-amber-700 border border-amber-300 hover:bg-amber-200'
                    : 'border border-gray-300 text-gray-600 hover:bg-gray-50'
                }`}
              >
                {defaultTemplateId === tpl.id ? '★ 默认模板 (点击取消)' : '设为默认模板'}
              </button>

              <button
                onClick={() => {
                  loadFromTemplate(tpl)
                  setViewingTemplateId(null)
                  toast.success(`已应用模板：${tpl.name}`)
                }}
                className="w-full py-2 bg-blue-500 text-white text-sm rounded-lg hover:bg-blue-600 transition-colors"
              >
                应用模板
              </button>
            </div>
          )
        })()}

        {/* 骑缝章配置 */}
        {activeTab === 'crosspage' && (
          <div className="space-y-3">
            <button
              onClick={handleAddCrossPageStamp}
              disabled={!selectedStampId || !pdfFile}
              className="w-full py-2 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-500 hover:border-blue-400 hover:text-blue-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              + 添加骑缝章
            </button>

            {!selectedStampId && stampConfigs.length > 0 && (
              <p className="text-xs text-amber-600 bg-amber-50 p-2 rounded">
                请先在印章库中选中一个印章
              </p>
            )}

            {crossPageStamps.map((cps) => {
              const config = stampConfigs.find((c) => c.id === cps.stampConfigId)
              const maxPage = pdfFile ? pdfFile.pageCount - 1 : 0
              return (
                <div
                  key={cps.id}
                  className="p-3 border border-gray-200 rounded-lg space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium truncate">
                      {config?.name || '未知印章'}
                    </span>
                    <button
                      onClick={() => {
                        removeCrossPageStamp(cps.id)
                        toast.info('骑缝章已移除')
                      }}
                      className="text-red-500 text-xs hover:underline"
                    >
                      删除
                    </button>
                  </div>

                  {/* BUG-01：位置（左/右） */}
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="w-14">位置</span>
                    <select
                      value={cps.side}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { side: e.target.value as 'left' | 'right' })
                      }
                      className="flex-1 border border-gray-200 rounded px-1 py-0.5 text-xs"
                    >
                      <option value="right">右侧</option>
                      <option value="left">左侧</option>
                    </select>
                  </label>

                  {/* BUG-01：印章高度百分比 */}
                  <label className="block text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>印章高度</span>
                      <span>{Math.round(cps.heightPercent * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.01}
                      value={cps.heightPercent}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { heightPercent: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>

                  {/* BUG-01：距离顶部百分比 */}
                  <label className="block text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>距顶部</span>
                      <span>{Math.round(cps.topPercent * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={cps.topPercent}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { topPercent: Number(e.target.value) })
                      }
                      className="w-full"
                    />
                  </label>

                  {/* BUG-01：页码范围（0 基，留空表示全部页） */}
                  <div className="flex items-center gap-2 text-xs text-gray-600">
                    <span className="w-14">页码范围</span>
                    <input
                      type="number"
                      min={0}
                      max={maxPage}
                      value={cps.startPage ?? 0}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { startPage: Number(e.target.value) })
                      }
                      className="w-14 border border-gray-200 rounded px-1 py-0.5 text-xs"
                      title="起始页（从1开始显示）"
                    />
                    <span>至</span>
                    <input
                      type="number"
                      min={0}
                      max={maxPage}
                      value={cps.endPage ?? maxPage}
                      onChange={(e) =>
                        handleUpdateCrossPage(cps.id, { endPage: Number(e.target.value) })
                      }
                      className="w-14 border border-gray-200 rounded px-1 py-0.5 text-xs"
                      title="结束页（从1开始显示）"
                    />
                  </div>
                </div>
              )
            })}

            {crossPageStamps.length > 0 && (
              <p className="text-xs text-gray-400">
                骑缝章将在导出PDF时按页切片自动应用到所选页面
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 获取图片原始尺寸（BUG-07：按真实 MIME 解码，兼容 bmp/webp/gif）
 */
function getImageSize(base64: string, mimeType?: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => resolve({ width: 200, height: 200 })
    img.src = toImageDataUrl(base64, mimeType)
  })
}
