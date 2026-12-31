import { useState, useEffect, useRef, type PointerEvent } from 'react'
import {
  ArrowUpRight,
  Braces,
  ChevronLeft,
  ChevronRight,
  Fullscreen,
  Minus,
  Network,
  Plus,
} from 'lucide-react'
import type { Evidence, Graph as Model, Link, Vertex, Side } from '../core/relations'
import type { Sample, Pair } from '../core/types'
import { rpc } from '../client'
import { color } from './common'

const palette: Record<Side, string> = { both: '#5cddb4', A: '#f2b566', B: '#84adff', single: '#5cddb4' }
const names = { both: '一致关系', A: 'A 独有', B: 'B 独有', single: '原始关系' }
type Point = { x: number; y: number }
const short = (s: string, n: number) =>
  Array.from(s).length > n
    ? Array.from(s)
        .slice(0, n - 1)
        .join('') + '…'
    : s
const pageSize = 12
function position(nodes: Vertex[], links: Link[]) {
  const neighbors = new Map(nodes.map((v) => [v.id, new Set<string>()]))
  for (const l of links) {
    neighbors.get(l.head)!.add(l.tail)
    neighbors.get(l.tail)!.add(l.head)
  }
  const positions = new Map<string, Point>()
  const root = [...nodes].sort((a, b) => neighbors.get(b.id)!.size - neighbors.get(a.id)!.size)[0]
  if (!root) return positions
  const visit = [root.id],
    columns = new Map<string, number>([[root.id, 0]])
  let left = 0,
    right = 0
  for (let i = 0; i < visit.length; i++) {
    const id = visit[i],
      col = columns.get(id)!
    for (const n of neighbors.get(id)!) {
      if (columns.has(n)) continue
      const side = col ? Math.sign(col) : left <= right ? -1 : 1
      if (side === -1) left++
      else right++
      columns.set(n, col + side)
      visit.push(n)
    }
  }
  let other = 0
  for (const v of nodes) if (!columns.has(v.id)) columns.set(v.id, (other++ % 3) - 1)
  const groups = new Map<number, string[]>()
  for (const [id, col] of columns) {
    if (!groups.has(col)) groups.set(col, [])
    groups.get(col)!.push(id)
  }
  for (const [col, ids] of groups)
    ids.forEach((id, i) =>
      positions.set(id, { x: col * 268, y: (i - (ids.length - 1) / 2) * (ids.length > 3 ? 94 : 144) }),
    )
  return positions
}
// Pack small connected components in separate bands. In particular, do not route the
// closing side of a triangle through its middle vertex.
function groupPosition(nodes: Vertex[], links: Link[]) {
  const map = new Map(nodes.map((n) => [n.id, new Set<string>()]))
  for (const e of links) {
    map.get(e.head)!.add(e.tail)
    map.get(e.tail)!.add(e.head)
  }
  const seen = new Set<string>(),
    result = new Map<string, Point>()
  const roots = nodes.map((n) => n.id).sort((a, b) => map.get(b)!.size - map.get(a)!.size)
  const singles: string[] = []
  let y = 0
  for (const root of roots) {
    if (seen.has(root)) continue
    const pending = [root],
      ids: string[] = []
    while (pending.length) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      ids.push(id)
      seen.add(id)
      pending.push(...map.get(id)!)
    }
    if (ids.length === 1) {
      singles.push(root)
      continue
    }
    if (ids.length === 2) {
      result.set(root, { x: -156, y })
      result.set(ids[1], { x: 156, y })
      y += 136
    } else if (ids.length === 3) {
      result.set(root, { x: 0, y })
      result.set(ids[1], { x: -221, y: y + 121 })
      result.set(ids[2], { x: 221, y: y + 121 })
      y += 230
    } else if (ids.length <= 9) {
      const n = ids.length - 1
      const height = n > 6 ? 230 : 159
      result.set(root, { x: 0, y: y + height })
      ids.slice(1).forEach((id, i) => {
        const angle = (2 * Math.PI * i) / n - Math.PI / 2
        result.set(id, { x: Math.cos(angle) * (n > 6 ? 405 : 307), y: y + (1 + Math.sin(angle)) * height })
      })
      y += 2 * height + 117
    } else {
      const sub = position(
        nodes.filter((n) => ids.includes(n.id)),
        links.filter((e) => ids.includes(e.head)),
      )
      const ys = Array.from(sub.values(), (p) => p.y),
        min = Math.min(...ys)
      for (const [id, p] of sub) result.set(id, { x: p.x, y: y + p.y - min })
      y += Math.max(...ys) - min + 118
    }
  }
  singles.forEach((id, i) => result.set(id, { x: ((i % 4) - 1.5) * 204, y: y + Math.floor(i / 4) * 90 }))
  return result
}

