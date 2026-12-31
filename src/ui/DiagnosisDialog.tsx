import { useEffect, useRef, useState } from 'react'
import { ClipboardPen, Play, ShieldCheck, Square } from 'lucide-react'
import { defaults, type Provider } from '../core/audit'
import {
  actions,
  localAddress,
  prefill,
  type LocalModel,
  type Prefill,
  type Suggestion,
} from '../core/diagnosis'
import type { DiagnosticContext } from '../core/diagnosticContext'
import { causes } from '../core/causes'
import type { Group } from '../core/groups'
import { rpc } from '../client'
import type { Action } from '../rpc'
import { Dialog, Select } from './common'

export const localDefaults: LocalModel = {
  enabled: false,
  provider: 'llama',
  model: defaults.model,
  endpoint: defaults.endpoint,
  apiKey: '',
}
type Props = {
  project: string
  group: Group
  config: LocalModel
  change: (c: LocalModel) => void
  close: () => void
  fill: (value: Prefill) => void
}
type Answer = { result?: Suggestion; error?: string }
const riskName = { over: '疑似误合并', under: '疑似漏合并', both: '拆合冲突' }
function Draft({
  context: ctx,
  result: r,
  fill,
  busy,
}: {
  context: DiagnosticContext
  result: Suggestion
  fill: Props['fill']
  busy: boolean
}) {
  const [part, setPart] = useState(1)
  const ids = new Map(ctx.payload.mentions.map((m, i) => [m.id, ctx.mids[i] + ' · ' + m.surface]))
  const group = (ms: string[]) => ms.map((m) => ids.get(m)).join('，')
  return (
    <section className="ai-draft">
      <div className="g-row">
        <b>建议草稿</b>
        <strong>{actions[r.action]}</strong>
        <span>{causes[r.cause]}</span>
      </div>
      <p>{r.reason}</p>
      {ctx.payload.sentences
        .filter((s) => r.evidence.includes(s.id))
        .map((s) => (
          <blockquote key={s.id}>
            <span className="mono">
              {s.id} · {ctx.docs[Number(s.doc.slice(1)) - 1]}
            </span>{' '}
            {s.text}
          </blockquote>
        ))}
      {r.action === 'SPLIT' && (
        <>
          <label>
            选一组移入新簇
            <Select
              aria-label="建议拆分分组"
              disabled={busy}
              value={part}
              onChange={(e) => setPart(Number(e.target.value))}
            >
              {r.groups.map((ms, i) => (
                <option key={i} value={i}>
                  {'第 ' + (i + 1) + ' 组 · ' + group(ms)}
                </option>
              ))}
            </Select>
          </label>
          {r.groups.map((ms, i) => (
            <p key={i}>
              {i === part ? '移出' : '保留'} · {group(ms)}
            </p>
          ))}
          {r.groups.length > 2 && <small>每次预填一个新簇，其余分组请继续人工核对。</small>}
        </>
      )}
      {r.action === 'MERGE' && (
        <p>候选簇　{ctx.ids.filter((_, i) => r.merge_ids.includes('C' + (i + 1))).join(' + ')}</p>
      )}
      {(r.action === 'SPLIT' || r.action === 'MERGE') && (
        <button className="btn" disabled={busy} onClick={() => fill(prefill(ctx, r, part))}>
          <ClipboardPen size={15} />
          {r.action === 'SPLIT' ? '按建议预填拆分' : '按建议预填合并'}
        </button>
      )}
      <small>建议不会写入金标。预填后请核对提及、证据与端点并手动提交。</small>
    </section>
  )
}

