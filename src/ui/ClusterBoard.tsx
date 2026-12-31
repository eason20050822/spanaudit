import { useState, useRef, useLayoutEffect, type CSSProperties } from 'react'
import { ArrowUpRight, GitFork, GitMerge, Layers3, Search, TriangleAlert } from 'lucide-react'
import { ignoreShortcut } from '../core/batch'
import { segment } from '../core/align'
import { reasons, pending, type GroupEdit } from '../core/groupEdit'
import type { GroupReview } from '../core/groupReview'
import type { Group, Cluster } from '../core/groups'
import type { Inspect, VersionKey } from './GroupWorkspace'
import { causes, type Cause } from '../core/causes'
import type { Prefill } from '../core/diagnosis'
import { Dialog, Select, ink } from './common'

function useBoardKey(fn: (key: string) => void) {
  useLayoutEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.repeat ||
        ignoreShortcut(e) ||
        document.querySelector('dialog[open],.queue-shade')
      )
        return
      fn(e.key.toLowerCase())
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  })
}
type Props = {
  data: GroupReview
  draft?: Prefill
  version: VersionKey
  setVersion: (s: VersionKey) => void
  busy: boolean
  apply: (edit: GroupEdit) => void
  initial?: Inspect
  showGraph: () => void
}
const palette = [
  '#70d9ff',
  '#66e7bd',
  '#e6b37c',
  '#af9aff',
  '#f48fb4',
  '#90d995',
  '#a5b6ff',
  '#f3d67f',
  '#f69982',
]
const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id])
const typeLabels = { over: '疑似同名误合并', under: '疑似漏合并' }
const hues = (g: Group) =>
  new Map(g.clusters.map((c, i) => [c.id, palette[i] ?? 'hsl(' + ((i * 137.5) % 360) + ' 85% 75%)']))
function Documents({
  g,
  selected,
  pick,
  colors,
  subset,
}: {
  g: Group
  selected?: string
  pick: (id: string) => void
  colors: Map<string, string>
  subset: string[]
}) {
  const [doc, setDoc] = useState('')
  useBoardKey((key) => {
    if (key !== '[' && key !== ']') return
    const options = ['', ...g.docs.map((d) => d.id)]
    setDoc((d) => options[(options.indexOf(d) + (key === '[' ? -1 : 1) + options.length) % options.length])
  })
  return (
    <>
      <div className="g-row doc-tabs">
        <button className={doc === '' ? 'on' : ''} onClick={() => setDoc('')}>
          全部文档
        </button>
        {g.docs.map((d) => (
          <button key={d.id} className={doc === d.id ? 'on' : ''} onClick={() => setDoc(d.id)}>
            {d.id}
          </button>
        ))}
      </div>
      <div className="docs-body scroll">
        {g.docs
          .filter((d) => !doc || d.id === doc)
          .map((d) => {
            const ms = g.mentions.filter((m) => m.doc === d.id)
            const pieces = segment(
              d.text,
              ms.map((m) => ({ ...m, mention_id: m.id, mention: m.surface, label: m.entity })),
            )
            return (
              <article key={d.id} className="group-doc">
                <div className="g-row">
                  <b>{d.id}</b>
                  <h3>{d.title || '原文'}</h3>
                  <small>{ms.length} 个提及</small>
                </div>
                <p>
                  {pieces.map(({ active, text, start }) => {
                    if (!active.length) return text
                    const j = active.findIndex((m) => m.label === selected)
                    const entity = active[Math.max(j, 0)]
                    return (
                      <button
                        key={start}
                        className={
                          'cluster-mark ' +
                          (j >= 0 ? 'focus ' : '') +
                          (active.some((m) => subset.includes(m.mention_id!)) ? 'checked' : '')
                        }
                        style={
                          {
                            ...ink(colors.get(entity.label)!),
                            boxShadow:
                              active.length > 1
                                ? '0 2px ' + colors.get(active[(Math.max(0, j) + 1) % active.length].label)
                                : undefined,
                          } as CSSProperties
                        }
                        title={active
                          .map((m) => m.label + ' · ' + m.mention_id + ' · ' + m.mention)
                          .join('\n')}
                        onClick={() => pick(active[(j + 1) % active.length].label)}
                      >
                        {text}
                        <small>{entity.label}</small>
                      </button>
                    )
                  })}
                </p>
              </article>
            )
          })}
      </div>
    </>
  )
}

