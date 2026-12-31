import {
  edgeId,
  indexGroup,
  mentionId,
  nodeId,
  own,
  record,
  str,
  topology,
  uniq,
  type Group,
  type Raw,
  type Cluster,
} from './groups'

import { causes, type Cause } from './causes'
export const reasons = {
  ...causes,
  TYPE_CONFLICT: '类型冲突',
  TEMPORAL_CONFLICT: '时间冲突',
  SPATIAL_CONFLICT: '空间冲突',
  ATTRIBUTE_CONFLICT: '属性冲突',
  RELATION_CONFLICT: '关系冲突',
}
export type GroupEdit =
  | {
      kind: 'split'
      source: string
      members: string[]
      name: string
      reason: keyof typeof reasons | ''
      confirm: Record<string, string>
    }
  | { kind: 'merge'; ids: string[]; reason?: Cause }
export type DecisionEdit =
  | { kind: 'adopt'; unit: string; side: 'A' | 'B' }
  | { kind: 'custom' }
  | { kind: 'retarget'; edge: string; side: 'head' | 'tail'; mention: string }
export type Revision = GroupEdit | DecisionEdit
export type Command = Revision | 'undo' | 'redo'
export interface History {
  past: Revision[]
  future: Revision[]
}
export const emptyHistory = (): History => ({ past: [], future: [] })
export function advance(h: History, c: Command): History {
  if (c === 'undo') {
    if (!h.past.length) return h
    return { past: h.past.slice(0, -1), future: [h.past.at(-1)!, ...h.future] }
  }
  if (c === 'redo') {
    if (!h.future.length) return h
    return { past: [...h.past, h.future[0]], future: h.future.slice(1) }
  }
  return { past: [...h.past, c], future: [] }
}
export const ends = ['head', 'tail'] as const
export function pending(g: Group, cluster: Cluster) {
  return g.edges.flatMap((e) =>
    ends.flatMap((side) =>
      e[side] === cluster.id && !cluster.members.includes(e[side === 'head' ? 'headPin' : 'tailPin'])
        ? [{ edge: e, side, key: JSON.stringify([e.id, side]) }]
        : [],
    ),
  )
}
function setField(obj: Raw, key: string, value: unknown) {
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true })
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, x]) => JSON.stringify(k) + ':' + canonical(x))
        .join(',') +
      '}'
    )
  return JSON.stringify(v)
}
function dropDuplicates(t: ReturnType<typeof topology>) {
  const seen = new Set<string>()
  const rows = t.edges.filter((row, i) => {
    const { id, relation_id, ...rest } = row
    const key = edgeId(row, i)
    const sig = canonical([rest, own(t.links, key) ?? null])
    if (!seen.has(sig)) {
      // A later id-less edge must keep its pre-deduplication identity for comparisons.
      if (!str(relation_id ?? id)) row[t.ref ? 'relation_id' : 'id'] = key
      seen.add(sig)
      return true
    }
    if (!t.ref) delete t.links[key]
    return false
  })
  t.body[t.ref ? 'relations' : 'triples'] = rows
}
function apply(raw: Raw, edit: GroupEdit) {
  const g = indexGroup(raw),
    t = topology(raw)
  const byId = new Map(g.clusters.map((c) => [c.id, c]))
  const pick = (id: string) => {
    const c = byId.get(id)
    if (!c) throw Error('实体簇不存在，请重新选择')
    return c
  }
  const ids = edit.kind === 'merge' ? uniq(edit.ids) : [edit.source]
  if (edit.kind === 'merge' && ids.length < 2) throw Error('请勾选至少两个不同的实体簇')
  const selected = ids.map(pick),
    target = selected[0]
  const members = selected.flatMap((c) => c.members)
  const forms = (ms: string[]) => uniq(g.mentions.filter((m) => ms.includes(m.id)).map((m) => m.surface))
  const keep = t.nodes.find((n) => nodeId(n) === target.id)!
  const bind = (node: Raw, ms: string[], aliases: string[]) => {
    const id = nodeId(node)
    if (t.ref || 'mention_ids' in node) node.mention_ids = ms
    if (t.ref || 'surface_forms' in node) node.surface_forms = aliases
    if (!t.ref) {
      t.evidence.node_mentions = t.bindings
      setField(t.bindings, id, ms)
    }
    for (const m of t.mentions)
      if (ms.includes(mentionId(m))) {
        if ('proposed_entity_id' in m) m.proposed_entity_id = id
        if ('entity_id' in m || (t.ref && !('proposed_entity_id' in m))) m.entity_id = id
      }
  }
  const redirect = (edge: Raw, side: (typeof ends)[number], to: string) => {
    if (t.ref || side + '_entity_id' in edge) edge[side + '_entity_id'] = to
    if (!t.ref || side in edge) edge[side] = to
  }
  if (edit.kind === 'merge') {
    bind(keep, members, uniq(selected.flatMap((c) => [...c.aliases, c.name])))
    const remove = new Set(ids.slice(1))
    t.body[t.ref ? 'entities' : 'nodes'] = t.nodes.filter((n) => !remove.has(nodeId(n)))
    if (!t.ref) for (const id of remove) delete t.bindings[id]
    g.edges.forEach((e, i) => {
      for (const side of ends) if (remove.has(e[side])) redirect(t.edges[i], side, target.id)
    })
    dropDuplicates(t)
    return
  }
  const move = uniq(edit.members)
  if (!move.length || move.length >= members.length || move.some((m) => !members.includes(m)))
    throw Error('请勾选原簇的部分提及，至少保留一条')
  let i = 1
  while (byId.has('R' + String(i).padStart(3, '0'))) i++
  const next = 'R' + String(i).padStart(3, '0')
  const movedForms = forms(move)
  const name = edit.name.trim() || movedForms[0]
  const node: Raw = t.ref ? { entity_id: next, provisional_label: name } : { id: next, label: name }
  for (const k of ['entity_type', 'type', 'surface_forms', 'mention_ids']) if (k in keep) node[k] = keep[k]
  if ('name' in keep) node.name = name
  const remain = members.filter((m) => !move.includes(m))
  const left = forms(remain)
  bind(keep, remain, uniq([...left, ...target.aliases.filter((a) => !movedForms.includes(a))]))
  bind(node, move, movedForms)
  t.body[t.ref ? 'entities' : 'nodes'] = [...t.nodes, node]
  g.edges.forEach((e, i) => {
    for (const side of ends) {
      let pin = side === 'head' ? e.headPin : e.tailPin
      const row = t.edges[i]
      if (e[side] !== target.id) {
        if (move.includes(pin)) redirect(row, side, next)
        continue
      }
      if (!members.includes(pin)) {
        pin = edit.confirm[JSON.stringify([e.id, side])]
        if (!members.includes(pin)) throw Error('待人工确认：请为关系端点选择支撑提及')
        if (t.ref || side + '_mention_id' in row) row[side + '_mention_id'] = pin
        if (!t.ref) {
          if (!str(row.id ?? row.relation_id)) row.id = e.id
          const ev = record(own(t.links, e.id))
          ev[side + '_mention'] = pin
          if (side + '_mention_id' in ev) ev[side + '_mention_id'] = pin
          t.evidence.relations = t.links
          setField(t.links, e.id, ev)
        }
      }
      if (move.includes(pin)) redirect(row, side, next)
    }
  })
}
// Replay the local operation log on a single clone. Neither source graph is mutated.
export function resolveGroup(original: Raw, edits: Revision[]) {
  if (!edits.length) return original
  const raw = structuredClone(original)
  for (const edit of edits) {
    if (edit.kind !== 'merge' && edit.kind !== 'split') throw Error('该操作仅可用于双人裁决')
    apply(raw, edit)
  }
  return raw
}
