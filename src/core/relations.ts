import type { Entity, Case, Sample, Pair, Version } from './types'
import { object } from './stream'

const head = [
  'head_entity_id',
  'head',
  'source',
  'subject',
  'h',
  'head_id',
  'from',
  'subject_id',
  'head_mention_id',
]
const tail = [
  'tail_entity_id',
  'tail',
  'target',
  'object',
  't',
  'tail_id',
  'to',
  'object_id',
  'tail_mention_id',
]
const predicate = ['predicate', 'relation', 'type', 'r', 'label', 'p', 'relation_type']
const nested = ['kb_id', 'entity_id', 'id', 'mention_id', 'name', 'text', 'value', '@value']
function pick(r: Record<string, unknown>, keys: string[]) {
  return keys.find((k) => r[k] != null && r[k] !== '')
}
function scalar(v: unknown): string {
  if (object(v)) return scalar(v[pick(v, nested) ?? ''])
  return typeof v === 'string' || typeof v === 'number' ? String(v) : ''
}
function parts(raw: unknown) {
  if (Array.isArray(raw) && raw.length === 3) return { keys: ['0', '1', '2'], values: raw.map(scalar) }
  if (!object(raw)) return
  const keys = [pick(raw, head), pick(raw, predicate), pick(raw, tail)]
  if (keys.some((k) => k === undefined)) return
  return { keys: keys as string[], values: keys.map((k) => scalar(raw[k!])) }
}
function patchValue(v: unknown, id: string): unknown {
  if (!object(v)) return id
  const key = pick(v, nested)
  return key ? { ...v, [key]: id } : v
}
// Preserve the source relation schema. A reference pinned to a mention is unambiguous
// even when multiple mentions link to the same KB node.
export function repairRelations(version: Version, prev: Entity, next?: Entity) {
  const rest = version.entities.filter((e) => e !== prev)
  const result: unknown[] = []
  for (const raw of version.relations) {
    const parsed = parts(raw)
    if (!parsed) {
      result.push(raw)
      continue
    }
    const copy = structuredClone(raw) as Record<string, unknown>
    let remove = false
    for (const idx of [0, 2]) {
      const key = parsed.keys[idx],
        v = parsed.values[idx]
      const pin = scalar(copy[idx ? 'tail_mention_id' : 'head_mention_id'])
      if (pin && prev.mention_id && pin !== prev.mention_id) continue
      const pinned = !!pin && pin === prev.mention_id
      const isMention = !!v && v === prev.mention_id
      const isId = !!v && v === prev.kb_id
      const bySurface = v === prev.mention
      if (!pinned && !isMention && !isId && !bySurface) continue
      if (!pinned && !isMention && rest.some((e) => (isId ? e.kb_id === v : e.mention === v))) continue
      if (!next) {
        remove = true
        break
      }
      if (isMention) continue
      const replacement = isId || (pinned && !bySurface) ? next.kb_id || next.mention : next.mention
      copy[key] = patchValue(copy[key], replacement)
    }
    if (!remove) result.push(copy)
  }
  return result
}