function fit(points: Map<string, Point>, width: number, height: number) {
  if (!points.size) return { x: 0, y: 0, k: 1 }
  const xs = Array.from(points.values(), (p) => p.x),
    ys = Array.from(points.values(), (p) => p.y)
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys)
  const k = Math.min(1.13, (width - 28) / (right - left + 160), (height - 30) / (bottom - top + 60))
  return { x: width / 2 - ((left + right) * k) / 2, y: height / 2 - ((top + bottom) * k) / 2, k }
}
function edgeGeometry(a: Point, b: Point, curve: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const len = Math.max(1, Math.hypot(dx, dy))
  if (len === 1)
    return { d: 'M ' + (a.x - 40) + ' ' + (a.y - 26) + ' c -42 -86 122 -86 80 0', x: a.x, y: a.y - 87 }
  const cx = (a.x + b.x) / 2 - (curve * dy) / len,
    cy = (a.y + b.y) / 2 + (curve * dx) / len
  function cut(p: Point, extra: number) {
    const x = cx - p.x,
      y = cy - p.y
    const t = Math.min(0.95, (1 + extra) / Math.max(Math.abs(x) / 72, Math.abs(y) / 25))
    return p.x + x * t + ' ' + (p.y + y * t)
  }
  return {
    d: 'M ' + cut(a, 0) + ' Q ' + cx + ' ' + cy + ' ' + cut(b, 0.14),
    x: (a.x + b.x + 2 * cx) / 4,
    y: (a.y + b.y + 2 * cy) / 4,
  }
}
export function Canvas({
  groupSide,
  model,
  links,
  selected,
  choose,
}: {
  groupSide?: 'left' | 'right'
  model: Model
  links: Link[]
  selected?: string
  choose: (l: Link) => void
}) {
  const marker = 'arrow-' + (groupSide ? groupSide + '-' : '')
  const ids = new Set(links.flatMap((l) => [l.head, l.tail]))
  const nodes = groupSide ? model.nodes : model.nodes.filter((n) => ids.has(n.id))
  const layout = () => (groupSide ? groupPosition(nodes, links) : position(nodes, links))
  const [points, move] = useState(layout)
  const [camera, setCamera] = useState({ k: 1, x: 0, y: 0 })
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id?: string; client: Point; origin: Point } | undefined>(undefined)
  function zoom(factor: number, px?: number, py?: number) {
    const el = svg.current!
    const x = px ?? el.clientWidth / 2,
      y = py ?? el.clientHeight / 2
    setCamera((c) => {
      const k = Math.min(4, Math.max(0.1, c.k * factor))
      return { k, x: x + ((c.x - x) * k) / c.k, y: y + ((c.y - y) * k) / c.k }
    })
  }
  useEffect(() => {
    const el = svg.current!
    const resize = new ResizeObserver(() => setCamera(fit(points, el.clientWidth, el.clientHeight)))
    resize.observe(el)
    function wheel(e: WheelEvent) {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoom(e.deltaY < 0 ? 1.16 : 1 / 1.16, e.clientX - rect.left, e.clientY - rect.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      el.removeEventListener('wheel', wheel)
    }
  }, [])
  function down(e: PointerEvent<SVGElement>, id?: string) {
    if (e.button !== 0) return
    e.stopPropagation()
    svg.current!.setPointerCapture(e.pointerId)
    drag.current = { id, client: { x: e.clientX, y: e.clientY }, origin: id ? points.get(id)! : camera }
  }
  return (
    <div className="graph-stage">
      <svg
        ref={svg}
        className="network"
        aria-label="三元组网络"
        onPointerDown={(e) => down(e)}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const x = d.origin.x + (e.clientX - d.client.x) / (d.id ? camera.k : 1),
            y = d.origin.y + (e.clientY - d.client.y) / (d.id ? camera.k : 1)
          if (d.id) move(new Map(points).set(d.id, { x, y }))
          else setCamera({ ...camera, x, y })
        }}
        onPointerUp={() => {
          drag.current = undefined
        }}
        onPointerCancel={() => {
          drag.current = undefined
        }}
      >
        <defs>
          {Object.entries({ ...palette, bad: '#ff8393', moved: '#c7a0ff' }).map(([key, col]) => (
            <marker
              key={key}
              id={marker + key}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10Z" fill={col} />
            </marker>
          ))}
        </defs>
        <g transform={'translate(' + camera.x + ' ' + camera.y + ') scale(' + camera.k + ')'}>
          {links.map((l) => {
            const parallel = links.filter(
              (s) => (s.head === l.head && s.tail === l.tail) || (s.head === l.tail && s.tail === l.head),
            )
            const offset = (parallel.indexOf(l) - (parallel.length - 1) / 2) * 63 * (l.head > l.tail ? -1 : 1)
            const p = edgeGeometry(points.get(l.head)!, points.get(l.tail)!, offset)
            const mode = l.moved ? 'moved' : groupSide && l.error ? 'bad' : l.side
            const col = mode === 'moved' ? '#c7a0ff' : mode === 'bad' ? '#ff8393' : palette[mode],
              active = l.id === selected
            const caption = short(l.label, 9),
              width = Math.max(40, Array.from(caption).length * 12 + 17)
            const title =
              nodes.find((n) => n.id === l.head)!.name +
              ' → ' +
              l.label +
              ' → ' +
              nodes.find((n) => n.id === l.tail)!.name
            return (
              <g
                key={l.id}
                className={'graph-edge ' + (active ? 'picked' : '')}
                data-side={l.side}
                data-event={mode}
                tabIndex={0}
                role="button"
                aria-label={title}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => choose(l)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') choose(l)
                }}
              >
                <title>
                  {title +
                    ' · ' +
                    (l.moved ? '端点已重分配' : groupSide && l.error ? '端点归属错误' : names[l.side])}
                </title>
                <path d={p.d} fill="none" stroke="transparent" strokeWidth={17} />
                <path
                  className="edge-stroke"
                  d={p.d}
                  fill="none"
                  stroke={col}
                  strokeWidth={active ? 3 : 1.7}
                  strokeDasharray={l.moved ? '8 3' : l.side === 'B' ? '6 4' : undefined}
                  markerEnd={'url(#' + marker + mode + ')'}
                />
                <rect
                  x={p.x - width / 2}
                  y={p.y - 11}
                  width={width}
                  height={22}
                  rx={6}
                  fill={active ? col : '#1c2530'}
                  stroke={col}
                  strokeOpacity={0.45}
                />
                <text x={p.x} y={p.y + 4} fontSize={11.5} textAnchor="middle" fill={active ? '#0b191e' : col}>
                  {caption}
                </text>
              </g>
            )
          })}
          {nodes.map((n) => {
            const p = points.get(n.id)!,
              col = n.error ? '#ff8796' : color(n.label)
            return (
              <g
                key={n.id}
                className="graph-node"
                data-error={n.error || undefined}
                transform={'translate(' + p.x + ' ' + p.y + ')'}
                onPointerDown={(e) => down(e, n.id)}
              >
                <title>
                  {[n.name, n.label, n.kb, n.error ? (groupSide ? '端点归属错误' : '链接错误') : '']
                    .filter(Boolean)
                    .join(' · ')}
                </title>
                <rect
                  x="-72"
                  y="-25"
                  width="144"
                  height="50"
                  rx="10"
                  fill="#1c222d"
                  stroke={col}
                  strokeOpacity={n.error ? 1 : 0.55}
                />
                <circle cx="-56" cy="-8" r="4" fill={col} />
                <text x="-45" y="-3" fontSize={13} fill="#eef2f8" fontWeight={600}>
                  {short(n.name, n.error ? 7 : 8)}
                </text>
                <text x="-45" y="14" fontSize={11} fill={n.error ? col : '#a5b3c5'}>
                  {short(n.kb, 16)}
                </text>
                {n.error && (
                  <text x="55" y="-3" fontSize={15} fontWeight={700} fill={col}>
                    !
                  </text>
                )}
              </g>
            )
          })}
        </g>
      </svg>
      <div className="graph-zoom">
        <button aria-label="缩小图谱" onClick={() => zoom(1 / 1.2)}>
          <Minus size={14} />
        </button>
        <span>{Math.round(camera.k * 100)}%</span>
        <button aria-label="放大图谱" onClick={() => zoom(1.2)}>
          <Plus size={14} />
        </button>
        <button
          aria-label="重置图谱"
          onClick={() => {
            const pos = layout()
            move(pos)
            setCamera(fit(pos, svg.current!.clientWidth, svg.current!.clientHeight))
          }}
        >
          <Fullscreen size={14} />
        </button>
      </div>
    </div>
  )
}

