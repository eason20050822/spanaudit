import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Download, ArrowRight, EyeOff, FileImage, Moon, Sun } from 'lucide-react'
import { rpc } from '../client'
import type { Group, Edge } from '../core/groups'
import type { GroupReview } from '../core/groupReview'
import { noHidden, sidesOf, type Mode, type Scope, type Side } from '../core/figure'
import type { Comparison as Row } from '../core/lineage'
import type { Diagram } from '../core/diagramLayout'
import { legend, type Theme, type ImageFormat } from '../core/print'
import type { Inspect } from './GroupWorkspace'
import { FigureCanvas } from './FigureCanvas'
import { Dialog, Select } from './common'
import { exportDiagram } from './graphExport'

function status(row: Row, before: boolean) {
  return row.moved
    ? '端点已重分配'
    : !row.a
      ? before
        ? '新增边'
        : 'B 独有'
      : !row.b
        ? before
          ? '去重或移除'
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

const modes: [Mode, string][] = [
  ['ab', '当前图 · A / B'],
  ['edit', '合并/拆分前后'],
  ['result', 'A / Resolved Gold'],
]
type Options = { data: GroupReview; initial?: Inspect; names: string[]; project: string }
function NodePicker({
  groups,
  titles,
  hidden,
  close,
  commit,
}: {
  groups: [Group, Group]
  titles: string[]
  hidden: Record<Side, string[]>
  close: () => void
  commit: (v: Record<Side, string[]>) => void
}) {
  const [value, set] = useState(hidden)
  const [query, search] = useState('')
  return (
    <Dialog title="隐藏无关节点" onClose={close} wide>
      <div className="dialog-body node-picker">
        <p>勾选要隐藏的实体，关联边将同时隐藏。只影响画面和导出，不改动数据。</p>
        <input
          type="search"
          placeholder="按编号、名称或别名查找"
          aria-label="查找图谱节点"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="hide-groups">
          {groups.map((g, i) => {
            const side: Side = i ? 'b' : 'a'
            const list = g.clusters.filter((c) =>
              [c.id, c.name, ...c.aliases].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
            )
            return (
              <section key={side}>
                <h3>
                  {titles[i]} · 已隐藏 {value[side].length}
                </h3>
                <div className="scroll">
                  {list.map((c) => (
                    <label key={c.id}>
                      <input
                        type="checkbox"
                        aria-label={'隐藏' + (i ? '右' : '左') + '侧节点 ' + c.id}
                        checked={value[side].includes(c.id)}
                        onChange={(e) =>
                          set({
                            ...value,
                            [side]: e.target.checked
                              ? [...value[side], c.id]
                              : value[side].filter((id) => id !== c.id),
                          })
                        }
                      />
                      <span className="mono">{c.id}</span> {c.name}
                    </label>
                  ))}
                  {!list.length && <p>没有对应节点</p>}
                </div>
              </section>
            )
          })}
        </div>
        <div className="dialog-actions">
          <button className="btn" onClick={() => set(noHidden())}>
            全部显示
          </button>
          <button className="btn primary" onClick={() => commit(value)}>
            应用筛选
          </button>
        </div>
      </div>
    </Dialog>
  )
}
export function GroupGraph({ data, initial, names, project }: Options) {
  const [mode, setMode] = useState<Mode>(
    initial?.kind === 'edge'
      ? initial.baseline
        ? 'ab'
        : 'result'
      : (data.reference || data.dual) && !data.history.past.length
        ? 'ab'
        : 'edit',
  )
  const [theme, setTheme] = useState<Theme>('dark')
  const [depth, depthTo] = useState<Scope>(0)
  const [hidden, hide] = useState<Record<Side, string[]>>(noHidden)
  const [picker, setPicker] = useState(false)
  const [picked, setPicked] = useState<{ id: string; side: Side } | undefined>(
    initial?.kind === 'edge' ? { id: initial.id, side: 'b' } : undefined,
  )
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [diagram, show] = useState<Diagram>()
  const container = useRef<HTMLDivElement>(null)
  const before = mode === 'edit'
  const [left, right] = sidesOf(data, mode)
  const paper = theme === 'paper'
  const aTitle = before ? '原图 G0' : data.dual ? '标注员 A' : paper ? 'A · 参照图' : 'A · ' + names[0]
  const bTitle =
    mode === 'ab'
      ? data.dual
        ? '标注员 B'
        : paper
          ? 'B · 待审图'
          : 'B · ' + names[1]
      : data.dual
        ? '裁决方案'
        : 'Resolved Gold'
  const count = hidden.a.length + hidden.b.length
  const options = { mode, depth, hidden }
  const layoutKey = JSON.stringify([data.history, options])
  const comparisons = diagram?.rows ?? []
  const current =
    (picked && comparisons.find((r) => r[picked.side]?.id === picked.id)) ||
    comparisons.find((r) => r.moved || r.head || r.tail) ||
    comparisons[0]
  const diff = comparisons.filter((r) => r.moved || r.head || r.tail).length
  const symbols = legend(
    theme,
    before,
    diagram
      ? [
          ...diagram.left.edges.map((e) => (e.event === 'moved' ? 'cross' : e.event)),
          ...diagram.right.edges.map((e) => e.event),
          ...diagram.right.nodes.filter((n) => n.change === 'merged').map((n) => n.change),
        ]
      : [],
  )
  useEffect(() => {
    let active = true
    setError('')
    show(undefined)
    void rpc('diagram', { project, id: data.current.id, options })
      .then((figure) => {
        if (active) show(figure)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [project, data.current.id, layoutKey])
  function reset() {
    setPicked(undefined)
    depthTo(0)
    hide(noHidden())
  }
  async function download(format: ImageFormat) {
    if (!container.current || !diagram || exporting) return
    try {
      setError('')
      setExporting(true)
      if (format === 'print' && !paper) flushSync(() => setTheme('paper'))
      const chosen = format === 'print' ? 'paper' : theme
      const name = before
        ? '实体合并与拆分前后对照'
        : mode === 'ab'
          ? '实体簇与关系端点对照'
          : '参照图与修订图对照'
      const title =
        (chosen === 'paper' ? '' : left.id + '   /   ') + name + (depth ? '   ·   ' + depth + ' 跳子图' : '')
      await exportDiagram(container.current, chosen, before, title, format)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setExporting(false)
    }
  }
  const empty = !!diagram && !diagram.left.nodes.length && !diagram.right.nodes.length
  const locked = exporting || !diagram || empty
  return (
    <div className="graph-review scroll">
      <div className="g-row diagram-bar">
        <div className="g-row group-tabs">
          {modes
            .filter(([k]) => data.reference || data.dual || k === 'edit')
            .map(([key, label]) => (
              <button
                key={key}
                className={key === mode ? 'on' : ''}
                onClick={() => {
                  setMode(key)
                  reset()
                }}
              >
                {data.dual && key === 'result' ? 'A / 裁决方案' : label}
              </button>
            ))}
        </div>
        <div className="g-row diagram-exports">
          <button className="btn" aria-label="导出 SVG" disabled={locked} onClick={() => download('svg')}>
            <Download size={14} />
            导出 SVG
          </button>
          <button
            className="btn"
            aria-label="导出 PNG"
            title="导出 2 倍分辨率 PNG"
            disabled={locked}
            onClick={() => download('png')}
          >
            <Download size={14} />
            PNG · 2×
          </button>
          <button
            className="btn"
            aria-label="导出 300 DPI PNG"
            disabled={locked}
            title="切至浅色论文主题并导出 180 mm 宽的 300 DPI PNG"
            onClick={() => download('print')}
          >
            <FileImage size={15} />
            300 DPI PNG
          </button>
        </div>
      </div>
      <div className="g-row figure-tools">
        <div className="g-row group-tabs">
          <button className={!paper ? 'on' : ''} aria-pressed={!paper} onClick={() => setTheme('dark')}>
            <Moon size={14} />
            屏幕
          </button>
          <button className={paper ? 'on' : ''} aria-pressed={paper} onClick={() => setTheme('paper')}>
            <Sun size={14} />
            浅色论文
          </button>
        </div>
        <Select
          value={depth}
          aria-label="核心子图范围"
          onChange={(e) => {
            depthTo(Number(e.target.value) as Scope)
            e.target.blur()
          }}
        >
          <option value="0">全图</option>
          <option value="1">影响范围 · 1 跳</option>
          <option value="2">影响范围 · 2 跳</option>
        </Select>
        <button className="btn" onClick={() => setPicker(true)} aria-label="隐藏节点">
          <EyeOff size={15} />
          隐藏节点{count ? ' · ' + count : ''}
        </button>
        {!!(count || depth) && (
          <button className="accent" onClick={reset}>
            恢复全图
          </button>
        )}
        {diagram && (
          <small className="muted">
            {diff} 条{before ? '边已重分配' : '端点分歧'}　·　显示 {comparisons.length} / {diagram.total}{' '}
            条关系
          </small>
        )}
      </div>
      {picker && (
        <NodePicker
          groups={[left, right]}
          titles={[aTitle, bTitle]}
          hidden={hidden}
          close={() => setPicker(false)}
          commit={(v) => {
            hide(v)
            setPicker(false)
            setPicked(undefined)
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {!diagram && !error && (
        <div className="group-loading" role="status">
          正在排布实体与关系…
        </div>
      )}
      {empty && (
        <p>
          {!diagram.hasCore && depth ? '未检测到拆合或端点分歧。' : '当前筛选没有可见节点。'}
          <button className="accent" onClick={reset}>
            显示全图
          </button>
        </p>
      )}
      {diagram && !empty && (
        <>
          <section className={'figure-sheet ' + theme} data-testid="figure-sheet">
            <div className="dual-network" ref={container}>
              {[diagram.left, diagram.right].map((panel, i) => {
                const side: Side = i ? 'b' : 'a'
                return (
                  <article key={side}>
                    <h3>{i ? bTitle : aTitle}</h3>
                    <FigureCanvas
                      key={layoutKey + side}
                      panel={panel}
                      width={diagram.width}
                      height={diagram.height}
                      side={side}
                      theme={theme}
                      selected={current?.[side]?.id}
                      pick={(id) => setPicked({ id, side })}
                    />
                  </article>
                )
              })}
            </div>
            <div className="figure-legend g-row">
              {symbols.map((symbol) => (
                <span key={symbol.label}>
                  <svg width="27" height="16" aria-hidden="true">
                    {symbol.node ? (
                      <>
                        <rect x="1" y="1" rx="2" width="24" height="14" fill="none" stroke={symbol.color} />
                        <rect x="4" y="4" rx="1" width="18" height="8" fill="none" stroke={symbol.color} />
                      </>
                    ) : (
                      <>
                        <line
                          x1="0"
                          x2="21"
                          y1="8"
                          y2="8"
                          stroke={symbol.color}
                          strokeWidth="2"
                          strokeDasharray={symbol.dash}
                        />
                        <path d="M 20 4 L 27 8 L 20 12 Z" fill={symbol.color} />
                      </>
                    )}
                  </svg>
                  {symbol.label}
                </span>
              ))}
            </div>
          </section>
          {current ? (
            <div className="edge-details">
              <div className="g-row">
                <b>
                  {current.a?.id} / {current.b?.id}　{current.a?.predicate || current.b?.predicate}
                </b>
                <span>{status(current, before)}</span>
                <small>
                  {current.a && current.a.head + ' → ' + current.a.tail}　/　
                  {current.b && current.b.head + ' → ' + current.b.tail}
                </small>
              </div>
              <Evidence
                g={picked?.side === 'a' && current.a ? left : current.b ? right : left}
                edge={picked?.side === 'a' && current.a ? current.a : current.b || current.a!}
              />
            </div>
          ) : (
            <p>当前范围内没有关系。</p>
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
                  <strong
                    style={{ color: row.moved ? '#75caff' : row.head || row.tail ? '#ff8393' : undefined }}
                  >
                    {status(row, before)}
                  </strong>
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
