import { EMPTY, type Cell, type Diff, type Entity } from './types'

function overlap(a: Entity, b: Entity) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}
const aligned = (a: Entity, b: Entity) => a.start === b.start && a.end === b.end
const typed = (a: Entity, b: Entity) => a.label === b.label
const linked = (a: Entity, b: Entity) => (a.kb_id || '') === (b.kb_id || '')
const byOffset = (a: Entity, b: Entity) => a.start - b.start || b.end - a.end

// Augmenting paths ensure maximum cardinality even when a nested span has only one candidate.
function matching(left: Entity[], right: Entity[], accept: (a: Entity, b: Entity) => boolean) {
  const owners = new Map<number, number>()
  if (!left.length || !right.length) return owners
  const edges = left.map((): { j: number; quality: number }[] => [])
  function add(i: number, j: number) {
    const a = left[i],
      b = right[j]
    if (!accept(a, b)) return
    const iou = overlap(a, b) / (Math.max(a.end, b.end) - Math.min(a.start, b.start))
    edges[i].push({ j, quality: iou + (typed(a, b) ? 2 : 0) + (a.kb_id && linked(a, b) ? 1 : 0) })
  }
  if (left.length * right.length <= 256) {
    left.forEach((_, i) => right.forEach((_, j) => add(i, j)))
  } else {
    // For long documents only enumerate overlapping pairs. End events precede starts.
    const events: { at: number; side: number; idx: number; start: boolean }[] = []
    ;[left, right].forEach((list, side) =>
      list.forEach((s, idx) => {
        events.push({ at: s.start, side, idx, start: true }, { at: s.end, side, idx, start: false })
      }),
    )
    events.sort((a, b) => a.at - b.at || Number(a.start) - Number(b.start))
    const active = [new Set<number>(), new Set<number>()]
    for (const { start, side, idx } of events) {
      if (!start) {
        active[side].delete(idx)
        continue
      }
      for (const other of active[1 - side]) side ? add(other, idx) : add(idx, other)
      active[side].add(idx)
    }
  }
  edges.forEach((list) => list.sort((a, b) => b.quality - a.quality || a.j - b.j))
  // Iterative augmenting paths avoid stack growth for chains of adjacent annotations.
  for (let root = 0; root < edges.length; root++) {
    const queue = [root],
      parent = new Map<number, number>(),
      from = new Map<number, number>()
    search: for (let head = 0; head < queue.length; head++) {
      const i = queue[head]
      for (const { j } of edges[i]) {
        if (parent.has(j)) continue
        parent.set(j, i)
        const next = owners.get(j)
        if (next !== undefined) {
          queue.push(next)
          from.set(next, j)
          continue
        }
        let r = j
        while (true) {
          const l = parent.get(r)!
          owners.set(r, l)
          if (l === root) break
          r = from.get(l)!
        }
        break search
      }
    }
  }
  return owners
}

export function relaxed(a: Entity[], b: Entity[]) {
  return Array.from(matching(a, b, (l, r) => typed(l, r) && overlap(l, r) > 0).values(), (i) => a[i])
}

export function compare(a: Entity[], b: Entity[]): Diff[] {
  const out: Diff[] = []
  // Bucket by offsets before consuming equal spans so duplicates and distinct nested labels survive.
  const buckets = new Map<string, number[]>()
  const key = (s: Entity) => s.start + ':' + s.end
  b.forEach((x, j) => {
    const k = key(x)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k)!.push(j)
  })
  const todo = new Set(a.keys()),
    free = new Set(b.keys())
  for (const kind of ['EXACT', 'LINK_ERROR', 'TYPE_MISMATCH'] as const) {
    for (const i of todo) {
      const l = a[i]
      const j = buckets
        .get(key(l))
        ?.find(
          (j) =>
            free.has(j) &&
            (kind === 'TYPE_MISMATCH' || (typed(l, b[j]) && (kind === 'LINK_ERROR' || linked(l, b[j])))),
        )
      if (j === undefined) continue
      out.push({ kind, a: l, b: b[j] })
      todo.delete(i)
      free.delete(j)
    }
  }
  const left = Array.from(todo, (i) => a[i]),
    right = Array.from(free, (j) => b[j])
  const pairs = matching(left, right, (l, r) => overlap(l, r) > 0)
  const used = new Set(pairs.values())
  pairs.forEach((i, j) => out.push({ kind: 'BOUNDARY_SHIFT', a: left[i], b: right[j] }))
  left.forEach((x, i) => {
    if (!used.has(i)) out.push({ kind: 'FN_MISSED', a: x })
  })
  right.forEach((x, j) => {
    if (!pairs.has(j)) out.push({ kind: 'FP_SPURIOUS', b: x })
  })
  return out.sort((l, r) => byOffset((l.a || l.b)!, (r.a || r.b)!))
}

// One unit per exact interval on either side. Different boundaries vote twice against absence.
export function cells({ a, b }: Diff): Cell[] {
  if (a && b && !aligned(a, b))
    return [
      [a.label, EMPTY],
      [EMPTY, b.label],
    ]
  return [[a?.label ?? EMPTY, b?.label ?? EMPTY]]
}

export function segment(text: string, spans: Entity[]) {
  const chars = Array.from(text)
  const points = new Set([0, chars.length])
  const events = new Map<number, Entity[]>()
  for (const s of spans) {
    points.add(s.start)
    points.add(s.end)
    if (!events.has(s.start)) events.set(s.start, [])
    events.get(s.start)!.push(s)
  }
  const cuts = Array.from(points).sort((a, b) => a - b)
  const result: { start: number; end: number; text: string; active: Entity[] }[] = []
  let active: Entity[] = []
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1],
      end = cuts[i]
    active = active
      .filter((s) => s.end > start)
      .concat(events.get(start) ?? [])
      .sort(byOffset)
    result.push({ start, end, text: chars.slice(start, end).join(''), active })
  }
  return result
}