export function DiagnosisDialog({ project, group: g, config, change, close, fill }: Props) {
  const [preview, setPreview] = useState<Action['diagnosticPreview'][1]>()
  const [selected, select] = useState(0)
  const [error, setError] = useState('')
  const [answers, setAnswers] = useState(new Map<number, Answer>())
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('')
  const generation = useRef(0)
  useEffect(() => {
    let mounted = true
    void rpc('diagnosticPreview', { project, id: g.id })
      .then((v) => {
        if (mounted) setPreview(v)
      })
      .catch((e) => {
        if (mounted) setError(e.message)
      })
    return () => {
      mounted = false
      generation.current++
      void rpc('cancelDiagnosis', { discard: true })
    }
  }, [project, g.id])
  function stop() {
    generation.current++
    setRunning(false)
    setStatus('已停止')
    void rpc('cancelDiagnosis', { discard: false })
  }
  function patch(p: Partial<LocalModel>) {
    setError('')
    setStatus('')
    setAnswers(new Map())
    change({ ...config, ...p, ...(p.enabled === false ? { apiKey: '' } : {}) })
  }
  function useProvider(provider: Provider) {
    const [endpoint, model] =
      provider === 'ollama'
        ? ['http://127.0.0.1:11434/api/chat', '']
        : provider === 'llama'
          ? [defaults.endpoint, defaults.model]
          : ['', '']
    patch({ provider, endpoint, model, apiKey: '' })
  }
  const cases = preview?.cases ?? []
  const current = cases[selected],
    ctx = current?.context
  const ready = cases.flatMap((c, i) => (c.context ? [i] : []))
  const answer = answers.get(selected)
  async function run(positions: number[]) {
    if (!preview || running || !positions.length) return
    setError('')
    try {
      localAddress(config)
    } catch (e) {
      setError((e as Error).message)
      return
    }
    const token = ++generation.current
    setRunning(true)
    const next = new Map(answers)
    for (const i of positions) next.delete(i)
    setAnswers(new Map(next))
    let done = 0,
      failed = 0
    for (const index of positions) {
      if (token !== generation.current) return
      setStatus('正在诊断 ' + (done + 1) + ' / ' + positions.length)
      try {
        const result = await rpc('diagnose', { ticket: preview.ticket, config, index })
        next.set(index, { result })
      } catch (e) {
        next.set(index, { error: (e as Error).message })
        failed++
      }
      if (token !== generation.current) return
      done++
      setAnswers(new Map(next))
    }
    setStatus('完成 ' + (done - failed) + ' / ' + positions.length + (failed ? ' · 失败 ' + failed : ''))
    setRunning(false)
  }
  return (
    <Dialog title="本机冲突诊断" onClose={close}>
      <div className="dialog-body ai-settings diagnosis">
        <div className="g-row">
          <b>启用本机模型</b>
          <label className="toggle">
            <input
              aria-label="启用本机模型"
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => {
                if (running) stop()
                patch({ enabled: e.target.checked })
              }}
            />
            <i />
            {config.enabled ? '已启用' : '已关闭'}
          </label>
        </div>
        <p>
          只对本组高风险跨文档候选发送相关句子与三元组摘要。组号、文档 ID 和提及 ID
          均不发送。关闭窗口会清除本次建议。
        </p>
        {!config.enabled ? (
          <div className="local-hint">
            <ShieldCheck size={16} />
            默认关闭，仅允许本机回环地址。启用后仍需手动发起请求。
          </div>
        ) : (
          <>
            <fieldset disabled={running}>
              <label>
                本机服务
                <Select
                  aria-label="本机服务"
                  value={config.provider}
                  onChange={(e) => useProvider(e.target.value as Provider)}
                >
                  <option value="llama">llama-server</option>
                  <option value="ollama">Ollama</option>
                  <option value="compatible">本机兼容 API</option>
                </Select>
              </label>
              <label>
                接口地址
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={config.endpoint}
                  onChange={(e) => patch({ endpoint: e.target.value, apiKey: '' })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label>
                  模型名称
                  <input
                    autoComplete="off"
                    placeholder="已加载的模型"
                    value={config.model}
                    onChange={(e) => patch({ model: e.target.value })}
                  />
                </label>
                <label>
                  API Key
                  <input
                    autoComplete="off"
                    type="password"
                    placeholder="可选，不保存"
                    value={config.apiKey}
                    onChange={(e) => patch({ apiKey: e.target.value })}
                  />
                </label>
              </div>
              <small>服务需支持跨域和结构化输出。请确认本机服务不转发数据。刷新或切换项目会重置设置。</small>
            </fieldset>
            <section className="diagnosis-scope">
              <div className="g-row">
                <b>{g.id}</b>
                <span>高风险候选 {cases.length}</span>
              </div>
              {!preview ? (
                <p>正在检索…</p>
              ) : !current ? (
                <p>没有需要诊断的跨文档候选。</p>
              ) : (
                <>
                  <Select
                    aria-label="诊断候选簇"
                    value={selected}
                    onChange={(e) => select(Number(e.target.value))}
                  >
                    {cases.map(({ target: t }, i) => (
                      <option key={i} value={i}>
                        {[t.focus, ...t.related].join(' + ')} ·{' '}
                        {g.clusters.find((c) => c.id === t.focus)?.name} · {riskName[t.risk]}
                        {answers.get(i)?.result ? ' · 已诊断' : answers.get(i)?.error ? ' · 失败' : ''}
                      </option>
                    ))}
                  </Select>
                  {ctx ? (
                    <details>
                      <summary>
                        请求数据预览 · {ctx.payload.sentences.length} 句 / {ctx.payload.triples.length} 条关系
                      </summary>
                      <pre className="scroll">{JSON.stringify(ctx.payload, null, 2)}</pre>
                    </details>
                  ) : (
                    <p className="warn">{current.error}</p>
                  )}
                  {!!ctx?.omitted && <small>只取前 32 条相关关系，另有 {ctx.omitted} 条未发送。</small>}
                </>
              )}
            </section>
            {ctx && answer?.result && (
              <Draft key={selected} context={ctx} result={answer.result} busy={running} fill={fill} />
            )}
            {answer?.error && <p role="alert">{answer.error}</p>}
            {status && <p role="status">{status}</p>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          {running ? (
            <button className="btn" onClick={stop}>
              <Square size={14} />
              停止诊断
            </button>
          ) : config.enabled ? (
            <>
              {ready.length > 1 && (
                <button className="btn" onClick={() => void run(ready)}>
                  诊断本组 · {ready.length}
                </button>
              )}
              <button className="btn primary" disabled={!ctx} onClick={() => void run([selected])}>
                <Play size={14} />
                诊断当前候选
              </button>
            </>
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
