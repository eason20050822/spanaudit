import { agreementPlan, type Plan } from './adjudication'
import { decide } from './verdict'
import { indexGroup, uniq, type Group, type GroupSource } from './groups'
import { clusterMetrics, type ClusterMetrics } from './clusterMetrics'
import { resolveGroup, type History } from './groupEdit'
export function aliasTest(g: Group) {
  const clean = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}]/gu, '')
  const names = g.clusters.map((c) => uniq([c.name, ...c.aliases].map(clean)).filter(Boolean))
  const similar = (a: string, b: string) =>
    a === b ||
    (Math.min(a.length, b.length) >= 3 &&
      Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.6 &&
      (a.includes(b) || b.includes(a)))
  return (i: number, j: number) => names[i].some((a) => names[j].some((b) => similar(a, b)))
}
export function warnings(g: Group, metrics?: ClusterMetrics) {
  const over = new Set(metrics?.over),
    under = new Set(metrics?.fragmented)
  if (!metrics || metrics.onlyB) {
    const match = aliasTest(g)
    const mentions = new Map(g.mentions.map((m) => [m.id, m]))
    for (const [i, c] of g.clusters.entries()) {
      for (let j = 0; j < i; j++)
        if (match(i, j)) {
          under.add(c.id)
          under.add(g.clusters[j].id)
        }
      const ms = c.members.map((m) => mentions.get(m)!)
      if (new Set(ms.map((m) => m.doc)).size < 2) continue
      const contexts = new Map<string, Set<string>>()
      for (const e of g.edges) {
        for (const side of ['head', 'tail'] as const)
          if (e[side] === c.id) {
            const doc = mentions.get(side === 'head' ? e.headPin : e.tailPin)?.doc || e.support[0]?.doc
            if (!doc) continue
            if (!contexts.has(doc)) contexts.set(doc, new Set())
            contexts.get(doc)!.add('p' + e.predicate)
            contexts.get(doc)!.add('n' + (side === 'head' ? e.tail : e.head))
          }
      }
      const features = [...contexts.values()]
      if (
        new Set(ms.map((m) => m.type).filter(Boolean)).size > 1 ||
        features.some((a, j) => features.slice(0, j).some((b) => ![...a].some((x) => b.has(x))))
      )
        over.add(c.id)
    }
  }
  return { over: [...over], under: [...under] }
}
export function groupReview(source: GroupSource, history: History, plan?: Plan) {
  if (source.dual) plan ??= agreementPlan(source)
  const verdict = source.dual && plan ? decide(source.dual.a, source.dual.b, plan, history.past) : undefined
  const original = plan?.base ?? indexGroup(source.original)
  const reference = source.reference ? indexGroup(source.reference) : undefined
  const current = verdict
    ? indexGroup(verdict.result)
    : history.past.length
      ? indexGroup(resolveGroup(source.original, history.past))
      : original
  const baseline = reference && clusterMetrics(reference, original)
  const metrics = reference && (current === original ? baseline : clusterMetrics(reference, current))
  const old = new Map(original.edges.map((e) => [e.id, e]))
  const moved = current.edges
    .filter((e) => {
      const before = old.get(e.id)
      return before && (before.head !== e.head || before.tail !== e.tail)
    })
    .map((e) => e.id)
  return {
    original,
    dual: plan && verdict ? { plan, state: verdict.state } : undefined,
    reference,
    current,
    baseline,
    metrics,
    moved,
    alerts: warnings(current, metrics),
    history,
  }
}
export type GroupReview = ReturnType<typeof groupReview>
