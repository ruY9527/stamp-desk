/**
 * 【FEAT-31】内置自签名 P12 证书生成器弹窗
 * 复用 node-forge 纯 JS 生成标准 X.509 v3 + PKCS#12 证书，保存后自动回填证书路径。
 */
import { useEffect, useRef, useState } from 'react'
import { KeyRound, Loader2, X, ShieldAlert } from 'lucide-react'
import { toast } from './Toast'

interface GenerateCertModalProps {
  onClose: () => void
  onGenerated: (certPath: string, password: string) => void
}

export function GenerateCertModal({ onClose, onGenerated }: GenerateCertModalProps) {
  const [commonName, setCommonName] = useState('')
  const [organization, setOrganization] = useState('')
  const [organizationalUnit, setOrganizationalUnit] = useState('')
  const [validYears, setValidYears] = useState(3)
  const [password, setPassword] = useState('')
  const [confirmPwd, setConfirmPwd] = useState('')
  const [busy, setBusy] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const safeClose = () => {
    if (!busy) onClose()
  }

  const handleGenerate = async () => {
    if (!commonName.trim()) {
      toast.warning('请填写证书主体名称（姓名或企业名称）')
      return
    }
    if (!password) {
      toast.warning('请设置证书保护密码')
      return
    }
    if (password !== confirmPwd) {
      toast.warning('两次输入的密码不一致')
      return
    }

    setBusy(true)
    try {
      const savedPath = await window.electronAPI.generateSelfSignedCert({
        commonName: commonName.trim(),
        organization: organization.trim() || undefined,
        organizationalUnit: organizationalUnit.trim() || undefined,
        validYears,
        keySize: 2048,
        password,
      })
      if (savedPath) {
        toast.success(`自签名 P12 证书已保存：${savedPath.split(/[/\\]/).pop()}`)
        if (mountedRef.current) {
          onGenerated(savedPath, password)
          onClose()
        }
      }
    } catch (err) {
      toast.error('生成证书失败：' + (err instanceof Error ? err.message : '未知错误'))
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" onClick={safeClose}>
      <div
        className="bg-white dark:bg-card dark:text-foreground rounded-xl shadow-2xl w-[460px] max-w-[95vw] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-11 px-4 flex items-center justify-between border-b border-gray-200 dark:border-border">
          <span className="font-medium text-sm flex items-center gap-1.5">
            <KeyRound size={15} className="text-emerald-600" /> 生成自签名 P12 证书
          </span>
          <button
            onClick={safeClose}
            disabled={busy}
            className="p-1 text-gray-500 hover:text-gray-800 disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 flex gap-2">
            <ShieldAlert size={15} className="shrink-0 mt-0.5" />
            <span>
              自签名证书适用于内部防篡改留痕与功能测试；对外具备法定效力的电子签章请使用权威 CA 机构颁发的数字证书。
            </span>
          </div>

          <label className="block">
            <span className="text-gray-600 dark:text-muted-foreground">主体名称 CN *</span>
            <input
              value={commonName}
              onChange={(e) => setCommonName(e.target.value)}
              placeholder="例如：XX科技有限公司 / 张三"
              className="w-full mt-1 border rounded px-2.5 py-1.5 text-sm dark:bg-secondary dark:border-border"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-gray-600 dark:text-muted-foreground">组织 O（可选）</span>
              <input
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                placeholder="公司全称"
                className="w-full mt-1 border rounded px-2 py-1.5 text-sm dark:bg-secondary dark:border-border"
              />
            </label>
            <label className="block">
              <span className="text-gray-600 dark:text-muted-foreground">部门 OU（可选）</span>
              <input
                value={organizationalUnit}
                onChange={(e) => setOrganizationalUnit(e.target.value)}
                placeholder="法务部 / 财务部"
                className="w-full mt-1 border rounded px-2 py-1.5 text-sm dark:bg-secondary dark:border-border"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-gray-600 dark:text-muted-foreground">有效期（年）</span>
            <select
              value={validYears}
              onChange={(e) => setValidYears(Number(e.target.value))}
              className="w-full mt-1 border rounded px-2 py-1.5 text-sm dark:bg-secondary dark:border-border"
            >
              {[1, 2, 3, 5, 10].map((y) => (
                <option key={y} value={y}>{y} 年</option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-gray-600 dark:text-muted-foreground">保护密码 *</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="设置 P12 密码"
                className="w-full mt-1 border rounded px-2 py-1.5 text-sm dark:bg-secondary dark:border-border"
              />
            </label>
            <label className="block">
              <span className="text-gray-600 dark:text-muted-foreground">确认密码 *</span>
              <input
                type="password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                placeholder="再次输入密码"
                className="w-full mt-1 border rounded px-2 py-1.5 text-sm dark:bg-secondary dark:border-border"
              />
            </label>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-gray-200 dark:border-border flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 text-sm border rounded hover:bg-gray-50 dark:border-border"
          >
            取消
          </button>
          <button
            onClick={() => void handleGenerate()}
            disabled={busy}
            className="px-4 py-1.5 text-sm bg-emerald-600 text-white rounded hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {busy ? '正在生成 RSA 密钥...' : '生成并保存 .p12'}
          </button>
        </div>
      </div>
    </div>
  )
}
