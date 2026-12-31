import { alignMentions, clusterMetrics } from './clusterMetrics'
import type { Group, Edge } from './groups'

export interface Comparison {
  a?: Edge
  b?: Edge
  head?: boolean
  tail?: boolean
  moved?: boolean
}
// Full member set equivalence is used for evaluation. For a before/after
// figure retain one successor per original cluster, so an edge remaining on
// the retained node is not called a redirect. Ignore mere ID renamings.
export function lineage(a: Group, b: Group) {
  const successors = new Map<string, Set<string>>(),
    sources = new Map<string, Set<string>>()
  const overlap = new Map<string, { a: string; b: string; n: number }>()
  for (const [x, y] of alignMentions(a, b)) {
    if (!successors.has(x.entity)) successors.set(x.entity, new Set())
    if (!sources.has(y.entity)) sources.set(y.entity, new Set())
    successors.get(x.entity)!.add(y.entity)
    sources.get(y.entity)!.add(x.entity)
    const key = JSON.stringify([x.entity, y.entity])
    if (!overlap.has(key)) overlap.set(key, { a: x.entity, b: y.entity, n: 0 })
    overlap.get(key)!.n++
  }
  const inherit = new Map<string, string>()
  const reserved = new Set<string>()
  // Prefer a surviving ID with actual shared mentions. Otherwise take the
  // largest intersection, breaking equal counts in original mention order.
  const pairs = [...overlap.values()].sort((x, y) => Number(y.a === y.b) - Number(x.a === x.b) || y.n - x.n)
  for (const p of pairs)
    if (!inherit.has(p.a) && !reserved.has(p.b)) {
      inherit.set(p.a, p.b)
      reserved.add(p.b)
    }
  for (const c of a.clusters)
    if (!c.members.length && b.clusters.some((d) => !d.members.length && d.id === c.id))
      inherit.set(c.id, c.id)
  const multiple = (m: Map<string, Set<string>>) => new Set([...m.keys()].filter((id) => m.get(id)!.size > 1))
  const split = multiple(successors),
    merged = multiple(sources)
  const oldCore = new Set([...split, ...Array.from(merged, (id) => [...sources.get(id)!]).flat()])
  const newCore = new Set([...merged, ...Array.from(split, (id) => [...successors.get(id)!]).flat()])
  return { inherit, split, merged, oldCore, newCore }
}
export function editRows(a: Group, b: Group, acrossSchemas: boolean): Comparison[] {
  const map = lineage(a, b).inherit
  const aligned = acrossSchemas ? clusterMetrics(a, b).relations.aligned : []
  const match = new Map(aligned.map((pair) => [pair.a, pair.b]))
  const used = new Set(match.values())
  const right = new Map(b.edges.map((e) => [e.id, e]))
  const rows: Comparison[] = a.edges.map((x) => {
    let y = right.get(match.get(x.id)!)
    // A manual pin correction may defeat pin-based matching. Same relation ID
    // and predicate identify that edge within a revision.
    if (!y && !used.has(x.id) && right.get(x.id)?.predicate === x.predicate) y = right.get(x.id)
    if (!y) return { a: x }
    used.add(y.id)
    const head = map.get(x.head) !== y.head,
      tail = map.get(x.tail) !== y.tail
    return { a: x, b: y, head, tail, moved: head || tail }
  })
  for (const y of b.edges) if (!used.has(y.id)) rows.push({ b: y })
  return rows
}
