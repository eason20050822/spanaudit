import { clusterMetrics } from './clusterMetrics'
import { editRows, lineage, type Comparison } from './lineage'
import type { GroupReview } from './groupReview'
import type { Group } from './groups'

export type Mode = 'ab' | 'edit' | 'result'
export type Side = 'a' | 'b'
export type Scope = 0 | 1 | 2
export type DiagramOptions = { mode: Mode; depth: Scope; hidden: Record<Side, string[]> }
export type EventKind = 'both' | 'A' | 'B' | 'bad' | 'moved' | 'alias' | 'previous'
export interface FigNode {
  id: string
  name: string
  change: 'split' | 'merged' | 'core' | 'plain'
  error: boolean
}
export interface FigEdge {
  id: string
  head: string
  tail: string
  predicate: string
  event: EventKind
  lane: 'A' | 'B' | 'both'
}
export interface FigModel {
  nodes: FigNode[]
  edges: FigEdge[]
  seeds: string[]
}
export const noHidden = () => ({ a: [] as string[], b: [] as string[] })
export function sidesOf(view: GroupReview, mode: Mode): [Group, Group] {
  const { dual, original, current, reference } = view
  if (mode === 'edit') return [original, current]
  const left = dual?.plan.a ?? reference
  if (!left) throw Error('此组没有对照图')
  return [left, mode === 'ab' ? (dual?.plan.b ?? original) : current]
}
export function comparisonRows(view: GroupReview, mode: Mode, left: Group, right: Group): Comparison[] {
  if (mode === 'edit') return editRows(left, right, !!view.dual)
  const scores = mode === 'ab' ? (view.dual?.plan.metric ?? view.baseline) : view.metrics
  const rel = (scores ?? clusterMetrics(left, right)).relations
  const a = new Map(left.edges.map((e) => [e.id, e])),
    b = new Map(right.edges.map((e) => [e.id, e]))
  return [
    ...rel.aligned.map((m) => ({ ...m, a: a.get(m.a), b: b.get(m.b) })),
    ...rel.missing.map((id) => ({ a: a.get(id) })),
    ...rel.extra.map((id) => ({ b: b.get(id) })),
  ]
}
export function neighborhood(g: Group, seeds: Set<string>, depth: Scope, hidden: string[]) {
  const skip = new Set(hidden)
  const visible = new Set(
    g.clusters.filter((c) => !skip.has(c.id) && (!depth || seeds.has(c.id))).map((c) => c.id),
  )
  for (let step = 0; step < depth; step++) {
    const next = new Set<string>()
    for (const e of g.edges) {
      if (skip.has(e.head) || skip.has(e.tail)) continue
      if (visible.has(e.head)) next.add(e.tail)
      if (visible.has(e.tail)) next.add(e.head)
    }
    for (const id of next) visible.add(id)
  }
  return visible
}
export function figureModels(view: GroupReview, opt: DiagramOptions) {
  const [left, right] = sidesOf(view, opt.mode)
  const rows = comparisonRows(view, opt.mode, left, right)
  const before = opt.mode === 'edit'
  const { oldCore, newCore, split, merged } = lineage(left, right)
  function model(g: Group, side: Side, core: Set<string>): FigModel {
    const errors = new Set<string>()
    for (const row of rows) {
      const e = row[side]
      if (!e) continue
      if (!row.a || !row.b) {
        core.add(e.head)
        core.add(e.tail)
      }
      for (const end of ['head', 'tail'] as const)
        if (row[end]) {
          core.add(e[end])
          if (!before) errors.add(e[end])
        }
    }
    const visible = neighborhood(g, core, opt.depth, opt.hidden[side])
    const nodes: FigNode[] = g.clusters
      .filter((c) => visible.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        error: errors.has(c.id),
        change:
          side === 'b' && merged.has(c.id)
            ? 'merged'
            : side === 'a' && split.has(c.id)
              ? 'split'
              : core.has(c.id)
                ? 'core'
                : 'plain',
      }))
    const edges: FigEdge[] = []
    for (const r of rows) {
      const e = r[side]
      if (!e || !visible.has(e.head) || !visible.has(e.tail)) continue
      const lane = r.a && r.b ? 'both' : side === 'a' ? 'A' : 'B'
      const ends = (['head', 'tail'] as const).filter((end) => r[end])
      const originalKind: EventKind = ends.some((end) => split.has(e[end]))
        ? 'moved'
        : ends.some((end) => r.b && merged.has(r.b[end]))
          ? 'alias'
          : 'previous'
      edges.push({
        id: e.id,
        head: e.head,
        tail: e.tail,
        predicate: e.predicate,
        lane,
        event: r.moved ? (side === 'a' ? originalKind : 'moved') : r.head || r.tail ? 'bad' : lane,
      })
    }
    return { nodes, edges, seeds: [...core] }
  }
  const a = model(left, 'a', oldCore),
    b = model(right, 'b', newCore)
  const showA = new Set(a.edges.map((e) => e.id)),
    showB = new Set(b.edges.map((e) => e.id))
  const visibleRows = rows.filter((r) => (r.a && showA.has(r.a.id)) || (r.b && showB.has(r.b.id)))
  return { a, b, rows: visibleRows, total: rows.length, hasCore: !!(a.seeds.length || b.seeds.length) }
}
