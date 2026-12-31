import type { FigNode, FigEdge } from './figure'
export interface Point {
  x: number
  y: number
}
export interface Box extends Point {
  width: number
  height: number
}
export type NodeBox = FigNode & Box & { caption: string; code: string }
export type Route = FigEdge & Box & { points: Point[]; caption: string }
export type Panel = { nodes: NodeBox[]; edges: Route[]; width: number; height: number; seeds: string[] }

// Conservative widths independent of local fonts. Preserve complete strings in
// SVG titles, and clip the visible caption by code point rather than UTF-16 unit.
export function fitCaption(value: string, font: number, limit: number) {
  const chars = Array.from(value.replace(/\s+/gu, ' ').trim())
  const unit = (ch: string) =>
    /^[0-9A-Za-z_]$/.test(ch) ? (/[MWmw]/.test(ch) ? 1 : 0.76) : ch === ' ' ? 0.38 : 1.08
  let width = 0,
    caption = ''
  for (const c of chars) {
    if (width + unit(c) * font > limit) {
      while (caption && width + font > limit) {
        const last = Array.from(caption).pop()!
        width -= unit(last) * font
        caption = caption.slice(0, -last.length)
      }
      return { caption: caption + '…', width: Math.ceil(width + font) }
    }
    width += unit(c) * font
    caption += c
  }
  return { caption, width: Math.ceil(width) }
}
export function intersects(a: Box, b: Box, gap = 5) {
  return (
    Math.abs(a.x - b.x) * 2 < a.width + b.width + gap * 2 &&
    Math.abs(a.y - b.y) * 2 < a.height + b.height + gap * 2
  )
}
export function avoidLabels(nodes: NodeBox[], edges: Route[]) {
  const occupied: Box[] = [...nodes]
  return edges.map((e) => {
    const free = (box: Box) => !occupied.some((b) => intersects(box, b))
    let box = e
    if (!free(e)) {
      const choices = e.points
        .slice(1, -1)
        .map((p) => ({ ...e, ...p }))
        .sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))
      const nearby = choices.find(free)
      if (nearby) box = nearby
      else {
        // Search complete unobstructed lanes on both sides of the nominal position.
        for (let r = 1; ; r++) {
          const d = r * 16
          const found = [
            [0, -d],
            [0, d],
            [d, 0],
            [-d, 0],
            [d, d],
            [-d, d],
            [d, -d],
            [-d, -d],
          ]
            .map(([x, y]) => ({ ...e, x: e.x + x, y: e.y + y }))
            .find(free)
          if (found) {
            box = found
            break
          }
        }
      }
    }
    occupied.push(box)
    return box
  })
}
export function bounds(nodes: NodeBox[], edges: Route[], pad = 22) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  function add(x: number, y: number, w: number, h: number) {
    left = Math.min(left, x - w / 2)
    top = Math.min(top, y - h / 2)
    right = Math.max(right, x + w / 2)
    bottom = Math.max(bottom, y + h / 2)
  }
  for (const n of nodes) add(n.x, n.y, n.width, n.height)
  for (const e of edges) {
    add(e.x, e.y, e.width, e.height)
    for (const p of e.points) add(p.x, p.y, 0, 0)
  }
  return nodes.length
    ? { x: left - pad, y: top - pad, width: right - left + pad * 2, height: bottom - top + pad * 2 }
    : { x: 0, y: 0, width: 480, height: 270 }
}
const mix = (a: Point, b: Point, f: number) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
const xy = (p: Point) => p.x + ' ' + p.y
export function routePath(points: Point[]) {
  const len = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  let path = 'M ' + xy(points[0])
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1],
      b = points[i],
      c = points[i + 1]
    const mid = (x: Point) => mix(b, x, Math.min(0.48, 15 / len(b, x)))
    path += ' L ' + xy(mid(a)) + ' Q ' + xy(b) + ' ' + xy(mid(c))
  }
  return path + ' L ' + xy(points[points.length - 1])
}
export function dragNode(panel: Panel, id: string, delta: Point): Panel {
  const move = <T extends Point>(p: T, t = 1) => ({ ...p, x: p.x + delta.x * t, y: p.y + delta.y * t })
  const target = panel.nodes.find((n) => n.id === id)!
  const after = move(target)
  if (panel.nodes.some((n) => n !== target && intersects(n, after, 8))) return panel
  const nodes = panel.nodes.map((n) => (n === target ? after : n))
  const edges = panel.edges.map((e) => {
    if (e.head !== id && e.tail !== id) return e
    const loop = e.head === e.tail
    const points = e.points.map((p, i) => {
      const f = i / (e.points.length - 1)
      return move(p, loop ? 1 : e.head === id ? 1 - f : f)
    })
    return { ...move(e, loop ? 1 : 0.5), points }
  })
  return { ...panel, nodes, edges: avoidLabels(nodes, edges) }
}