export type Side = 'A' | 'B' | 'both' | 'single'
export interface Vertex {
  id: string
  name: string
  kb: string
  label: string
  error: boolean
}
export interface Evidence {
  rowId: string
  start: number
  end: number
  text: string
  located: boolean
}
export interface Link {
  moved?: boolean
  id: string
  head: string
  tail: string
  label: string
  side: Side
  error: boolean
  support: Evidence[]
}
export interface Graph {
  nodes: Vertex[]
  links: Link[]
  samples: number
  unparsed: number
}
function findEvidence(raw: unknown, row: Sample, a?: Entity, b?: Entity): Evidence[] {
  const chars = Array.from(row.text)
  const out: Evidence[] = []
  function add(start: number, end: number) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > chars.length || end <= start)
      return
    if (out.some((x) => x.start === start && x.end === end)) return
    out.push({ rowId: row.id, start, end, text: chars.slice(start, end).join(''), located: true })
  }
  if (object(raw)) {
    const hints = raw.evidence ?? raw.support ?? raw.sentence ?? raw.source_sentences
    for (const ev of Array.isArray(hints) ? hints : [hints]) {
      const quote = object(ev) ? scalar(ev.text ?? ev.sentence) : scalar(ev)
      if (
        object(ev) &&
        ev.start != null &&
        ev.end != null &&
        (!quote || chars.slice(Number(ev.start), Number(ev.end)).join('') === quote)
      ) {
        add(Number(ev.start), Number(ev.end))
        continue
      }
      const at = quote ? row.text.indexOf(quote) : -1
      if (at >= 0) {
        const s = Array.from(row.text.slice(0, at)).length
        add(s, s + Array.from(quote).length)
      }
    }
    if (!out.length) add(Number(raw.evidence_start), Number(raw.evidence_end))
  }
  if (!out.length) {
    const stop = (i: number) =>
      /[。！？!?\n]/.test(chars[i]) || (chars[i] === '.' && (!chars[i + 1] || /\s/.test(chars[i + 1])))
    for (const e of [a, b]) {
      if (!e) continue
      let l = e.start,
        r = e.end
      while (l > 0 && !stop(l - 1)) l--
      while (r < chars.length && !stop(r - 1)) r++
      while (l < r && /\s/.test(chars[l])) l++
      add(l, r)
    }
  }
  if (!out.length) out.push({ rowId: row.id, start: 0, end: chars.length, text: row.text, located: false })
  return out
}
type Parsed = {
  a: Vertex
  b: Vertex
  label: string
  side: Side
  signature: string
  source: unknown
  left?: Entity
  right?: Entity
}
function extract(c: Case, pair: Pair) {
  const found = new Map<string, Parsed>()
  const wrong = new Set(c.diff.filter((d) => d.kind === 'LINK_ERROR').flatMap((d) => [d.a, d.b]))
  let unparsed = 0
  for (const [i, v] of pair.entries()) {
    const version = c.row.versions[v]
    if (!version) continue
    const byMention = new Map<string, Entity>(),
      byId = new Map<string, Entity>()
    for (const e of version.entities) {
      if (e.mention_id) byMention.set(e.mention_id, e)
      if (e.kb_id && !byId.has(e.kb_id)) byId.set(e.kb_id, e)
      if (!byId.has(e.mention)) byId.set(e.mention, e)
      if (e.kb_name && !byId.has(e.kb_name)) byId.set(e.kb_name, e)
    }
    for (const raw of version.relations) {
      const p = parts(raw)
      if (!p || p.values.some((v) => !v)) {
        unparsed++
        continue
      }
      function endpoint(value: string, pin: string) {
        const m = object(raw) ? byMention.get(scalar(raw[pin])) : undefined
        const e = m ?? byId.get(value) ?? byMention.get(value)
        const at = !e ? c.row.text.indexOf(value) : -1
        const start = at >= 0 ? Array.from(c.row.text.slice(0, at)).length : -1
        const entity =
          e ??
          (start >= 0
            ? { start, end: start + Array.from(value).length, mention: value, label: '实体' }
            : undefined)
        const kb = e?.kb_id || value
        const id = JSON.stringify([c.row.scope || '', kb])
        const node: Vertex = {
          id,
          kb,
          name: e?.kb_name || e?.mention || value,
          label: e?.label || '',
          error: !!e && wrong.has(e),
        }
        return { entity, node }
      }
      const left = endpoint(p.values[0], 'head_mention_id'),
        right = endpoint(p.values[2], 'tail_mention_id')
      const a = left.node,
        b = right.node,
        label = p.values[1]
      const signature = JSON.stringify([a.id, label, b.id])
      // Compare within a sample. Opposite sides in unrelated samples must never count as agreement.
      const existing = found.get(signature)
      if (existing && i === 1 && existing.side === 'A') {
        existing.side = 'both'
        existing.a.error ||= a.error
        existing.b.error ||= b.error
      }
      const key = signature + ':' + found.size
      const parsed: Parsed = {
        a,
        b,
        label,
        signature,
        side: pair[1] < 0 ? 'single' : i ? 'B' : 'A',
        source: raw,
        left: left.entity,
        right: right.entity,
      }
      found.set(existing ? key : signature, parsed)
    }
  }
  for (const p of found.values()) {
    if (found.get(p.signature)?.side === 'both') p.side = 'both'
  }
  return { found: [...found.values()], unparsed }
}
export function graph(cases: Case[], pair: Pair, id: string, cross: boolean): Graph {
  const root = cases.find((c) => c.row.id === id)
  const nodes = new Map<string, Vertex>(),
    links = new Map<string, Link>()
  let samples = 0,
    unparsed = 0
  function include(c: Case, neighbors?: Set<string>) {
    if (!pair.some((i) => c.row.versions[i]?.relations.length)) return
    const result = extract(c, pair)
    if (!neighbors) unparsed = result.unparsed
    let included = false
    for (const p of result.found) {
      const { a, b, side, label, signature } = p
      if (neighbors && !neighbors.has(a.id) && !neighbors.has(b.id)) continue
      included = true
      for (const v of [a, b]) {
        const prev = nodes.get(v.id)
        if (!prev) nodes.set(v.id, v)
        else prev.error ||= v.error
      }
      const key = signature + side
      const link = links.get(key) ?? {
        id: key,
        head: a.id,
        tail: b.id,
        label,
        side,
        error: false,
        support: [],
      }
      link.error ||= a.error || b.error
      for (const ev of findEvidence(p.source, c.row, p.left, p.right)) {
        if (!link.support.some((s) => s.rowId === ev.rowId && s.start === ev.start && s.end === ev.end))
          link.support.push(ev)
      }
      links.set(key, link)
    }
    if (included) samples++
  }
  if (root) {
    include(root)
    if (cross) {
      const neighbors = new Set(nodes.keys())
      for (const i of pair)
        for (const e of root.row.versions[i]?.entities ?? [])
          neighbors.add(JSON.stringify([root.row.scope || '', e.kb_id || e.mention]))
      for (const c of cases) if (c !== root) include(c, neighbors)
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()], samples, unparsed }
}
