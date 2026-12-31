import { useState } from 'react'
import { Check, CheckCheck, GitCompareArrows, PencilLine, Scale, ArrowRight } from 'lucide-react'
import type { Plan, Unit } from '../core/adjudication'
import type { GroupReview } from '../core/groupReview'
import type { Group, Mention } from '../core/groups'
import type { Revision } from '../core/groupEdit'
import { causes, statusText, type BatchRow } from '../core/batch'
import { Scores } from './AgreementDashboard'
import { Select } from './common'

type Apply = (command: Revision) => void
const label = (value: string) =>
  Object.hasOwn(causes, value) ? causes[value as keyof typeof causes] : value || '未填'
const stateName = (value: string) =>
  Object.hasOwn(statusText, value) ? statusText[value as keyof typeof statusText] : ''
function Quote({ m, g }: { m: Mention; g: Group }) {
  const t = Array.from(g.docs.find((d) => d.id === m.doc)!.text)
  return (
    <div className="decision-quote">
      <span className="mono">
        {m.doc} · {m.id}
      </span>
      <span>
        {m.start > 17 ? '…' : ''}
        {t.slice(Math.max(0, m.start - 17), m.start).join('')}
        <mark>{m.surface}</mark>
        {t.slice(m.end, m.end + 28).join('')}
        {t.length > m.end + 28 ? '…' : ''}
      </span>
    </div>
  )
}
function columnEdges(p: Plan, unit: Unit, side: 'base' | 'a' | 'b') {
  if (p.whole) return p[side].edges
  const ids = new Set(unit.edges)
  if (side === 'a') return p.a.edges.filter((e) => ids.has(e.id))
  const mapped = new Set(
    side === 'b'
      ? p.metric.relations.aligned.filter((m) => ids.has(m.a)).map((m) => m.b)
      : p.fromA.relations.aligned.filter((m) => ids.has(m.b)).map((m) => m.a),
  )
  return p[side].edges.filter((e) => mapped.has(e.id))
}
function Partition({ plan: p, unit: u, side }: { plan: Plan; unit: Unit; side: 'base' | 'a' | 'b' }) {
  const g = p[side],
    edges = columnEdges(p, u, side)
  const members = new Map(g.mentions.map((m) => [m.id, m]))
  const nodes = g.clusters.filter((c) => u[side].includes(c.id))
  const aligned = side === 'base' ? undefined : side === 'a' ? p.fromA : p.fromB
  return (
    <div className="decision-col">
      <div className="g-row">
        <b>{{ base: '原图 G0', a: '方案 A', b: '方案 B' }[side]}</b>
        <span>{nodes.length} 簇</span>
      </div>
      <div className="decision-nodes">
        {nodes.map((c) => (
          <div key={c.id}>
            <span className="mono">{c.id}</span> <b>{c.name}</b>
            <p>
              {c.members
                .map((id) => {
                  const m = members.get(id)!
                  return m.doc + ' · ' + m.surface + ' (' + id + ')'
                })
                .join('　') || '无绑定提及'}
            </p>
          </div>
        ))}
        {!nodes.length && <p>无对应实体</p>}
      </div>
      {!!edges.length && (
        <div className="decision-links">
          {edges.map((e) => {
            const from = aligned?.relations.aligned.find((link) => link.b === e.id)
            return (
              <div key={e.id} title={[e.id, e.headPin, e.tailPin].join(' · ')}>
                <span className={from?.head ? 'changed' : ''}>{e.head}</span>
                <span>{e.predicate} →</span>
                <span className={from?.tail ? 'changed' : ''}>{e.tail}</span>
                {aligned && !from && <i>新增</i>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
function Retarget({ g, apply, busy }: { g: Group; apply: Apply; busy: boolean }) {
  const [edgeId, setEdge] = useState(g.edges[0]?.id)
  const [side, setSide] = useState<'head' | 'tail'>('head')
  const [mention, pick] = useState('')
  const edge = g.edges.find((e) => e.id === edgeId) ?? g.edges[0]
  if (!edge) return null
  const pin = side === 'head' ? edge.headPin : edge.tailPin
  return (
    <details className="retarget">
      <summary>手动修正关系端点</summary>
      <p>选中支撑提及后，该端点与证据绑定将一起更新。完成后请确认自定义方案。</p>
      <div className="g-row">
        <Select
          value={edge.id}
          aria-label="待改关系"
          onChange={(e) => {
            setEdge(e.target.value)
            pick('')
          }}
        >
          {g.edges.map((e) => (
            <option key={e.id} value={e.id}>
              {e.id} · {e.head} {e.predicate} → {e.tail}
            </option>
          ))}
        </Select>
        <Select
          value={side}
          aria-label="关系端点"
          onChange={(e) => {
            setSide(e.target.value as 'head' | 'tail')
            pick('')
          }}
        >
          <option value="head">头实体</option>
          <option value="tail">尾实体</option>
        </Select>
        <Select aria-label="新支撑提及" value={mention} onChange={(e) => pick(e.target.value)}>
          <option value="">选择支撑提及</option>
          {g.mentions.map((m) => (
            <option key={m.id} value={m.id}>
              {m.doc} / {m.id} · {m.surface} → {m.entity}
            </option>
          ))}
        </Select>
        <button
          className="btn"
          disabled={
            busy ||
            !mention ||
            !g.mentions.some((m) => m.id === mention && (m.entity !== edge[side] || pin !== m.id))
          }
          onClick={() => {
            apply({ kind: 'retarget', side, edge: edge.id, mention })
            pick('')
          }}
        >
          更新端点
        </button>
      </div>
    </details>
  )
}
export function Adjudication({
  data,
  row,
  edit,
  apply,
  busy,
  notes,
}: {
  data: GroupReview
  row: BatchRow
  edit: () => void
  apply: Apply
  busy: boolean
  notes: () => void
}) {
  const { plan: p, state: s } = data.dual!
  const { units } = p
  const [confirm, setConfirm] = useState<'A' | 'B'>()
  const adopt = (unit: string, side: 'A' | 'B') => {
    apply({ kind: 'adopt', unit, side })
    setConfirm(undefined)
  }
  return (
    <div className="scroll dual-scroll">
      <div className="adjudication">
        <header className="g-row dual-title">
          <Scale size={18} />
          <h2>双审裁决</h2>
          <span className="mono">{row.id}</span>
          <span className="muted">
            {p.disputed ? (s.open ? '尚余 ' + s.open + ' 项' : '方案已选定') : '两侧一致'}
          </span>
          <button className="btn" disabled={busy} onClick={edit}>
            <PencilLine size={14} />
            自定义最终裁决
          </button>
        </header>
        <Scores result={row.dual!.local} />
        <div className="dual-notes">
          {p.reviewers.map((r, i) => (
            <div key={i}>
              <b>{i ? 'B' : 'A'}</b> <span>{label(r.labels.get('group') ?? '')}</span>{' '}
              <small>{stateName(r.status)}</small>
              <p>{r.note || '无附加意见'}</p>
            </div>
          ))}
        </div>
        {p.tagDisputes.some((t) => t.unit !== 'group') && (
          <details className="cause-diff">
            <summary>簇级原因分歧</summary>
            {p.tagDisputes
              .filter((t) => t.unit !== 'group')
              .map((m) => (
                <p key={m.unit}>
                  {m.unit.slice(8)}　A {label(m.a)} / B {label(m.b)}
                </p>
              ))}
          </details>
        )}
        {p.needsReview && <p className="warn">有一方待审或存疑，请核对双方图谱与意见。</p>}
        {p.whole && (
          <p className="warn">
            存在单侧提及、关系或无提及的簇。为保留原始证据，请整图采纳或自定义裁决。A / B 独有提及{' '}
            {p.stats.onlyA} / {p.stats.onlyB}，独有关系 {p.stats.missing} / {p.stats.extra}。
          </p>
        )}
        {s.manual && (
          <p className="warn">
            {s.confirmedCustom ? '已确认自定义裁决。' : '自定义方案尚未确认。'}
            撤销手动修改后可恢复逐簇采纳，也可重新采纳整图。
          </p>
        )}
        {!units.length && (
          <section className="decision-unit no-dispute">
            <CheckCheck size={19} />
            <span>
              提及分组与关系端点一致。
              {p.tagDisputes.length ? '冲突原因有分歧，请记录裁决意见。' : '可在实体簇或关系页核对原图。'}
            </span>
            {!!p.tagDisputes.length && (
              <button className="btn" onClick={notes}>
                记录原因
              </button>
            )}
          </section>
        )}
        {units.map((u, i) => {
          const chosen = s.manual ? '' : s.choices.get(u.id)
          const source = p.a.mentions.filter((m) => u.members.includes(m.id))
          return (
            <section className="decision-unit" key={u.id} data-testid="decision-unit">
              <header className="g-row">
                <span className="mono">{String(i + 1).padStart(2, '0')}</span>
                <h3>{p.whole ? '整图差异' : u.partition ? '拆合分歧' : '端点分歧'}</h3>
                <small>
                  {u.members.length} 个提及 · {u.edges.length} 条关联边
                </small>
                <span className={s.manual || chosen ? 'accent' : 'warn'}>
                  {s.manual ? '自定义' : chosen ? '已采纳 ' + chosen : '待裁决'}
                </span>
              </header>
              <div className="decision-columns">
                {(['base', 'a', 'b'] as const).map((side) => (
                  <Partition key={side} plan={p} unit={u} side={side} />
                ))}
              </div>
              <footer>
                <details>
                  <summary>原文依据 · {source.length}</summary>
                  {source.map((m) => (
                    <Quote key={m.id} g={p.a} m={m} />
                  ))}
                  {p.whole &&
                    p.b.mentions
                      .filter((m) => !p.bToA.has(m.id))
                      .map((m) => <Quote key={'other-' + m.id} g={p.b} m={m} />)}
                </details>
                <div className="g-row">
                  {(['A', 'B'] as const).map((side) => (
                    <button
                      className={'btn ' + (side === chosen ? 'lit' : '')}
                      key={side}
                      aria-pressed={side === chosen}
                      disabled={busy || s.manual || side === chosen}
                      onClick={() => adopt(u.id, side)}
                    >
                      {chosen === side ? <Check size={14} /> : <GitCompareArrows size={14} />}
                      {'采纳 ' + side + (p.whole ? ' 整图' : ' 簇')}
                    </button>
                  ))}
                </div>
              </footer>
            </section>
          )
        })}
        <div className="dual-extras">
          <div className="g-row">
            <h3>最终方案</h3>
            <span>
              {s.manual
                ? '自定义'
                : s.strategy === 'MIXED'
                  ? '逐簇组合'
                  : s.strategy === 'CONSENSUS'
                    ? '双方共识'
                    : s.strategy === 'DRAFT'
                      ? 'A 方案草稿'
                      : '方案 ' + s.strategy}
            </span>
            <button className="g-row accent" disabled={busy} onClick={edit}>
              查看并编辑
              <ArrowRight size={13} />
            </button>
          </div>
          <Retarget key={s.strategy} g={data.current} busy={busy} apply={apply} />
          <div className="g-row whole-decision">
            {(!p.whole || s.manual) &&
              (['A', 'B'] as const).map((v) => (
                <button
                  type="button"
                  className="btn"
                  key={v}
                  disabled={busy || s.strategy === v}
                  onClick={() => (s.manual && confirm !== v ? setConfirm(v) : adopt('all', v))}
                >
                  {confirm === v ? '确认替换成 ' + v : '整组采纳 ' + v}
                </button>
              ))}
            <button
              className="btn"
              disabled={busy || !s.manual || s.confirmedCustom}
              onClick={() => apply({ kind: 'custom' })}
            >
              确认自定义方案
            </button>
          </div>
          {confirm && <p className="warn">再次点击将用整图替换当前手动修改，可撤销。</p>}
          <p>按 A 确认本组。未判定的单元默认显示 A 作为编辑起点，确认自定义方案将采用当前完整图谱。</p>
        </div>
      </div>
    </div>
  )
}
