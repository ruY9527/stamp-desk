/**
 * 【FEAT-02/04】印章属性栏
 * 当画布上选中印章（selectedPlacedStampId）时，在预览区上方显示：
 * - 物理尺寸 mm 预设与宽高输入（Canvas 无关，纯 pt↔mm 换算）
 * - 透明度滑块、旋转角度输入
 * - 水平/垂直居中、复制到所有页/奇数页/偶数页
 * - 复制 / 粘贴 / 撤销 / 重做
 *
 * 所有尺寸输入以 mm 为单位，内部经 mmSizeToNormalized 换算为归一化比例，
 * 保证与页面物理尺寸（A4=210×297mm）一致，且旧版无 mm 字段数据不受影响。
 */

import { useState } from 'react'
import {
  AlignCenter,
  AlignCenterVertical,
  AlignStartVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignEndHorizontal,
  AlignHorizontalSpaceAround,
  AlignVerticalSpaceAround,
  Blend,
  Lock,
  Unlock,
  Trash2,
  Copy,
  Clipboard,
  Undo2,
  Redo2,
  Grid3X3,
  Layers,
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import type { PageRule } from '@shared/index'
import { useI18n } from '../hooks/useI18n'
import { buildStampGroupFromSelection } from '../../../core/stampGroup'
import { generateId } from '../utils/file'
import { toast } from './Toast'
import {
  STAMP_SIZE_PRESETS,
  mmSizeToNormalized,
  normalizedSizeToMm,
  normalizedPosToMm,
  mmPosToNormalized,
  computeAnchorPosition,
  type AnchorPreset,
  type CoordOriginMode,
} from '../../../core/pdfMath'

const ANCHOR_GRID: Array<{ id: AnchorPreset; title: string }> = [
  { id: 'top-left', title: '左上角' },
  { id: 'top-center', title: '顶居中' },
  { id: 'top-right', title: '右上角' },
  { id: 'center-left', title: '左居中' },
  { id: 'center', title: '正中央' },
  { id: 'center-right', title: '右居中' },
  { id: 'bottom-left', title: '左下角' },
  { id: 'bottom-center', title: '底居中' },
  { id: 'bottom-right', title: '右下角' },
]

export function PropertyBar() {
  const { t } = useI18n()
  const selectedPlacedStampId = useStampStore((s) => s.selectedPlacedStampId)
  const selectedPlacedStampIds = useStampStore((s) => s.selectedPlacedStampIds)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const updateSelectedStamp = useStampStore((s) => s.updateSelectedStamp)
  const updateSelectedStampPageRule = useStampStore((s) => s.updateSelectedStampPageRule)
  const updateSelectedStampsBatch = useStampStore((s) => s.updateSelectedStampsBatch)
  const alignSelectedStamps = useStampStore((s) => s.alignSelectedStamps)
  const distributeSelectedStamps = useStampStore((s) => s.distributeSelectedStamps)
  const removeSelectedStamps = useStampStore((s) => s.removeSelectedStamps)
  const pushHistory = useStampStore((s) => s.pushHistory)
  const centerSelectedStamp = useStampStore((s) => s.centerSelectedStamp)
  const duplicateSelectedToPages = useStampStore((s) => s.duplicateSelectedToPages)
  const copySelectedStamp = useStampStore((s) => s.copySelectedStamp)
  const pasteStamp = useStampStore((s) => s.pasteStamp)
  const clipboard = useStampStore((s) => s.clipboard)
  const undo = useStampStore((s) => s.undo)
  const redo = useStampStore((s) => s.redo)
  const canUndo = useStampStore((s) => s.past.length > 0)
  const canRedo = useStampStore((s) => s.future.length > 0)
  const addStampGroup = useStampStore((s) => s.addStampGroup)
  const stampGroups = useStampStore((s) => s.stampGroups)
  // 【FEAT-53】物理毫米坐标基准与 9 宫格快捷锚点面板
  const [coordOrigin, setCoordOrigin] = useState<CoordOriginMode>('top-left')
  const [showAnchorMenu, setShowAnchorMenu] = useState(false)

  // 定位选中印章（跨页查找，selectedPlacedStampId 为全局唯一）
  let selected: (typeof pageStamps)[number] extends Array<infer T> ? T | undefined : never
  for (const list of Object.values(pageStamps)) {
    const hit = list.find((s) => s.id === selectedPlacedStampId)
    if (hit) {
      selected = hit
      break
    }
  }
  const pos = selected?.position

  // 当前归一化尺寸 → mm（A4 缩放后仍显示真实物理尺寸）
  const sizeMm = pos
    ? normalizedSizeToMm(pos.width, pos.height, currentPageSizePt.widthPt, currentPageSizePt.heightPt)
    : { widthMm: 0, heightMm: 0 }

  // 【FEAT-53】当前物理毫米坐标（支持左上边距 / 右下边距切换）
  const posMm = pos
    ? normalizedPosToMm(pos, currentPageSizePt.widthPt, currentPageSizePt.heightPt, coordOrigin)
    : { xMm: 0, yMm: 0 }

  /** 【FEAT-53】修改物理毫米坐标 */
  const setPosMm = (xMm: number, yMm: number) => {
    if (!pos || !Number.isFinite(xMm) || !Number.isFinite(yMm)) return
    const norm = mmPosToNormalized(
      { xMm: Math.max(0, xMm), yMm: Math.max(0, yMm) },
      { width: pos.width, height: pos.height },
      currentPageSizePt.widthPt,
      currentPageSizePt.heightPt,
      coordOrigin
    )
    updateSelectedStamp({ x: norm.x, y: norm.y })
  }

  /** 【FEAT-53】一键套用 9 宫格快捷落位（默认页边距 18mm） */
  const applyAnchor = (anchor: AnchorPreset) => {
    if (!pos) return
    const next = computeAnchorPosition(
      anchor,
      { width: pos.width, height: pos.height },
      currentPageSizePt.widthPt,
      currentPageSizePt.heightPt,
      18
    )
    updateSelectedStamp({ x: next.x, y: next.y })
    setShowAnchorMenu(false)
  }

  /** 修改 mm 宽高：校验有效正数并换算回归一化比例写入 store */
  const setSizeMm = (widthMm: number, heightMm: number) => {
    if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) return
    const norm = mmSizeToNormalized(
      Math.max(1, widthMm),
      Math.max(1, heightMm),
      currentPageSizePt.widthPt,
      currentPageSizePt.heightPt
    )
    updateSelectedStamp({ width: Math.min(1, norm.width), height: Math.min(1, norm.height) })
  }

  /** 应用物理尺寸预设 */
  const applyPreset = (widthMm: number, heightMm: number) => setSizeMm(widthMm, heightMm)

  return (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2 bg-white dark:bg-card border-b border-gray-200 dark:border-border text-xs">
      {/* 撤销/重做：未选中印章时同样可用 */}
      <div className="flex items-center gap-1 border-r border-gray-200 pr-3">
        <button
          onClick={undo}
          disabled={!canUndo}
          title="撤销 (Ctrl+Z)"
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
        >
          <Undo2 size={15} />
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          title="重做 (Ctrl+Shift+Z)"
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
        >
          <Redo2 size={15} />
        </button>
      </div>

      {/* 复制/粘贴 */}
      <div className="flex items-center gap-1 border-r border-gray-200 pr-3">
        <button
          onClick={copySelectedStamp}
          disabled={!pos}
          title="复制 (Ctrl+C)"
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
        >
          <Copy size={15} />
        </button>
        <button
          onClick={pasteStamp}
          disabled={!clipboard}
          title="粘贴 (Ctrl+V)"
          className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
        >
          <Clipboard size={15} />
        </button>
      </div>

      {selectedPlacedStampIds.length > 1 ? (
        /* 【FEAT-25】多选对齐 / 分布 / 批量融合 / 批量锁定工具栏 */
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 font-medium">
            已选 {selectedPlacedStampIds.length} 枚
          </span>
          <div className="flex items-center gap-0.5 border-r border-gray-200 dark:border-border pr-2">
            <button onClick={() => alignSelectedStamps('left')} title="左对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignStartVertical size={15} />
            </button>
            <button onClick={() => alignSelectedStamps('centerX')} title="水平居中对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignCenter size={15} />
            </button>
            <button onClick={() => alignSelectedStamps('right')} title="右对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignEndVertical size={15} />
            </button>
            <button onClick={() => alignSelectedStamps('top')} title="顶对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignStartHorizontal size={15} />
            </button>
            <button onClick={() => alignSelectedStamps('centerY')} title="垂直居中对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignCenterVertical size={15} />
            </button>
            <button onClick={() => alignSelectedStamps('bottom')} title="底对齐" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
              <AlignEndHorizontal size={15} />
            </button>
          </div>
          {selectedPlacedStampIds.length >= 3 && (
            <div className="flex items-center gap-0.5 border-r border-gray-200 dark:border-border pr-2">
              <button onClick={() => distributeSelectedStamps('horizontal')} title="水平等距分布" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
                <AlignHorizontalSpaceAround size={15} />
              </button>
              <button onClick={() => distributeSelectedStamps('vertical')} title="垂直等距分布" className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-secondary">
                <AlignVerticalSpaceAround size={15} />
              </button>
            </div>
          )}
          <button
            onClick={() => updateSelectedStampsBatch({ blendMode: 'multiply' })}
            className="px-2 py-1 rounded border border-gray-200 dark:border-border hover:bg-gray-100 dark:hover:bg-secondary flex items-center gap-1"
            title="全部设为正片叠底（红章透黑字）"
          >
            <Blend size={13} /> 正片叠底
          </button>
          <button
            onClick={() => updateSelectedStampsBatch({ locked: true })}
            className="px-2 py-1 rounded border border-gray-200 dark:border-border hover:bg-gray-100 dark:hover:bg-secondary flex items-center gap-1"
            title="批量锁定位置"
          >
            <Lock size={13} /> 锁定
          </button>
          <button
            onClick={() => updateSelectedStampsBatch({ locked: false })}
            className="px-2 py-1 rounded border border-gray-200 dark:border-border hover:bg-gray-100 dark:hover:bg-secondary flex items-center gap-1"
            title="批量解锁"
          >
            <Unlock size={13} /> 解锁
          </button>
          <button
            onClick={() => {
              const idSet = new Set(selectedPlacedStampIds)
              const selectedStamps = Object.values(pageStamps)
                .flat()
                .filter((s) => idSet.has(s.id))
              const group = buildStampGroupFromSelection(
                generateId(),
                `落款组合 #${stampGroups.length + 1}`,
                selectedStamps
              )
              if (!group) return
              addStampGroup(group)
              toast.success(`已保存印章组合「${group.name}」（${group.items.length} 枚）`)
            }}
            className="px-2 py-1 rounded border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 flex items-center gap-1"
            title="将选中的多枚印章保存为落款套件，日后一键整组落章"
          >
            <Layers size={13} /> 存为组合
          </button>
          <button
            onClick={removeSelectedStamps}
            className="px-2 py-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1"
            title="删除选中的未锁定印章"
          >
            <Trash2 size={13} /> 删除
          </button>
        </div>
      ) : !pos ? (
        <span className="text-gray-400">{t('property.emptyHint')}</span>
      ) : (
        <>
          {/* 【FEAT-02】物理尺寸预设 */}
          <select
            value=""
            disabled={!!pos.locked}
            onChange={(e) => {
              const [w, h] = e.target.value.split('x').map(Number)
              if (w && h) applyPreset(w, h)
            }}
            title={t('property.sizePreset')}
            className="border border-gray-200 rounded px-1.5 py-1 text-xs disabled:opacity-40"
          >
            <option value="">{t('property.sizePreset')}</option>
            {STAMP_SIZE_PRESETS.map((p) => (
              <option key={p.label} value={`${p.widthMm}x${p.heightMm}`}>
                {p.label} ({p.widthMm}×{p.heightMm}mm)
              </option>
            ))}
          </select>

          {/* mm 宽高输入 */}
          <label className="flex items-center gap-1 text-gray-600">
            {t('property.width')}
            <input
              type="number"
              min={1}
              step={1}
              disabled={!!pos.locked}
              value={Math.round(sizeMm.widthMm)}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v > 0) setSizeMm(v, sizeMm.heightMm)
              }}
              className="w-14 border border-gray-200 rounded px-1 py-0.5 disabled:opacity-40"
            />
            mm
          </label>
          <label className="flex items-center gap-1 text-gray-600">
            {t('property.height')}
            <input
              type="number"
              min={1}
              step={1}
              disabled={!!pos.locked}
              value={Math.round(sizeMm.heightMm)}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v > 0) setSizeMm(sizeMm.widthMm, v)
              }}
              className="w-14 border border-gray-200 rounded px-1 py-0.5 disabled:opacity-40"
            />
            mm
          </label>

          {/* 【FEAT-53】毫米级绝对坐标输入 + 9 宫格快捷落位 */}
          <div className="flex items-center gap-1 border-l border-gray-200 dark:border-border pl-2 relative">
            <button
              type="button"
              onClick={() => setCoordOrigin((o) => (o === 'top-left' ? 'bottom-right' : 'top-left'))}
              className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-border text-[10px] text-gray-500 hover:bg-gray-50"
              title="切换坐标参考基准（距左上 / 距右下）"
            >
              {coordOrigin === 'top-left' ? t('property.originTopLeft') : t('property.originBottomRight')}
            </button>
            <label className="flex items-center gap-0.5 text-gray-600">
              X
              <input
                type="number"
                min={0}
                step={1}
                disabled={!!pos.locked}
                value={Math.round(posMm.xMm)}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0) setPosMm(v, posMm.yMm)
                }}
                className="w-12 border border-gray-200 rounded px-1 py-0.5 disabled:opacity-40"
              />
            </label>
            <label className="flex items-center gap-0.5 text-gray-600">
              Y
              <input
                type="number"
                min={0}
                step={1}
                disabled={!!pos.locked}
                value={Math.round(posMm.yMm)}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0) setPosMm(posMm.xMm, v)
                }}
                className="w-12 border border-gray-200 rounded px-1 py-0.5 disabled:opacity-40"
              />
              mm
            </label>
            <button
              type="button"
              disabled={!!pos.locked}
              onClick={() => setShowAnchorMenu((v) => !v)}
              className={`w-7 h-7 flex items-center justify-center rounded border border-gray-200 hover:bg-gray-100 disabled:opacity-40 ${
                showAnchorMenu ? 'bg-blue-50 border-blue-400 text-blue-600' : ''
              }`}
              title="9 宫格快捷落位（页边距 18mm）"
            >
              <Grid3X3 size={14} />
            </button>
            {showAnchorMenu && (
              <div className="absolute right-0 top-8 z-40 p-2 bg-white dark:bg-card border border-gray-200 dark:border-border rounded-lg shadow-lg w-32">
                <div className="text-[10px] text-gray-400 mb-1.5 text-center">9 宫格落位 (18mm)</div>
                <div className="grid grid-cols-3 gap-1">
                  {ANCHOR_GRID.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => applyAnchor(item.id)}
                      title={item.title}
                      className="h-7 rounded border border-gray-200 dark:border-border hover:bg-blue-500 hover:text-white text-[10px] flex items-center justify-center"
                    >
                      •
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 透明度（拖动开始压入一次历史，拖动中不刷爆撤销栈） */}
          <label className="flex items-center gap-1 text-gray-600 dark:text-muted-foreground">
            {t('property.opacity')}
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              disabled={!!pos.locked}
              value={pos.opacity ?? 1}
              onMouseDown={pos.locked ? undefined : pushHistory}
              onTouchStart={pos.locked ? undefined : pushHistory}
              onChange={(e) => updateSelectedStamp({ opacity: Number(e.target.value) }, false)}
              className="w-20 disabled:opacity-40"
            />
            <span>{Math.round((pos.opacity ?? 1) * 100)}%</span>
          </label>
          {/* 【FEAT-45】透明度快捷预设 */}
          <div className="flex items-center gap-0.5">
            {[1, 0.85, 0.7].map((val) => (
              <button
                key={val}
                disabled={!!pos.locked}
                onClick={() => updateSelectedStamp({ opacity: val })}
                className={`px-1 py-0.5 rounded border text-[10px] disabled:opacity-40 ${
                  Math.abs((pos.opacity ?? 1) - val) < 0.01
                    ? 'border-blue-500 bg-blue-50 text-blue-600'
                    : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                }`}
                title={`透明度 ${Math.round(val * 100)}%`}
              >
                {Math.round(val * 100)}%
              </button>
            ))}
          </div>

          {/* 旋转角度 */}
          <label className="flex items-center gap-1 text-gray-600">
            {t('property.rotation')}
            <input
              type="number"
              min={-360}
              max={360}
              step={1}
              disabled={!!pos.locked}
              value={((Math.round(pos.rotation) % 360) + 360) % 360}
              onChange={(e) => {
                const raw = Number(e.target.value)
                if (!Number.isFinite(raw)) return
                const normalized = ((Math.round(raw) % 360) + 360) % 360
                updateSelectedStamp({ rotation: normalized })
              }}
              className="w-14 border border-gray-200 rounded px-1 py-0.5 disabled:opacity-40"
            />
            °
          </label>
          {/* 【FEAT-45】旋转角度快捷预设 */}
          <div className="flex items-center gap-0.5">
            {[0, 345, 15].map((deg) => {
              const normRot = ((Math.round(pos.rotation) % 360) + 360) % 360
              return (
                <button
                  key={deg}
                  disabled={!!pos.locked}
                  onClick={() => updateSelectedStamp({ rotation: deg })}
                  className={`px-1 py-0.5 rounded border text-[10px] disabled:opacity-40 ${
                    normRot === deg
                      ? 'border-blue-500 bg-blue-50 text-blue-600'
                      : 'border-gray-200 text-gray-500 hover:bg-gray-50'
                  }`}
                  title={`旋转 ${deg === 345 ? '-15' : deg}°`}
                >
                  {deg === 345 ? '-15°' : `${deg}°`}
                </button>
              )
            })}
          </div>

          {/* 居中 */}
          <div className="flex items-center gap-1 border-l border-gray-200 pl-3">
            <button
              disabled={!!pos.locked}
              onClick={() => centerSelectedStamp('h')}
              title="水平居中"
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
            >
              <AlignCenter size={15} />
            </button>
            <button
              disabled={!!pos.locked}
              onClick={() => centerSelectedStamp('v')}
              title="垂直居中"
              className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 disabled:opacity-30"
            >
              <AlignCenterVertical size={15} />
            </button>
          </div>

          {/* 【FEAT-25】正片叠底（真实印泥透字） + 锁定/解锁 */}
          <div className="flex items-center gap-1.5 border-l border-gray-200 dark:border-border pl-3">
            <button
              disabled={!!pos.locked}
              onClick={() =>
                updateSelectedStamp({
                  blendMode: pos.blendMode === 'multiply' ? 'normal' : 'multiply',
                })
              }
              title="正片叠底：红章压在黑字上时清晰透出底字，还原纸质盖章质感"
              className={`px-2 py-1 rounded border text-xs flex items-center gap-1 transition-colors disabled:opacity-40 ${
                pos.blendMode === 'multiply'
                  ? 'bg-red-50 border-red-300 text-red-700 dark:bg-red-950/40 dark:border-red-700 dark:text-red-300'
                  : 'border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary'
              }`}
            >
              <Blend size={13} /> 正片叠底
            </button>
            <button
              onClick={() => updateSelectedStamp({ locked: !pos.locked })}
              title={pos.locked ? '点击解锁位置' : '锁定位置防止误拖/误删'}
              className={`px-2 py-1 rounded border text-xs flex items-center gap-1 transition-colors ${
                pos.locked
                  ? 'bg-amber-50 border-amber-300 text-amber-700 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-300'
                  : 'border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary'
              }`}
            >
              {pos.locked ? <Lock size={13} /> : <Unlock size={13} />}
              {pos.locked ? '已锁定' : '锁定'}
            </button>
          </div>

          {/* 【FEAT-69】落章页码规则（保存模板后适配任意页数 PDF） */}
          <div className="flex items-center gap-1 border-l border-gray-200 dark:border-border pl-3">
            <span className="text-gray-500">规则</span>
            <select
              disabled={!!pos.locked}
              value={selected?.pageRule?.type || 'exact'}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'exact') {
                  updateSelectedStampPageRule(undefined)
                } else if (v === 'range') {
                  const cur = selected?.pageRule?.type === 'range' ? selected.pageRule : null
                  updateSelectedStampPageRule({
                    type: 'range',
                    start: cur?.start ?? 1,
                    end: cur?.end ?? 1,
                  })
                } else if (v === 'all' || v === 'last' || v === 'odd' || v === 'even') {
                  updateSelectedStampPageRule({ type: v } as PageRule)
                }
              }}
              title="设置此印章的跨文档落章页码规则（保存为模板后生效）"
              className="border border-gray-200 dark:border-border dark:bg-secondary rounded px-1.5 py-1 text-xs disabled:opacity-40"
            >
              <option value="exact">仅当前页</option>
              <option value="all">全部页</option>
              <option value="last">末页</option>
              <option value="odd">奇数页</option>
              <option value="even">偶数页</option>
              <option value="range">指定范围</option>
            </select>
            {selected?.pageRule?.type === 'range' && (
              <span className="flex items-center gap-0.5 text-gray-500">
                <input
                  type="number"
                  min={1}
                  disabled={!!pos.locked}
                  value={selected.pageRule.start}
                  onChange={(e) => {
                    const start = Math.max(1, Math.round(Number(e.target.value) || 1))
                    const curEnd = selected.pageRule?.type === 'range' ? selected.pageRule.end : start
                    updateSelectedStampPageRule({
                      type: 'range',
                      start,
                      end: Math.max(start, curEnd),
                    })
                  }}
                  className="w-11 border border-gray-200 dark:border-border dark:bg-secondary rounded px-1 py-0.5 text-xs"
                  title="起始页（从 1 开始）"
                />
                <span>-</span>
                <input
                  type="number"
                  min={1}
                  disabled={!!pos.locked}
                  value={selected.pageRule.end}
                  onChange={(e) => {
                    const end = Math.max(1, Math.round(Number(e.target.value) || 1))
                    const curStart = selected.pageRule?.type === 'range' ? selected.pageRule.start : 1
                    updateSelectedStampPageRule({
                      type: 'range',
                      start: Math.min(curStart, end),
                      end,
                    })
                  }}
                  className="w-11 border border-gray-200 dark:border-border dark:bg-secondary rounded px-1 py-0.5 text-xs"
                  title="结束页（从 1 开始）"
                />
              </span>
            )}
          </div>

          {/* 【FEAT-04】复制到多页 */}
          <select
            value=""
            onChange={(e) => {
              const v = e.target.value
              if (v === 'all' || v === 'odd' || v === 'even') duplicateSelectedToPages(v)
            }}
            title="复制到多页"
            className="border border-gray-200 rounded px-1.5 py-1 text-xs"
          >
            <option value="">复制到...</option>
            <option value="all">所有页</option>
            <option value="odd">奇数页</option>
            <option value="even">偶数页</option>
          </select>
        </>
      )}
    </div>
  )
}
