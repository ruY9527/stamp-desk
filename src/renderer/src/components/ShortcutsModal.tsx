/**
 * 快捷键速查弹窗（FEAT-15）
 * 用 @radix-ui/react-dialog 展示所有已支持的快捷键，按 ? 键或工具栏按钮触发。
 */
import * as Dialog from '@radix-ui/react-dialog'
import { X, Keyboard } from 'lucide-react'

interface ShortcutRow {
  category: string
  items: { keys: string; desc: string }[]
}

const SHORTCUTS: ShortcutRow[] = [
  {
    category: '编辑',
    items: [
      { keys: 'Ctrl/Cmd + Z', desc: '撤销上一步操作' },
      { keys: 'Ctrl/Cmd + Shift + Z', desc: '重做' },
      { keys: 'Ctrl/Cmd + Y', desc: '重做（备选）' },
      { keys: 'Ctrl/Cmd + C', desc: '复制选中的印章' },
      { keys: 'Ctrl/Cmd + V', desc: '粘贴印章' },
      { keys: 'Ctrl/Cmd + A', desc: '全选当前页未锁定印章' },
      { keys: 'Delete / Backspace', desc: '删除选中的印章' },
    ],
  },
  {
    category: '画布',
    items: [
      { keys: '方向键', desc: '微调选中印章位置' },
      { keys: 'Shift + 方向键', desc: '大幅移动印章（10 倍步长）' },
      { keys: 'Shift + 拖动旋转手柄', desc: '旋转按 15° 吸附' },
      { keys: 'Ctrl/Cmd + 滚轮', desc: '缩放页面' },
      { keys: '点击空白处', desc: '取消印章选中' },
    ],
  },
  {
    category: '页面与文件',
    items: [
      { keys: '页码输入框 + Enter', desc: '跳转到指定页' },
      { keys: 'Ctrl/Cmd + F', desc: '文档内全文搜索并一键落章' },
      { keys: 'Ctrl/Cmd + K', desc: '打开全局快捷命令面板' },
      { keys: '?', desc: '打开本快捷键速查' },
      { keys: '拖拽 PDF / 模板包到窗口', desc: '打开 PDF、图片转 PDF 或导入 .sdtemplate.json' },
    ],
  },
]

export function ShortcutsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] max-h-[86vh] overflow-auto bg-white dark:bg-card rounded-xl shadow-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <Dialog.Title className="flex items-center gap-2 text-lg font-semibold text-gray-800 dark:text-foreground">
              <Keyboard size={20} className="text-blue-500" /> 快捷键速查
            </Dialog.Title>
            <Dialog.Close className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-foreground">
              <X size={20} />
            </Dialog.Close>
          </div>

          <Dialog.Description className="sr-only">
            StampDesk 支持的所有键盘快捷键一览
          </Dialog.Description>

          <div className="space-y-5">
            {SHORTCUTS.map((group) => (
              <section key={group.category}>
                <h3 className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide mb-2">
                  {group.category}
                </h3>
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <div
                      key={item.keys}
                      className="flex items-center justify-between py-1.5 border-b border-gray-100 dark:border-border last:border-0"
                    >
                      <span className="text-sm text-gray-600 dark:text-muted-foreground">{item.desc}</span>
                      <kbd className="px-2 py-0.5 text-xs font-mono bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border rounded text-gray-700 dark:text-secondary-foreground">
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
