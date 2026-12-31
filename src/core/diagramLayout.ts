import type { Point } from './diagramGeometry'
import { Graph, layout, type GraphLabel, type NodeLabel, type EdgeLabel } from '@dagrejs/dagre'
import { figureModels, type DiagramOptions, type FigModel } from './figure'
import { avoidLabels, bounds, fitCaption, type NodeBox, type Panel, type Route } from './diagramGeometry'
import type { GroupReview } from './groupReview'

function arrange(model: FigModel, direction: 'TB' | 'LR'): Panel {
  const dag = new Graph<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true })
  dag.setGraph({
    rankdir: direction,
    nodesep: 42,
    edgesep: 23,
    ranksep: direction === 'LR' ? 56 : 68,
    ranker: model.nodes.length > 60 ? 'longest-path' : 'network-simplex',
  })
  const linked = new Set(model.edges.flatMap((e) => [e.head, e.tail]))
  const key = new Map(model.nodes.map((n, i) => [n.id, 'v' + i]))
  const nodes: NodeBox[] = model.nodes.map((n) => {
    const title = fitCaption(n.name, 15, 154),
      code = fitCaption(n.id, 12, 119)
    const width = Math.max(118, title.width + 30, code.width + 48)
    const height = 54
    if (linked.has(n.id)) dag.setNode(key.get(n.id)!, { width, height })
    return { ...n, caption: title.caption, code: code.caption, x: 0, y: 0, width, height }
  })
  const labels = model.edges.map((e, i) => {
    const text = fitCaption(e.predicate, 13, 122)
    dag.setEdge(
      key.get(e.head)!,
      key.get(e.tail)!,
      { width: Math.max(48, text.width + 17), height: 24, labelpos: 'c' },
      'e' + i,
    )
    return text.caption
  })
  if (linked.size) layout(dag)
  for (const n of nodes)
    if (linked.has(n.id)) {
      const p = dag.node(key.get(n.id)!)
      n.x = p.x!
      n.y = p.y!
    }
  const routed: Route[] = model.edges.map((e, i) => {
    const result = dag.edge(key.get(e.head)!, key.get(e.tail)!, 'e' + i)
    const points = result.points!.map(({ x, y }) => ({ x, y }))
    const mid = points[Math.floor(points.length / 2)]
    return {
      ...e,
      caption: labels[i],
      points,
      x: result.x ?? mid.x,
      y: result.y ?? mid.y,
      width: result.width!,
      height: result.height!,
    }
  })
  const singles = nodes.filter((n) => !linked.has(n.id))
  if (singles.length) {
    const count = Math.max(1, Math.ceil(Math.sqrt(singles.length * 0.8)))
    const step = Math.max(...singles.map((n) => n.width)) + 20
    const width = dag.graph().width ?? 0
    const start = linked.size
      ? bounds(
          nodes.filter((n) => linked.has(n.id)),
          routed,
          0,
        ).height + 74
      : 0
    singles.forEach((n, i) => {
      const cols = Math.min(count, singles.length - Math.floor(i / count) * count)
      n.x = width / 2 + ((i % count) - (cols - 1) / 2) * step
      n.y = start + Math.floor(i / count) * 78
    })
  }
  if ([...nodes, ...routed].some((n) => ![n.x, n.y, n.width, n.height].every(Number.isFinite)))
    throw Error('图谱布局异常，请缩小子图范围')
  const edges = avoidLabels(nodes, routed)
  const box = bounds(nodes, edges, 24)
  for (const n of [...nodes, ...edges]) {
    n.x -= box.x
    n.y -= box.y
  }
  for (const edge of edges)
    for (const p of edge.points) {
      p.x -= box.x
      p.y -= box.y
    }
  return { nodes, edges, width: box.width, height: box.height, seeds: model.seeds }
}
// Compare compact layouts by the number of proper route intersections. Shared
// endpoints and bends are not crossings. This extra pass is for small figures.
export function crossings(panel: Panel) {
  const segments = panel.edges.flatMap((e) =>
    e.points.slice(1).map((end, i) => ({ id: e.id, start: e.points[i], end })),
  )
  const orient = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  let count = 0
  for (const [i, { id, start: a, end: b }] of segments.entries())
    for (let j = 0; j < i; j++) {
      const { id: other, start: c, end: d } = segments[j]
      if (other === id) continue
      if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) count++
    }
  return count
}
function bestSide(model: FigModel, direction: 'TB' | 'LR') {
  let best = arrange(model, direction)
  if (model.edges.length > 36) return best
  let n = crossings(best)
  if (n) {
    const reversed = { ...model, nodes: model.nodes.slice().reverse() }
    const offset = Math.ceil(model.nodes.length / 3)
    const rotated = { ...model, nodes: [...model.nodes.slice(offset), ...model.nodes.slice(0, offset)] }
    for (const variant of [
      reversed,
      rotated,
      { ...model, edges: model.edges.slice().reverse() },
      { ...reversed, edges: model.edges.slice().reverse() },
    ]) {
      const panel = arrange(variant, direction)
      const cost = crossings(panel)
      if (cost < n && panel.width * panel.height <= 1.35 * best.width * best.height) {
        best = panel
        n = cost
      }
      if (!n) break
    }
  }
  return best
}
export function diagramLayout(a: FigModel, b: FigModel) {
  // Keep both panels on one scale, even if only the right-hand graph was split.
  function candidate(direction: 'TB' | 'LR') {
    const left = bestSide(a, direction),
      right = bestSide(b, direction)
    const width = Math.max(left.width, right.width, 390),
      height = Math.max(left.height, right.height, 208)
    return { left, right, width, height, direction }
  }
  const lr = candidate('LR')
  if (a.nodes.length + b.nodes.length > 160) return lr
  const tb = candidate('TB')
  const fit = (c: typeof lr) =>
    Math.min(680 / c.width, 384 / c.height) /
    (1 + (a.edges.length + b.edges.length <= 72 ? 0.085 * (crossings(c.left) + crossings(c.right)) : 0))
  return fit(tb) > fit(lr) * 1.03 ? tb : lr
}
export function makeDiagram(view: GroupReview, opt: DiagramOptions) {
  const { a, b, ...details } = figureModels(view, opt)
  return { ...details, ...diagramLayout(a, b) }
}
export type Diagram = ReturnType<typeof makeDiagram>
