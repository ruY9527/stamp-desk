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
} from 'lucide-react'
import { useStampStore } from '../stores/useStampStore'
import {
  STAMP_SIZE_PRESETS,
  mmSizeToNormalized,
  normalizedSizeToMm,
} from '../../../core/pdfMath'

export function PropertyBar() {
  const selectedPlacedStampId = useStampStore((s) => s.selectedPlacedStampId)
  const selectedPlacedStampIds = useStampStore((s) => s.selectedPlacedStampIds)
  const pageStamps = useStampStore((s) => s.pageStamps)
  const currentPageSizePt = useStampStore((s) => s.currentPageSizePt)
  const updateSelectedStamp = useStampStore((s) => s.updateSelectedStamp)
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
            onClick={removeSelectedStamps}
            className="px-2 py-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1"
            title="删除选中的未锁定印章"
          >
            <Trash2 size={13} /> 删除
          </button>
        </div>
      ) : !pos ? (
        <span className="text-gray-400">点击画布上的印章以编辑属性（Shift+点击或空白框选可多选对齐）</span>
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
            title="物理尺寸预设"
            className="border border-gray-200 rounded px-1.5 py-1 text-xs disabled:opacity-40"
          >
            <option value="">尺寸预设</option>
            {STAMP_SIZE_PRESETS.map((p) => (
              <option key={p.label} value={`${p.widthMm}x${p.heightMm}`}>
                {p.label} ({p.widthMm}×{p.heightMm}mm)
              </option>
            ))}
          </select>

          {/* mm 宽高输入 */}
          <label className="flex items-center gap-1 text-gray-600">
            宽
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
            高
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

          {/* 透明度（拖动开始压入一次历史，拖动中不刷爆撤销栈） */}
          <label className="flex items-center gap-1 text-gray-600 dark:text-muted-foreground">
            透明度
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
            旋转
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