function SplitPanel({
  draft,
  g,
  c,
  editable,
  busy,
  apply,
  subset,
  setSubset,
  alert,
  color,
}: {
  g: Group
  c: Cluster
  editable: boolean
  busy: boolean
  apply: Props['apply']
  subset: string[]
  setSubset: (xs: string[]) => void
  alert: string
  color: string
  draft?: Prefill
}) {
  const [name, setName] = useState('')
  const [reason, setReason] = useState<keyof typeof reasons | ''>(
    draft?.kind === 'split' && draft.source === c.id ? draft.reason : '',
  )
  const [confirm, setConfirm] = useState<Record<string, string>>({})
  const queue = pending(g, c)
  const ms = g.mentions.filter((m) => m.entity === c.id)
  const valid = subset.length > 0 && subset.length < ms.length
  const enabled = valid && queue.every((q) => confirm[q.key])
  const splitRef = useRef<HTMLDivElement>(null)
  useBoardKey((key) => {
    if (key !== 's' || busy || !editable) return
    if (enabled) apply({ kind: 'split', source: c.id, members: subset, name, reason, confirm })
    else {
      const missing = valid ? '.manual-bind select' : '.member-list input:not(:disabled)'
      splitRef.current?.querySelector<HTMLElement>(missing)?.focus()
    }
  })
  return (
    <div className="split scroll" ref={splitRef}>
      <header className="g-row">
        <h2>提及归属</h2>
        <span className="mono" style={{ color }}>
          {c.id}
        </span>
      </header>
      <h2>{c.name}</h2>
      {alert && (
        <div className="g-alert">
          <TriangleAlert size={14} />
          {alert}
        </div>
      )}
      <p className="muted">
        {editable && ms.length > 1
          ? '勾选要移至新簇的提及。'
          : editable
            ? '合并时请在实体簇列表中勾选多个簇。'
            : '原始版本只读，切换至精修版后可编辑。'}
      </p>
      <div className="member-list">
        {ms.map((m) => {
          const chars = Array.from(g.docs.find((d) => d.id === m.doc)!.text)
          return (
            <label key={m.id} className={subset.includes(m.id) ? 'chosen' : ''}>
              {editable && (
                <input
                  aria-label={'拆分提及 ' + m.id}
                  type="checkbox"
                  disabled={busy || ms.length < 2}
                  checked={subset.includes(m.id)}
                  onChange={() => setSubset(toggle(subset, m.id))}
                />
              )}
              <div>
                <small>
                  {m.doc}　{m.id}　[{m.start}, {m.end})
                </small>
                <p>
                  {chars.slice(Math.max(0, m.start - 10), m.start).join('')}
                  <b style={{ color }}>{m.surface}</b>
                  {chars.slice(m.end, m.end + 14).join('')}
                </p>
              </div>
            </label>
          )
        })}
      </div>
      {editable && ms.length > 1 && (
        <div className="split-form">
          <label>
            新簇名称
            <input placeholder="默认使用选中提及" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            冲突溯因
            <Select
              aria-label="冲突溯因"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value as typeof reason)
                e.target.blur()
              }}
            >
              <option value="">不指定原因</option>
              {Object.entries(reasons).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · {k}
                </option>
              ))}
            </Select>
          </label>
          {!!queue.length && (
            <div className="manual-bind">
              <b>待人工确认 · {queue.length} 个端点</b>
              <p>绑定缺失或与原簇冲突。请选择支撑提及，关系将跟随该提及。</p>
              {queue.map(({ edge, side, key }) => (
                <label key={key}>
                  {edge.id} · {edge.head} {edge.predicate} {edge.tail} · {side === 'head' ? '头' : '尾'}端
                  <small>{edge.support[0]?.text}</small>
                  <Select
                    aria-label={'确认 ' + edge.id + ' ' + side}
                    value={confirm[key] ?? ''}
                    onChange={(e) => setConfirm({ ...confirm, [key]: e.target.value })}
                  >
                    <option value="">请选择提及</option>
                    {ms.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.doc} · {m.id} {m.surface} → {subset.includes(m.id) ? '新簇' : '原簇'}
                      </option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
          )}
          <button
            className="btn primary"
            title="拆分选中提及 (S)"
            disabled={!enabled || busy}
            onClick={() => apply({ kind: 'split', source: c.id, members: subset, name, reason, confirm })}
          >
            <GitFork size={16} />
            拆分实体{subset.length ? ' · ' + subset.length : ''}
          </button>
          {subset.length === ms.length && <small className="warn">原簇至少需要保留一个提及</small>}
        </div>
      )}
    </div>
  )
}

