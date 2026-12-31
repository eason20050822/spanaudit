import { useRef, useState } from 'react'
import { Download, ArrowRight } from 'lucide-react'
import type { Group, Edge } from '../core/groups'
import type { GroupReview } from '../core/groupReview'
import type { Graph } from '../core/relations'
import type { Inspect } from './GroupWorkspace'
import { Canvas } from './Graph'
import { exportDiagram } from './graphExport'

type Mode = 'ab' | 'edit' | 'result'
type Row = { a?: Edge; b?: Edge; head?: boolean; tail?: boolean; moved?: boolean }
function rows(data: GroupReview, mode: Mode, left: Group, right: Group): Row[] {
  const a = new Map(left.edges.map((e) => [e.id, e])),
    b = new Map(right.edges.map((e) => [e.id, e]))
  if (mode === 'edit')
    return left.edges.map((e) => ({ a: e, b: b.get(e.id), moved: data.moved.includes(e.id) }))
  const edges = (mode === 'ab' ? data.baseline : data.metrics)!.relations
  return [
    ...edges.aligned.map((m) => ({ ...m, a: a.get(m.a), b: b.get(m.b) })),
    ...edges.missing.map((id) => ({ a: a.get(id) })),
    ...edges.extra.map((id) => ({ b: b.get(id) })),
  ]
}
function model(graph: Group, links: Row[], side: 'a' | 'b'): Graph {
  const errors = new Set<string>()
  const edges = links.flatMap((r) => {
    const e = r[side]
    if (!e) return []
    if (r.head) errors.add(e.head)
    if (r.tail) errors.add(e.tail)
    const lane = r.a && r.b ? ('both' as const) : side === 'a' ? ('A' as const) : ('B' as const)
    return [
      {
        id: e.id,
        head: e.head,
        tail: e.tail,
        label: e.predicate,
        side: lane,
        error: !!(r.head || r.tail),
        moved: r.moved,
        support: [],
      },
    ]
  })
  return {
    nodes: graph.clusters.map((c) => ({
      id: c.id,
      name: c.name,
      label: c.id,
      kb: c.id,
      error: errors.has(c.id),
    })),
    links: edges,
    samples: graph.docs.length,
    unparsed: 0,
  }
}
function status(row: Row, before: boolean) {
  return row.moved
    ? '端点已重分配'
    : !row.a
      ? 'B 独有'
      : !row.b
        ? before
          ? '重复边已去重'
          : 'A 独有'
        : row.head && row.tail
          ? '两端错误'
          : row.head
            ? '头端错误'
            : row.tail
              ? '尾端错误'
              : before
                ? '未重分配'
                : '一致'
}
function Evidence({ g, edge }: { g: Group; edge: Edge }) {
  return (
    <div className="g-evidence">
      {edge.support.length ? (
        edge.support.map((s, i) => {
          const doc = g.docs.find((d) => d.id === s.doc)
          const chars = Array.from(doc?.text ?? '')
          const located = s.start >= 0 && s.end > s.start && s.end <= chars.length
          return (
            <div key={i}>
              <b>
                {s.doc} · {s.sentence || '证据'}
              </b>{' '}
              {located ? (
                <>
                  {chars.slice(Math.max(0, s.start - 22), s.start).join('')}
                  <mark>{chars.slice(s.start, s.end).join('')}</mark>
                  {chars.slice(s.end, s.end + 22).join('')}
                </>
              ) : (
                <mark>{s.text || '未提供证据文本'}</mark>
              )}
            </div>
          )
        })
      ) : (
        <span>
          无证据句 · 绑定提及 {edge.headPin || '—'} / {edge.tailPin || '—'}
        </span>
      )}
    </div>
  )
}

