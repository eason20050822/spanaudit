import { cells, relaxed } from './align'
import { kinds, type Case, type Kind, type Metrics, type Score, type Pair, sides } from './types'

type Counts = { gold: number; pred: number; tp: number[] }
const zero = (): Counts => ({ gold: 0, pred: 0, tp: [0, 0, 0] })
const divide = (a: number, b: number) => (b ? a / b : 0)
const f1 = (c: Counts, i: number) => divide(2 * c.tp[i], c.gold + c.pred)
function increment(m: Map<string, number>, s: string, n = 1) {
  m.set(s, (m.get(s) ?? 0) + n)
}

export function agreement(matrix: Metrics['matrix']) {
  const rows = new Map<string, number>(),
    cols = new Map<string, number>()
  let n = 0,
    same = 0
  matrix.forEach((r, a) =>
    r.forEach((count, b) => {
      n += count
      if (a === b) same += count
      increment(rows, a, count)
      increment(cols, b, count)
    }),
  )
  let chance = 0
  rows.forEach((v, k) => {
    chance += v * (cols.get(k) ?? 0)
  })
  const denominator = n * n - chance
  return { units: n, kappa: denominator ? (same * n - chance) / denominator : null }
}

export function evaluate(samples: Case[], pair: Pair): Metrics {
  const counts = Object.fromEntries(kinds.map((k) => [k, 0])) as Record<Kind, number>
  const matrix: Metrics['matrix'] = new Map()
  const classes = new Map<string, Counts>()
  const get = (s: string) => {
    if (!classes.has(s)) classes.set(s, zero())
    return classes.get(s)!
  }
  let total = 0
  for (const { diff, row } of samples) {
    const [a, b] = sides(row, pair)
    for (const e of a) get(e.label).gold++
    for (const e of b) get(e.label).pred++
    for (const d of diff) {
      counts[d.kind]++
      total++
      if (d.kind === 'EXACT' || d.kind === 'LINK_ERROR') get(d.a!.label).tp[0]++
      if (d.kind === 'EXACT' && d.a!.kb_id) get(d.a!.label).tp[2]++
      for (const [l, r] of cells(d)) {
        if (!matrix.has(l)) matrix.set(l, new Map())
        increment(matrix.get(l)!, r)
      }
    }
    for (const e of relaxed(a, b)) get(e.label).tp[1]++
  }
  const sum = zero()
  const macro = [0, 0, 0]
  classes.forEach((c) => {
    sum.gold += c.gold
    sum.pred += c.pred
    for (let i = 0; i < 3; i++) {
      sum.tp[i] += c.tp[i]
      macro[i] += f1(c, i)
    }
  })
  const scores: Score[] = sum.tp.map((tp, i) => ({
    tp,
    gold: sum.gold,
    pred: sum.pred,
    precision: divide(tp, sum.pred),
    recall: divide(tp, sum.gold),
    micro: f1(sum, i),
    macro: divide(macro[i], classes.size),
  }))
  return { scores, counts, total, matrix, labels: [...classes.keys()], ...agreement(matrix) }
}
