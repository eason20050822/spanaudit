import { useState } from 'react'
import { ArrowDownWideNarrow, Play, ShieldCheck, Square, ScanSearch } from 'lucide-react'
import {
  defaults,
  categories,
  target,
  validate,
  type Provider,
  type Risk,
  type AuditConfig,
  type Progress,
} from '../core/audit'
import { Dialog, Select } from './common'
export const severity = (n: number) => (n >= 75 ? 'high' : n >= 45 ? 'medium' : 'low')
export function RiskCard({ risk }: { risk: Risk }) {
  return (
    <div className="risk-card panel">
      <div className="risk-head">
        <ScanSearch size={16} />
        <b>AI 预审</b>
        <span className={'risk-score ' + severity(risk.score)}>{risk.score} 分</span>
        {Object.entries(categories).map(([k, label]) => (
          <span key={k}>
            {label}{' '}
            <strong className={severity(risk[k as keyof typeof categories])}>
              {risk[k as keyof typeof categories]}
            </strong>
          </span>
        ))}
      </div>
      <p>{risk.reason}</p>
    </div>
  )
}
export function AuditDialog({
  config,
  update,
  close,
  start,
  stop,
  progress,
  size,
  sort,
  canSort,
}: {
  config: AuditConfig
  update: (v: AuditConfig) => void
  close: () => void
  start: () => Promise<void>
  stop: () => void
  progress: Progress
  size: number
  sort: () => void
  canSort: boolean
}) {
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const { running, total, completed, failed, message } = progress
  function patch(p: Partial<AuditConfig>) {
    setError('')
    if (p.enabled === false && running) stop()
    update({ ...config, ...p, ...(p.enabled === false ? { apiKey: '', allowRemote: false } : {}) })
  }
  function provider(next: Provider) {
    const [endpoint, model] =
      next === 'llama'
        ? [defaults.endpoint, defaults.model]
        : next === 'ollama'
          ? ['http://127.0.0.1:11434/api/chat', '']
          : ['', '']
    patch({ provider: next, apiKey: '', model, endpoint, allowRemote: false })
  }
  let address
  try {
    address = target(config.endpoint, config.provider)
  } catch {
    /* Validation errors appear on start. */
  }
  const pending = running || sending
  async function submit() {
    try {
      validate(config)
      setSending(true)
      await start()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }
  return (
    <Dialog title="AI 预审设置" onClose={close}>
      <div className="dialog-body ai-settings">
        <div className="flex items-center justify-between">
          <b>启用 AI 预审</b>
          <label className="toggle">
            <input
              aria-label="启用 AI 预审"
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => patch({ enabled: e.target.checked })}
            />
            <i />
            {config.enabled ? '已启用' : '已关闭'}
          </label>
        </div>
        <p>
          只在手动启动时发送当前筛选队列的原文和 A/B
          实体字段。评语、文件名、关系和精修版均不发送。风险分仅供复核。
        </p>
        {config.enabled ? (
          <fieldset disabled={pending}>
            <label>
              接口类型
              <Select
                aria-label="接口类型"
                value={config.provider}
                onChange={(e) => provider(e.target.value as Provider)}
              >
                <option value="llama">llama-server · 本机</option>
                <option value="ollama">Ollama · 本机</option>
                <option value="compatible">兼容 API · Chat Completions</option>
              </Select>
            </label>
            <label>
              接口地址
              <input
                autoComplete="off"
                spellCheck={false}
                value={config.endpoint}
                placeholder="https://…/v1/chat/completions"
                onChange={(e) => patch({ endpoint: e.target.value, allowRemote: false, apiKey: '' })}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                模型名称
                <input
                  autoComplete="off"
                  value={config.model}
                  placeholder="服务中已加载的模型"
                  onChange={(e) => patch({ model: e.target.value })}
                />
              </label>
              <label>
                API Key
                <input
                  autoComplete="off"
                  type="password"
                  placeholder="可选，仅本次使用"
                  value={config.apiKey}
                  onChange={(e) => patch({ apiKey: e.target.value })}
                />
              </label>
            </div>
            {address && !address.local ? (
              <label className="remote-warning">
                <input
                  type="checkbox"
                  checked={config.allowRemote}
                  onChange={(e) => patch({ allowRemote: e.target.checked })}
                />
                允许将上述数据发送至 {new URL(address.url).origin}
              </label>
            ) : (
              <small>服务须允许当前页面的跨域请求，刷新后设置和密钥会清空。</small>
            )}
          </fieldset>
        ) : (
          <div className="local-hint">
            <ShieldCheck size={16} />
            默认关闭，所有核心审校功能均可断网使用
          </div>
        )}
        {total > 0 && (
          <div className="audit-status">
            <div>
              {running ? '正在预审' : '本次预审'}　成功 {completed} / {total}　失败 {failed}
            </div>
            <div className="track">
              <i style={{ width: ((completed + failed) * 100) / total + '%' }} />
            </div>
            {message && <p className="warn">{message}</p>}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          {canSort && (
            <button className="btn" onClick={sort}>
              <ArrowDownWideNarrow size={15} />
              按风险排序
            </button>
          )}
          {running ? (
            <button className="btn" onClick={stop}>
              <Square size={13} />
              停止预审
            </button>
          ) : config.enabled ? (
            <button className="btn primary" disabled={!size || sending} onClick={submit}>
              <Play size={14} />
              开始预审 · {size} 条
            </button>
          ) : (
            <button className="btn" onClick={close}>
              关闭设置
            </button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