export function GroupGraph({
  data,
  initial,
  names,
}: {
  data: GroupReview
  initial?: Inspect
  names: string[]
}) {
  const [mode, setMode] = useState<Mode>(
    initial
      ? initial.baseline
        ? 'ab'
        : 'result'
      : data.reference && !data.history.past.length
        ? 'ab'
        : 'edit',
  )
  const [picked, setPicked] = useState<{ id: string; side: 'a' | 'b' } | undefined>(
    initial ? { id: initial.id, side: 'b' } : undefined,
  )
  const [error, setError] = useState('')
  const container = useRef<HTMLDivElement>(null)
  const before = mode === 'edit'
  const left = before ? data.original : data.reference!
  const right = mode === 'ab' ? data.original : data.current
  const comparisons = rows(data, mode, left, right)
  const current =
    (picked && comparisons.find((r) => r[picked.side]?.id === picked.id)) ||
    comparisons.find((r) => r.moved || r.head || r.tail) ||
    comparisons[0]
  const aTitle = before ? '原图' : 'A · ' + names[0],
    bTitle = mode === 'ab' ? 'B · ' + names[1] : 'Resolved Gold'
  const modes: [Mode, string][] = [
    ['ab', '当前图 · A / B'],
    ['edit', '合并/拆分前后'],
    ['result', 'A / Resolved Gold'],
  ]
  const legend = before
    ? '紫色虚线 · 端点已重分配　　绿色 · 未重分配　　橙色 · 已去重'
    : '红色 · 端点错误　　绿色 · 一致　　橙色 · A 独有　　蓝色 · B 独有'
  async function download(format: 'svg' | 'png') {
    try {
      setError('')
      await exportDiagram(
        container.current!,
        left.id + '   /   ' + modes.find(([k]) => k === mode)![1],
        legend,
        format,
      )
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const render = (group: Group, side: 'a' | 'b', title: string) => {
    const graph = model(group, comparisons, side)
    return (
      <article>
        <h3>{title}</h3>
        <Canvas
          key={mode + side + data.history.past.length}
          groupSide={side === 'a' ? 'left' : 'right'}
          model={graph}
          links={graph.links}
          selected={current?.[side]?.id}
          choose={(edge) => setPicked({ id: edge.id, side })}
        />
      </article>
    )
  }
  return (
    <div className="graph-review scroll">
      <div className="g-row diagram-bar">
        <div className="g-row group-tabs">
          {modes
            .filter(([k]) => data.reference || k === 'edit')
            .map(([key, label]) => (
              <button
                key={key}
                className={key === mode ? 'on' : ''}
                onClick={() => {
                  setMode(key)
                  setPicked(undefined)
                }}
              >
                {label}
              </button>
            ))}
        </div>
        <div className="g-row">
          <button className="btn" onClick={() => download('svg')}>
            <Download size={15} />
            导出 SVG
          </button>
          <button className="btn" onClick={() => download('png')}>
            <Download size={15} />
            导出 PNG
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="g-legend g-row">
        <span style={{ color: before ? '#c7a0ff' : '#ff8393' }}>
          {before
            ? data.moved.length + ' 条边已重分配'
            : comparisons.filter((r) => r.head || r.tail).length + ' 条端点错误'}
        </span>
        <span className="accent">{before ? '未重分配' : '一致'}</span>
        <span className="warn">{before ? '已去重' : 'A 独有'}</span>
        {!before && <span className="b-text">B 独有</span>}
        <small>拖动节点 · 滚轮缩放 · 点击关系查看证据</small>
      </div>
      <div ref={container} className="dual-network">
        {render(left, 'a', aTitle)}
        {render(right, 'b', bTitle)}
      </div>
      {current ? (
        <div className="edge-details">
          <div className="g-row">
            <b>
              {current.a?.id} / {current.b?.id}　{current.a?.predicate || current.b?.predicate}
            </b>
            <span>{status(current, before)}</span>
            <small>
              {' '}
              {current.a && current.a.head + ' → ' + current.a.tail}　/　
              {current.b && current.b.head + ' → ' + current.b.tail}
            </small>
          </div>
          <Evidence g={current.b ? right : left} edge={current.b || current.a!} />
        </div>
      ) : (
        <p>该组没有关系。</p>
      )}
      <div className="g-edges">
        {comparisons.map((row, i) => {
          const e = (row.b || row.a)!
          return (
            <button
              className={'g-row ' + (row === current ? 'picked' : '')}
              key={i}
              onClick={() => setPicked({ id: e.id, side: row.b ? 'b' : 'a' })}
            >
              <span className="mono">{e.id}</span>
              <b>{e.predicate}</b>
              <span>{row.a ? row.a.head + ' → ' + row.a.tail : '—'}</span>
              <ArrowRight size={14} />
              <span>{row.b ? row.b.head + ' → ' + row.b.tail : '—'}</span>
              <strong style={{ color: row.moved ? '#c7a0ff' : row.head || row.tail ? '#ff8393' : undefined }}>
                {status(row, before)}
              </strong>
            </button>
          )
        })}
      </div>
    </div>
  )
}
