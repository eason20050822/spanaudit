import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Fullscreen, Minus, Plus } from 'lucide-react'
import { dragNode, routePath, type Panel, type Point } from '../core/diagramGeometry'
import { palette, stroke, type Theme } from '../core/print'
import type { Side, EventKind } from '../core/figure'

type Props = {
  panel: Panel
  width: number
  height: number
  theme: Theme
  side: Side
  selected?: string
  pick: (id: string) => void
}
const initial = { k: 1, x: 0, y: 0 }
const symbols: EventKind[] = ['both', 'bad', 'A', 'B', 'moved', 'alias', 'previous']
type Camera = typeof initial
export function FigureCanvas({ panel, width, height, theme, side, selected, pick }: Props) {
  const [figure, update] = useState(panel)
  const [camera, setCamera] = useState(initial)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id?: string; point: Point; start: Panel; camera: Camera }>(undefined)
  const prefix = side === 'a' ? 'arrow-left-' : 'arrow-right-'
  const c = palette[theme]
  const centerX = panel.width / 2,
    centerY = panel.height / 2
  function coords(x: number, y: number) {
    return new DOMPoint(x, y).matrixTransform(svg.current!.getScreenCTM()!.inverse())
  }
  function zoom(factor: number, center: Point = { x: centerX, y: centerY }) {
    setCamera((prev) => {
      const k = Math.max(0.2, Math.min(20, prev.k * factor))
      return {
        k,
        x: center.x + ((prev.x - center.x) * k) / prev.k,
        y: center.y + ((prev.y - center.y) * k) / prev.k,
      }
    })
  }
  useEffect(() => {
    const el = svg.current!
    function wheel(e: WheelEvent) {
      e.preventDefault()
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, coords(e.clientX, e.clientY))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [panel])
  function down(e: PointerEvent<SVGElement>, id?: string) {
    if (e.button !== 0) return
    e.stopPropagation()
    svg.current!.setPointerCapture(e.pointerId)
    drag.current = { id, point: coords(e.clientX, e.clientY), start: figure, camera }
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (!d) return
    const p = coords(e.clientX, e.clientY)
    const dx = p.x - d.point.x,
      dy = p.y - d.point.y
    if (d.id) update(dragNode(d.start, d.id, { x: dx / d.camera.k, y: dy / d.camera.k }))
    else setCamera({ ...d.camera, x: d.camera.x + dx, y: d.camera.y + dy })
  }
  const byId = new Map(figure.nodes.map((n) => [n.id, n.name]))
  const reset = () => {
    update(panel)
    setCamera(initial)
  }
  return (
    <div className="graph-stage">
      <svg
        className="network"
        ref={svg}
        aria-label="三元组网络"
        viewBox={[centerX - width / 2, centerY - height / 2, width, height].join(' ')}
        onPointerDown={(e) => down(e)}
        onPointerMove={move}
        onPointerUp={() => {
          drag.current = undefined
        }}
        onPointerCancel={() => {
          drag.current = undefined
        }}
      >
        <defs>
          {symbols.map((event) => (
            <marker
              key={event}
              id={prefix + event}
              viewBox="0 0 10 10"
              refX="9.8"
              refY="5"
              markerWidth="10.5"
              markerHeight="10.5"
              markerUnits="userSpaceOnUse"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 L2 5 Z" fill={stroke(c, side, event).color} />
            </marker>
          ))}
        </defs>
        <g
          data-camera="true"
          transform={'translate(' + camera.x + ' ' + camera.y + ') scale(' + camera.k + ')'}
        >
          {!figure.nodes.length && (
            <text x={centerX} y={centerY} fontSize={16} fill={c.muted} textAnchor="middle">
              无可见节点
            </text>
          )}
          {figure.edges.map((edge) => {
            const { color, dash } = stroke(c, side, edge.event)
            const active = selected === edge.id
            const d = routePath(edge.points)
            return (
              <g
                key={edge.id}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => pick(edge.id)}
                className="figure-route"
                cursor="pointer"
              >
                <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                <path
                  d={d}
                  fill="none"
                  className="edge-stroke"
                  stroke={color}
                  strokeWidth={active ? 3.1 : edge.event === 'both' ? 1.55 : 2.4}
                  strokeDasharray={dash}
                  markerEnd={'url(#' + prefix + edge.event + ')'}
                />
              </g>
            )
          })}
          {figure.edges.map((edge) => {
            const { color } = stroke(c, side, edge.event)
            const active = selected === edge.id
            const title = [byId.get(edge.head), edge.predicate, byId.get(edge.tail)].join(' → ')
            return (
              <g
                className={'graph-edge ' + (active ? 'picked' : '')}
                key={edge.id}
                data-side={edge.lane}
                data-event={edge.event === 'alias' || edge.event === 'previous' ? 'moved' : edge.event}
                data-legend={edge.event === 'moved' && side === 'a' ? 'cross' : edge.event}
                role="button"
                tabIndex={0}
                aria-label={title}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => pick(edge.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    pick(edge.id)
                  }
                }}
              >
                <title>{title}</title>
                <rect
                  x={edge.x - edge.width / 2}
                  y={edge.y - edge.height / 2}
                  width={edge.width}
                  height={edge.height}
                  rx={theme === 'paper' ? 3 : 6}
                  fill={active && theme === 'dark' ? color : c.caption}
                  stroke={color}
                  strokeOpacity={active ? 1 : 0.54}
                  strokeWidth={active ? 1.55 : 1}
                />
                <text
                  x={edge.x}
                  y={edge.y + 4.5}
                  fill={active && theme === 'dark' ? '#0d1823' : color}
                  fontSize={13}
                  fontWeight={active ? 650 : 500}
                  textAnchor="middle"
                >
                  {edge.caption}
                </text>
              </g>
            )
          })}
          {figure.nodes.map((n) => {
            const color = n.error
              ? c.bad
              : n.change === 'merged'
                ? c.merged
                : n.change === 'split'
                  ? c.bad
                  : n.change === 'core'
                    ? c.core
                    : c.line
            const badge = n.change === 'merged' ? '合并' : n.change === 'split' ? '拆分' : n.error ? '!' : ''
            const label = n.code + (badge ? ' · ' + badge : '')
            return (
              <g
                key={n.id}
                className="graph-node"
                data-change={n.change}
                data-legend={n.change === 'merged' ? 'merged' : undefined}
                data-error={n.error || undefined}
                transform={'translate(' + n.x + ' ' + n.y + ')'}
                onPointerDown={(e) => down(e, n.id)}
              >
                <title>{n.id + ' · ' + n.name}</title>
                <rect
                  x={-n.width / 2}
                  y={-n.height / 2}
                  width={n.width}
                  height={n.height}
                  fill={c.node}
                  rx={theme === 'paper' ? 5 : 9}
                  stroke={color}
                  strokeWidth={n.change === 'plain' ? 1.3 : 2}
                />
                {n.change === 'merged' && (
                  <rect
                    x={-n.width / 2 + 4}
                    y={-n.height / 2 + 4}
                    width={n.width - 8}
                    height={n.height - 8}
                    fill="none"
                    rx={theme === 'paper' ? 2 : 6}
                    stroke={c.merged}
                    strokeWidth={1.1}
                  />
                )}
                <text x={0} y={-2} textAnchor="middle" fontWeight={600} fontSize={15} fill={c.ink}>
                  {n.caption}
                </text>
                <text
                  x={0}
                  y={16}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={500}
                  fill={badge ? color : c.muted}
                >
                  {label}
                </text>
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
        <button aria-label="重置图谱" onClick={reset}>
          <Fullscreen size={14} />
        </button>
      </div>
    </div>
  )
}
