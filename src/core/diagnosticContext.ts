import { alignMentions } from './clusterMetrics'
import { aliasTest, type GroupReview } from './groupReview'
import { uniq, type Group } from './groups'

export interface RiskTarget {
  focus: string
  related: string[]
  risk: 'over' | 'under' | 'both'
}

// A split candidate is a single cross-document cluster. A merge candidate is a
// set of flagged fragments that together span documents. No reference text
// or reviewer metadata is passed to makeContext.
export function riskTargets(review: GroupReview): RiskTarget[] {
  const { current: g, alerts, dual, reference } = review
  const over = new Set(alerts.over),
    under = new Set(alerts.under)
  const neighbors = new Map<string, Set<string>>()
  function relate(x: string, y: string) {
    if (x === y) return
    if (!neighbors.has(x)) neighbors.set(x, new Set())
    neighbors.get(x)!.add(y)
  }
  const match = aliasTest(g)
  const fragments = g.clusters.map((c, i) => ({ c, i })).filter((v) => under.has(v.c.id))
  for (const x of fragments) for (const y of fragments) if (x !== y && match(x.i, y.i)) relate(x.c.id, y.c.id)
  const comparisons = dual ? [dual.plan.a, dual.plan.b] : reference ? [reference] : []
  for (const other of comparisons) {
    const forward = new Map<string, Set<string>>(),
      reverse = new Map<string, Set<string>>()
    for (const [m, n] of alignMentions(g, other)) {
      if (!forward.has(m.entity)) forward.set(m.entity, new Set())
      if (!reverse.has(n.entity)) reverse.set(n.entity, new Set())
      forward.get(m.entity)!.add(n.entity)
      reverse.get(n.entity)!.add(m.entity)
    }
    for (const [id, set] of forward) if (set.size > 1) over.add(id)
    for (const set of reverse.values()) for (const x of set) for (const y of set) relate(x, y)
  }
  const docs = new Map(g.mentions.map((m) => [m.id, m.doc]))
  const members = new Map(g.clusters.map((c) => [c.id, c.members]))
  const seen = new Set<string>(),
    out: RiskTarget[] = []
  for (const c of g.clusters) {
    if (!c.members.length) continue
    const related = [...(neighbors.get(c.id) ?? [])].filter((x) => members.get(x)?.length)
    const split = over.has(c.id) && new Set(c.members.map((m) => docs.get(m))).size > 1
    const ids = [c.id, ...related]
    const key = JSON.stringify([...ids].sort())
    const merge =
      related.length > 0 &&
      !seen.has(key) &&
      new Set(ids.flatMap((id) => members.get(id)!).map((m) => docs.get(m))).size > 1
    if (!split && !merge) continue
    if (merge) seen.add(key)
    out.push({
      focus: c.id,
      related: merge ? related : [],
      risk: split ? (merge ? 'both' : 'over') : 'under',
    })
  }
  return out
}
function sentence(chars: string[], a: number, b: number) {
  // Offsets and clipping use Unicode code points. Do not include adjacent
  // sentences even if a source supplied a paragraph as one evidence span.
  const stop = (i: number) =>
    /[。？！!?；;\r\n]/u.test(chars[i]) ||
    (chars[i] === '.' && !(/\d/.test(chars[i - 1]) && /\d/.test(chars[i + 1])))
  let start = a,
    end = b
  while (start > Math.max(0, a - 96) && !stop(start - 1)) start--
  while (end < Math.min(chars.length, b + 96) && !stop(end - 1)) end++
  return { start, end, text: chars.slice(start, end).join('').trim() }
}
const clip = (s: string, cap = 48) => Array.from(s).slice(0, cap).join('')
export function makeContext(g: Group, target: RiskTarget) {
  const ids = [target.focus, ...target.related]
  const active = new Map(ids.map((id, i) => [id, 'C' + (i + 1)]))
  const mentions = g.mentions.filter((m) => active.has(m.entity))
  const docs = uniq(mentions.map((m) => m.doc))
  if (!mentions.length || docs.length < 2) throw Error('当前候选未跨文档')
  if (mentions.length > 48 || ids.length > 10 || mentions.some((m) => Array.from(m.surface).length > 120))
    throw Error('候选范围过大，请先人工缩小候选范围')
  const texts = new Map(g.docs.filter((d) => docs.includes(d.id)).map((d) => [d.id, Array.from(d.text)]))
  const sentences: { id: string; doc: string; text: string }[] = []
  const sentenceIds = new Map<string, string>()
  const codes = new Map<string, string>()
  const rows = mentions.map((m, i) => {
    const { start, end, text } = sentence(texts.get(m.doc)!, m.start, m.end)
    const key = JSON.stringify([m.doc, start, end])
    if (!sentenceIds.has(key)) {
      const id = 'S' + (sentences.length + 1)
      sentences.push({ id, doc: 'D' + (docs.indexOf(m.doc) + 1), text })
      sentenceIds.set(key, id)
    }
    const id = 'M' + (i + 1)
    codes.set(m.id, id)
    return { id, cluster: active.get(m.entity)!, surface: m.surface, sentence: sentenceIds.get(key)! }
  })
  const names = new Map(g.clusters.map((c) => [c.id, clip(c.aliases[0] || '关联实体')]))
  const endpoint = (id: string, pin: string) =>
    active.has(id) ? { cluster: active.get(id)!, mention: codes.get(pin) ?? '' } : { surface: names.get(id)! }
  const links = g.edges.filter((e) => active.has(e.head) || active.has(e.tail))
  const triples = links.slice(0, 32).map((e) => ({
    head: endpoint(e.head, e.headPin),
    predicate: clip(e.predicate),
    tail: endpoint(e.tail, e.tailPin),
  }))
  return {
    target,
    ids,
    mids: mentions.map((m) => m.id),
    docs,
    omitted: links.length - triples.length,
    payload: { focus: 'C1', mentions: rows, sentences, triples },
  }
}
export type DiagnosticContext = ReturnType<typeof makeContext>
export function diagnosticCases(review: GroupReview) {
  return riskTargets(review).map((target) => {
    try {
      return { target, context: makeContext(review.current, target), error: '' }
    } catch (e) {
      return { target, context: undefined, error: (e as Error).message }
    }
  })
}
export type DiagnosticCase = ReturnType<typeof diagnosticCases>[number]
