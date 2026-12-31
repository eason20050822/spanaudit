import { alignMentions, clusterMetrics } from './clusterMetrics'
import { countsOf, type DualInput } from './agreement'
import { indexGroup, uniq, type Cluster, type Group, type GroupSource } from './groups'

export type Choice = 'A' | 'B' | 'CUSTOM'
export interface Unit {
  id: string
  base: string[]
  a: string[]
  b: string[]
  members: string[]
  partition: boolean
  edges: string[]
}
export function sameDocuments(base: Group, side: Group) {
  const docs = new Map(base.docs.map((d) => [d.id, d.text]))
  return (
    base.id === side.id &&
    base.docs.length === side.docs.length &&
    side.docs.every((d) => docs.get(d.id) === d.text)
  )
}
function entities(g: Group) {
  return new Map(g.clusters.map((c) => [c.id, c]))
}
export function agreementPlan(source: GroupSource) {
  const input = source.dual!
  const base = indexGroup(source.original),
    a = indexGroup(input.a),
    b = indexGroup(input.b)
  if (!sameDocuments(base, a) || !sameDocuments(base, b))
    throw Error('三份图的文档 ID 或原文不一致 · ' + base.id)
  const metric = clusterMetrics(a, b)
  const stats = countsOf(metric, input.first, input.second)
  const match = alignMentions(a, b)
  const bToA = new Map(match.map(([x, y]) => [y.id, x.id]))
  const original = alignMentions(a, base)
  const baseToA = new Map(original.map(([x, y]) => [y.id, x.id]))
  const sideA = entities(a),
    sideB = entities(b)
  // A component spans entire clusters in all three partitions. Choosing a partition
  // inside it cannot steal a mention from an unrelated decision.
  const parent = new Map(a.mentions.map((m) => [m.id, m.id]))
  function root(id: string): string {
    let value = id
    while (parent.get(value) !== value) value = parent.get(value)!
    parent.set(id, value)
    return value
  }
  function union(ids: (string | undefined)[]) {
    const known = ids.filter((id): id is string => !!id && parent.has(id))
    for (const m of known.slice(1)) parent.set(root(m), root(known[0]))
  }
  for (const c of a.clusters) union(c.members)
  for (const c of b.clusters) union(c.members.map((id) => bToA.get(id)))
  for (const c of base.clusters) union(c.members.map((id) => baseToA.get(id)))
  const left = new Map(a.edges.map((e) => [e.id, e])),
    right = new Map(b.edges.map((e) => [e.id, e]))
  const touched = new Map<string, string[]>()
  for (const err of metric.relations.errors) {
    const x = left.get(err.a)!,
      y = right.get(err.b)!
    const anchors: string[] = []
    for (const side of ['head', 'tail'] as const) {
      if (!err[side]) continue
      const m = sideA.get(x[side])!.members[0],
        n = bToA.get(sideB.get(y[side])!.members[0])
      // A head and a tail can be decided independently. A disagreement over
      // one endpoint ties its competing owners into the same decision unit.
      union([m, n])
      if (m) anchors.push(m)
    }
    touched.set(err.a, anchors)
  }
  const unresolvedEvidence = !!(
    metric.onlyA ||
    metric.onlyB ||
    stats.extra ||
    stats.missing ||
    [...a.clusters, ...b.clusters].some((c) => !c.members.length)
  )
  const units: Unit[] = []
  const grouped = new Map<string, string[]>()
  for (const m of a.mentions) {
    const id = root(m.id)
    if (!grouped.has(id)) grouped.set(id, [])
    grouped.get(id)!.push(m.id)
  }
  function belongs(nodes: Cluster[], set: Set<string>, translation?: Map<string, string>) {
    return nodes
      .filter((c) => c.members.some((id) => set.has(translation ? (translation.get(id) ?? '') : id)))
      .map((c) => c.id)
  }
  if (unresolvedEvidence) {
    // Whole-graph adoption preserves independent additions, deletions and unbound evidence.
    units.push({
      id: 'whole',
      base: [...entities(base).keys()],
      a: [...sideA.keys()],
      b: [...sideB.keys()],
      members: a.mentions.map((m) => m.id),
      partition: true,
      edges: uniq([...touched.keys(), ...metric.relations.missing]),
    })
  } else {
    for (const members of grouped.values()) {
      const set = new Set(members)
      const as = belongs(a.clusters, set),
        bs = belongs(b.clusters, set, bToA)
      const partition =
        as.some((id) => metric.under.includes(id)) || bs.some((id) => metric.over.includes(id))
      const edges = [...touched].filter(([, ids]) => ids.some((id) => set.has(id))).map(([id]) => id)
      if (partition || edges.length)
        units.push({
          id: 'u' + (units.length + 1),
          base: belongs(base.clusters, set, baseToA),
          a: as,
          b: bs,
          members,
          partition,
          edges,
        })
    }
  }
  const tagDisputes = stats.labels.filter((v) => v.a !== v.b)
  const needsReview = [input.first, input.second].some((v) => ['pending', 'flagged'].includes(v.status))
  const disputed = !!(units.length || tagDisputes.length || needsReview)
  return {
    base,
    a,
    b,
    metric,
    stats,
    units,
    bToA,
    baseToA,
    tagDisputes,
    needsReview,
    disputed,
    whole: unresolvedEvidence,
    fromA: clusterMetrics(base, a),
    fromB: clusterMetrics(base, b),
    reviewers: [input.first, input.second] as const,
  }
}
export type Plan = ReturnType<typeof agreementPlan>
export function asDual(original: GroupSource['original'], dual: DualInput): GroupSource {
  return { original, dual }
}
