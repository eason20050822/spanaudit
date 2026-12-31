import type { Group, Edge, Mention } from './groups'
type Pair = [Mention, Mention]
const key = (...xs: unknown[]) => JSON.stringify(xs)
const span = (m: Mention) => key(m.doc, m.start, m.end)
const local = (m: Mention) => key(m.doc, m.id)
export function alignMentions(a: Group, b: Group) {
  const result: Pair[] = []
  const usedA = new Set<Mention>(),
    usedB = new Set<Mention>()
  // Never let a recycled mention ID consume an exact span match later in the document.
  for (const f of [(m: Mention) => key(span(m), m.id), span, local]) {
    const index = new Map<string, Mention[]>()
    for (const m of b.mentions)
      if (!usedB.has(m)) {
        const k = f(m)
        if (!index.has(k)) index.set(k, [])
        index.get(k)!.push(m)
      }
    for (const m of a.mentions)
      if (!usedA.has(m)) {
        const n = index.get(f(m))?.shift()
        if (n) {
          result.push([m, n])
          usedA.add(m)
          usedB.add(n)
        }
      }
  }
  return result
}
function counts(keys: string[]) {
  const table = new Map<string, number>()
  for (const k of keys) table.set(k, (table.get(k) ?? 0) + 1)
  return table
}
const choose2 = (xs: Map<string, number>) =>
  Array.from(xs.values()).reduce((s, n) => s + (n * (n - 1)) / 2, 0)
const score = (precision: number, recall: number) => ({
  precision,
  recall,
  f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
})

function alignRelations(a: Group, b: Group, pairs: Pair[], cells: Map<string, number>) {
  const left = new Map(pairs.map(([m]) => [m.id, m.id]))
  const right = new Map(pairs.map(([m, n]) => [n.id, m.id]))
  const sizes = (g: Group) => new Map(g.clusters.map((c) => [c.id, c.members.length]))
  const sizeA = sizes(a),
    sizeB = sizes(b)
  const owner = (g: Group) => new Map(g.mentions.map((m) => [m.id, m.entity]))
  const ownerA = owner(a),
    ownerB = owner(b)
  function check(x: Edge, y: Edge) {
    const wrong = (side: 'head' | 'tail', pin: 'headPin' | 'tailPin') => {
      const intersection = cells.get(key(x[side], y[side]))
      return (
        !intersection ||
        intersection !== sizeA.get(x[side]) ||
        intersection !== sizeB.get(y[side]) ||
        (!!x[pin] && ownerA.get(x[pin]) !== x[side]) ||
        (!!y[pin] && ownerB.get(y[pin]) !== y[side])
      )
    }
    return { a: x.id, b: y.id, head: wrong('head', 'headPin'), tail: wrong('tail', 'tailPin') }
  }
  const pins = (e: Edge, ids: Map<string, string>) => {
    const h = ids.get(e.headPin),
      t = ids.get(e.tailPin)
    return h && t ? key(e.predicate, h, t) : ''
  }
  // Align on pins first. Only edges without comparable pins may fall back to evidence.
  // Sentence representations can differ between graph+evidence and proposed_reference.
  const sameSentence = (x: Edge, y: Edge) =>
    x.support.some(
      (s) =>
        s.doc &&
        y.support.some((t) => {
          if (s.doc !== t.doc) return false
          if (s.start >= 0 && t.start >= 0) return s.start === t.start && s.end === t.end
          if (s.text && t.text) return s.text === t.text
          return !!s.sentence && s.sentence === t.sentence
        }),
    )
  const usedA = new Set<string>(),
    usedB = new Set<string>()
  const aligned: ReturnType<typeof check>[] = []
  const byPredicate = new Map<string, Edge[]>()
  for (const e of b.edges) {
    if (!byPredicate.has(e.predicate)) byPredicate.set(e.predicate, [])
    byPredicate.get(e.predicate)!.push(e)
  }
  const rank = (m: ReturnType<typeof check>) => Number(m.head) + Number(m.tail)
  for (const exact of [true, false]) {
    const options = new Map<string, ReturnType<typeof check>[]>()
    for (const x of a.edges) {
      if (usedA.has(x.id)) continue
      const pin = pins(x, left)
      const matches = (byPredicate.get(x.predicate) ?? [])
        .filter((y) => {
          if (usedB.has(y.id)) return false
          const other = pins(y, right)
          return pin && other ? exact && other === pin : !exact && sameSentence(x, y)
        })
        .map((y) => check(x, y))
        .sort((u, v) => rank(u) - rank(v))
      options.set(x.id, matches)
    }
    // Re-route earlier tentative matches if a later edge only has one supporting sentence.
    const owners = new Map<string, ReturnType<typeof check>>()
    for (const start of options.keys()) {
      const queue = [start],
        owned = new Map<string, string>(),
        parents = new Map<string, ReturnType<typeof check>>()
      search: for (let i = 0; i < queue.length; i++) {
        for (const match of options.get(queue[i])!) {
          if (parents.has(match.b)) continue
          parents.set(match.b, match)
          const prev = owners.get(match.b)
          if (prev) {
            owned.set(prev.a, match.b)
            queue.push(prev.a)
            continue
          }
          let step = match
          while (true) {
            owners.set(step.b, step)
            if (step.a === start) break
            step = parents.get(owned.get(step.a)!)!
          }
          break search
        }
      }
    }
    for (const m of owners.values()) {
      aligned.push(m)
      usedA.add(m.a)
      usedB.add(m.b)
    }
  }
  const errors = aligned.filter((m) => m.head || m.tail)
  return {
    aligned,
    errors,
    missing: a.edges.filter((e) => !usedA.has(e.id)).map((e) => e.id),
    extra: b.edges.filter((e) => !usedB.has(e.id)).map((e) => e.id),
    accuracy: aligned.length ? (aligned.length - errors.length) / aligned.length : null,
  }
}

// A is the reference. B³ is mention-weighted, with both partitions restricted to the shared mentions.
// Sum intersections rather than enumerating a quadratic list of co-clustered pairs.
export function clusterMetrics(a: Group, b: Group) {
  const pairs = alignMentions(a, b)
  const n = pairs.length
  const gold = counts(pairs.map(([m]) => m.entity))
  const pred = counts(pairs.map(([, m]) => m.entity))
  const cells = counts(pairs.map(([m, v]) => key(m.entity, v.entity)))
  const tp = choose2(cells),
    positive = choose2(pred),
    reference = choose2(gold)
  const over = new Set<string>(),
    under = new Set<string>(),
    fragmented = new Set<string>()
  let p = 0,
    r = 0
  for (const [k, c] of cells) {
    const [x, y] = JSON.parse(k)
    const u = gold.get(x)!,
      v = pred.get(y)!
    if (v > c) over.add(y)
    if (u > c) {
      under.add(x)
      fragmented.add(y)
    }
    p += (c * c) / v
    r += (c * c) / u
  }
  const empty = Number(!positive && !reference)
  return {
    shared: n,
    onlyA: a.mentions.length - n,
    onlyB: b.mentions.length - n,
    pairwise: n ? score(positive ? tp / positive : empty, reference ? tp / reference : empty) : null,
    b3: n ? score(p / n, r / n) : null,
    tp,
    positive,
    reference,
    overPairs: positive - tp,
    underPairs: reference - tp,
    over: [...over],
    under: [...under],
    fragmented: [...fragmented],
    relations: alignRelations(a, b, pairs, cells),
  }
}
export type ClusterMetrics = ReturnType<typeof clusterMetrics>