export function ClusterBoard({ data, version, setVersion, busy, apply, initial, showGraph, draft }: Props) {
  const [proposed, setProposed] = useState<GroupEdit>()
  const g = data[version]!
  const editable = version === 'current'
  const flags = editable
    ? data.alerts
    : version === 'original' && data.baseline
      ? { over: data.baseline.over, under: data.baseline.fragmented }
      : { over: [], under: [] }
  const colors = hues(g)
  const [selected, setSelected] = useState(
    (draft?.kind === 'merge' ? draft.ids[0] : draft?.source) ||
      initial?.id ||
      flags.over[0] ||
      flags.under[0] ||
      g.clusters[0]?.id,
  )
  const [filter, setFilter] = useState(
    initial?.kind === 'over' || initial?.kind === 'under' ? initial.kind : '',
  )
  const [query, setQuery] = useState('')
  const [merge, setMerge] = useState<string[]>(draft?.kind === 'merge' ? draft.ids : [])
  const [mergeReason, chooseReason] = useState<Cause | ''>('')
  function chooseClusters(ids: string[]) {
    chooseReason('')
    setMerge(ids)
  }
  const submitMerge = () =>
    commit({ kind: 'merge', ids: merge, ...(mergeReason ? { reason: mergeReason } : {}) })
  const [subset, setSubset] = useState<string[]>(draft?.kind === 'split' ? draft.members : [])
  const c = g.clusters.find((c) => c.id === selected) ?? g.clusters[0]
  function pick(id: string) {
    if (selected !== id) setSubset([])
    setSelected(id)
  }
  const alert = (id: string) =>
    [flags.over.includes(id) && typeLabels.over, flags.under.includes(id) && typeLabels.under]
      .filter(Boolean)
      .join(' · ')
  const visible = g.clusters.filter(
    (c) =>
      (filter === 'over'
        ? flags.over.includes(c.id)
        : filter === 'under'
          ? flags.under.includes(c.id)
          : true) &&
      [c.id, c.name, ...c.aliases].join(' ').toLowerCase().includes(query.toLowerCase().trim()),
  )
  const clusterItems = useRef<HTMLDivElement>(null)
  useBoardKey((key) => {
    if (key !== 'm' || !editable || busy) return
    if (merge.length >= 2) submitMerge()
    else clusterItems.current?.querySelector<HTMLInputElement>('input:not(:checked)')?.focus()
  })
  const total = data.history.past.length
  const last = data.history.past.at(-1)
  function commit(edit: GroupEdit) {
    if (draft) {
      setProposed(edit.kind === 'merge' && draft.kind === 'merge' ? { ...edit, reason: draft.reason } : edit)
      return
    }
    send(edit)
  }
  function send(edit: GroupEdit) {
    setProposed(undefined)
    apply(edit)
    chooseClusters([])
    setFilter('')
    setSubset([])
    setQuery('')
    if (edit.kind === 'merge') pick(edit.ids[0])
  }
  return (
    <div className="cluster-layout">
      {proposed && (
        <Dialog title="确认人工修订" onClose={() => setProposed(undefined)}>
          <div className="dialog-body">
            <div className="g-kicker">
              {g.id} · {proposed.kind === 'merge' ? '合并' : '拆分'}
            </div>
            <h3>
              {proposed.kind === 'merge'
                ? '合并至 ' + proposed.ids[0]
                : '移出 ' + proposed.source + ' · ' + (proposed.name || '自动命名')}
            </h3>
            <p>
              {proposed.kind === 'merge'
                ? proposed.ids.map((id) => id + ' · ' + g.clusters.find((c) => c.id === id)?.name).join(' + ')
                : proposed.members
                    .map((id) => {
                      const m = g.mentions.find((m) => m.id === id)!
                      return m.doc + ' / ' + m.id + ' · ' + m.surface
                    })
                    .join('、')}
            </p>
            {proposed.kind === 'merge' ? (
              <label>
                合并溯因
                <Select
                  aria-label="合并溯因"
                  value={proposed.reason ?? ''}
                  onChange={(e) =>
                    setProposed({ ...proposed, reason: (e.target.value as Cause) || undefined })
                  }
                >
                  <option value="">不指定原因</option>
                  {Object.entries(causes).map(([key, value]) => (
                    <option value={key} key={key}>
                      {value}
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              proposed.reason && <p>冲突溯因　{reasons[proposed.reason]}</p>
            )}
            <p>仅在确认后修改实体簇及相关关系端点，支持撤销。</p>
            <div className="dialog-actions">
              <button className="btn" onClick={() => setProposed(undefined)}>
                返回核对
              </button>
              <button className="btn primary" disabled={busy} onClick={() => send(proposed)}>
                确认提交修订
              </button>
            </div>
          </div>
        </Dialog>
      )}
      <section className="cluster-list">
        <div className="cluster-head">
          <header className="g-row">
            <Layers3 size={17} />
            <h2>实体簇</h2>
            <span className="g-count">{g.clusters.length}</span>
          </header>
          <label className="g-search">
            <Search size={15} />
            <input
              type="search"
              aria-label="查找实体簇"
              placeholder="名称、别名或 ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="g-row cluster-filter">
            {[
              ['', '全部'],
              ['over', '误合并 ' + flags.over.length],
              ['under', '漏合并 ' + flags.under.length],
            ].map(([k, v]) => (
              <button
                className={filter === k ? 'on' : ''}
                key={k}
                onClick={() => {
                  setFilter(k)
                  if (k) pick((k === 'over' ? flags.over : flags.under)[0] ?? selected)
                }}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
        <div className="cluster-items scroll" ref={clusterItems}>
          {visible.map((node) => {
            const docs = new Set(g.mentions.filter((m) => m.entity === node.id).map((m) => m.doc))
            const names = node.aliases.filter((a) => a !== node.name)
            return (
              <div
                key={node.id}
                className={'cluster-item ' + (c?.id === node.id ? 'active' : '')}
                style={ink(colors.get(node.id)!)}
              >
                {editable && (
                  <input
                    type="checkbox"
                    aria-label={'合并簇 ' + node.id}
                    checked={merge.includes(node.id)}
                    disabled={busy}
                    onChange={() => chooseClusters(toggle(merge, node.id))}
                  />
                )}
                <button onClick={() => pick(node.id)} title={[node.id, node.name, ...names].join(' · ')}>
                  <div className="g-row">
                    <i />
                    <strong>{node.name}</strong>
                    <span className="mono">{node.id}</span>
                  </div>
                  {!!names.length && <div className="aliases truncate">{names.join('、')}</div>}
                  <small>
                    {docs.size} 篇 · {node.members.length} 次提及 · {node.degree} 条关系
                  </small>
                  {alert(node.id) && (
                    <div className="g-alert">
                      <TriangleAlert size={13} />
                      {alert(node.id)}
                    </div>
                  )}
                </button>
              </div>
            )
          })}
          {!visible.length && <p className="muted">没有匹配的实体簇</p>}
        </div>
        {editable && (
          <footer>
            {!!merge.length && (
              <small>
                合并后保留 {merge[0]} ·{' '}
                <button className="accent" onClick={() => chooseClusters([])}>
                  清空
                </button>
              </small>
            )}
            {merge.length >= 2 && !draft && (
              <Select
                aria-label="合并冲突原因"
                value={mergeReason}
                onChange={(e) => {
                  chooseReason(e.target.value as Cause | '')
                  e.target.blur()
                }}
              >
                <option value="">合并原因（可选）</option>
                {Object.entries(causes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            )}
            <button
              className={'btn ' + (merge.length >= 2 ? 'primary' : '')}
              title="合并勾选的实体簇 (M)"
              disabled={busy || merge.length < 2}
              onClick={submitMerge}
            >
              <GitMerge size={16} />
              合并实体 · {merge.length}
            </button>
          </footer>
        )}
      </section>
      <section className="group-docs">
        <header className="g-row">
          <div>
            <h2>文档对照</h2>
            <p>
              {g.docs.length} 篇文档　{g.mentions.length} 个提及　{g.edges.length} 条关系
            </p>
          </div>
          <Select
            aria-label="图谱版本"
            value={version}
            onChange={(e) => setVersion(e.target.value as VersionKey)}
          >
            <option value="current">{data.dual ? '裁决方案' : 'Resolved Gold'}</option>
            {data.reference && <option value="reference">A · 参照图</option>}
            <option value="original">{data.reference ? 'B · ' : ''}原图</option>
          </Select>
        </header>
        <Documents
          g={g}
          colors={colors}
          selected={c?.id}
          subset={subset}
          pick={(id) => {
            pick(id)
            setFilter('')
            setQuery('')
          }}
        />
        <footer className="g-row">
          <span>
            {total ? total + ' 次精修' : data.archived ? '继承 ' + data.archived + ' 次精修' : '尚未精修'}
            {last?.kind === 'split'
              ? ' · 拆分 ' + last.source + (last.reason ? ' · ' + reasons[last.reason] : '')
              : last?.kind === 'merge'
                ? ' · 合并 ' + last.ids.join(' + ') + (last.reason ? ' · ' + causes[last.reason] : '')
                : last?.kind === 'adopt'
                  ? ' · 采纳 ' + last.side
                  : last?.kind === 'retarget'
                    ? ' · 调整端点 ' + last.edge
                    : last
                      ? ' · 已确认自定义裁决'
                      : ''}
          </span>
          <button className="g-row" onClick={showGraph}>
            {data.moved.length} 条边已重分配 <ArrowUpRight size={14} />
          </button>
        </footer>
      </section>
      {c ? (
        <SplitPanel
          draft={draft}
          key={c.id + '-' + total}
          g={g}
          c={c}
          alert={alert(c.id)}
          color={colors.get(c.id)!}
          editable={editable}
          apply={commit}
          busy={busy}
          subset={subset}
          setSubset={setSubset}
        />
      ) : (
        <p className="muted">本组没有实体簇</p>
      )}
    </div>
  )
}