export function GraphPanel({
  row,
  pair,
  highlight,
  jump,
}: {
  row: Sample
  pair: Pair
  highlight: (e?: Evidence) => void
  jump: (id: string) => void
}) {
  const [cross, setCross] = useState(false)
  const [model, setModel] = useState<Model>()
  const [error, setError] = useState('')
  const [link, select] = useState<Link>()
  const [page, setPage] = useState(0)
  const [raw, setRaw] = useState(false)
  const [ev, setEv] = useState(0)
  const support = link?.support[ev]
  useEffect(() => {
    let canceled = false
    setModel(undefined)
    setError('')
    select(undefined)
    setEv(0)
    setPage(0)
    rpc('graph', { id: row.id, cross })
      .then((g) => {
        if (!canceled) setModel(g)
      })
      .catch((e) => {
        if (!canceled) setError(e.message)
      })
    return () => {
      canceled = true
    }
  }, [row.id, cross, pair])
  useEffect(() => {
    highlight(raw ? undefined : support)
    return () => highlight(undefined)
  }, [support, raw, highlight])
  const links = model?.links.slice(page * pageSize, (page + 1) * pageSize) ?? []
  const pages = Math.ceil((model?.links.length ?? 0) / pageSize)
  return (
    <div className="graph-panel">
      <div className="graph-controls">
        <div className="segments">
          <button
            className={!cross && !raw ? 'on' : ''}
            onClick={() => {
              setRaw(false)
              setCross(false)
            }}
          >
            单样本
          </button>
          <button
            className={cross && !raw ? 'on' : ''}
            onClick={() => {
              setRaw(false)
              setCross(true)
            }}
          >
            跨样本
          </button>
        </div>
        {!raw && model && (
          <small>
            {model.samples} 条样本 · {model.nodes.length} 个节点 · {model.links.length} 条边
          </small>
        )}
        <button
          className={'icon ml-auto ' + (raw ? 'accent' : '')}
          aria-label="查看原始关系"
          onClick={() => setRaw(!raw)}
        >
          {raw ? <Network size={16} /> : <Braces size={17} />}
        </button>
      </div>
      {raw ? (
        <div className="relations grid dual gap-4">
          {pair
            .filter((i) => i >= 0)
            .map((i, j) => (
              <div key={i}>
                <b>{j ? 'B' : 'A'}</b>
                <pre>{JSON.stringify(row.versions[i]?.relations ?? [], null, 2)}</pre>
              </div>
            ))}
        </div>
      ) : !model ? (
        <div className="empty">{error || '正在对齐关系…'}</div>
      ) : (
        <>
          {links.length > 0 ? (
            <>
              <div className="graph-legend">
                {(pair[1] < 0 ? (['single'] as const) : (['A', 'B', 'both'] as const)).map((k) => (
                  <span key={k}>
                    <i style={{ background: palette[k] }} />
                    {names[k]}
                  </span>
                ))}
                <span>
                  <i className="link-alert" />
                  链接错误
                </span>
                {pages > 1 && (
                  <div className="ml-auto flex items-center gap-1">
                    <button
                      disabled={!page}
                      onClick={() => {
                        select(undefined)
                        setPage(page - 1)
                      }}
                    >
                      <ChevronLeft size={15} />
                    </button>
                    {page + 1}/{pages}
                    <button
                      disabled={page + 1 >= pages}
                      onClick={() => {
                        select(undefined)
                        setPage(page + 1)
                      }}
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                )}
              </div>
              <Canvas
                key={page}
                model={model}
                links={links}
                selected={link?.id}
                choose={(l) => {
                  select(l)
                  setEv(0)
                }}
              />
              {link && support ? (
                <div className="edge-evidence">
                  <div className="flex items-center gap-2">
                    <b style={{ color: palette[link.side] }}>
                      {names[link.side]} · {link.label}
                    </b>
                    <button
                      className="origin-id"
                      disabled={row.id === support.rowId}
                      onClick={() => jump(support.rowId)}
                    >
                      {support.rowId}
                      {row.id !== support.rowId && <ArrowUpRight size={14} />}
                    </button>
                    {link.error && <span className="error-text">错链</span>}
                    {link.support.length > 1 && (
                      <button className="ml-auto" onClick={() => setEv((ev + 1) % link.support.length)}>
                        证据 {ev + 1}/{link.support.length} ›
                      </button>
                    )}
                  </div>
                  {support.located ? (
                    <mark className="support-text">{support.text}</mark>
                  ) : (
                    <p>缺少可定位的证据。{support.text}</p>
                  )}
                </div>
              ) : (
                <div className="graph-tip">点击关系查看原句　·　拖动节点或画布　·　滚轮缩放</div>
              )}
            </>
          ) : (
            <div className="empty">未找到可展示的三元组</div>
          )}
          {!!model.unparsed && (
            <div className="graph-tip warn">{model.unparsed} 条关系无法识别，已保留原始记录</div>
          )}
        </>
      )}
    </div>
  )
}
