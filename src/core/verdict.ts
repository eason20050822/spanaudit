import { type Choice, type Plan } from './adjudication'
import {
  indexGroup,
  nodeId,
  mentionId,
  record,
  own,
  edgeId,
  topology,
  type Raw,
  type Cluster,
} from './groups'
import { ends, resolveGroup, type Revision } from './groupEdit'

type Topology = ReturnType<typeof topology>
const put = (row: Raw, key: string, value: unknown) =>
  Object.defineProperty(row, key, { value, writable: true, configurable: true, enumerable: true })
function endpoint(t: Topology, i: number, side: 'head' | 'tail', to: string, pin: string) {
  const row = t.edges[i],
    id = edgeId(row, i)
  if (t.ref || side + '_entity_id' in row) row[side + '_entity_id'] = to
  if (!t.ref || side in row) row[side] = to
  function update(obj: Raw, key: string) {
    if (pin) obj[key] = pin
    else delete obj[key]
  }
  if (t.ref || side + '_mention_id' in row) update(row, side + '_mention_id')
  if (t.ref) return
  if (!('id' in row || 'relation_id' in row)) row.id = id
  const ev = record(own(t.links, id))
  update(ev, side + '_mention')
  if (side + '_mention_id' in ev) update(ev, side + '_mention_id')
  t.evidence.relations = t.links
  put(t.links, id, ev)
}
function projectB(sourceA: Raw, sourceB: Raw, plan: Plan, decisions: Map<string, Choice>) {
  const selected = plan.units.filter((u) => decisions.get(u.id) === 'B')
  if (!selected.length) return sourceA
  if (plan.whole) throw Error('新增或缺失的提及与关系需要整图采纳')
  const out = structuredClone(sourceA),
    t = topology(out)
  const replaceA = new Set(selected.flatMap((u) => u.a)),
    takeB = new Set(selected.flatMap((u) => u.b))
  const kept = t.nodes.filter((n) => !replaceA.has(nodeId(n)))
  const fresh = new Map<string, string>(),
    owner = new Map<string, string>()
  const existing = new Set(plan.a.clusters.map((c) => c.id))
  const supplied = new Map(topology(sourceB).nodes.map((node) => [nodeId(node), node]))
  const originalTypes = new Map(
    plan.a.mentions.map((m) => [m.id, plan.a.clusters.find((c) => c.id === m.entity)?.type]),
  )
  let serial = 0
  function add(node: Cluster) {
    const members = node.members.map((mid) => plan.bToA.get(mid)!)
    if (members.some((m) => !m || owner.has(m))) throw Error('提及无法唯一归属，请改用整图采纳')
    let id: string
    do {
      id = 'J' + String(++serial).padStart(3, '0')
    } while (existing.has(id))
    existing.add(id)
    fresh.set(node.id, id)
    for (const m of members) owner.set(m, id)
    // Keep B's extra node attributes, translating only schema-specific identifiers,
    // membership and labels. The A document / edge topology stays authoritative.
    const dest = structuredClone(supplied.get(node.id)!)
    for (const k of ['id', 'entity_id', 'label', 'name', 'provisional_label', 'mention_ids', 'surface_forms'])
      delete dest[k]
    if (t.ref)
      Object.assign(dest, {
        entity_id: id,
        provisional_label: node.name,
        mention_ids: members,
        surface_forms: node.aliases,
      })
    else {
      Object.assign(dest, { id, label: node.name })
      if ('surface_forms' in supplied.get(node.id)!) dest.surface_forms = node.aliases
      if (t.nodes.some((n) => 'mention_ids' in n)) dest.mention_ids = members
    }
    const types = new Set(members.map((m) => originalTypes.get(m)).filter(Boolean))
    const type = node.type || (types.size === 1 ? [...types][0] : undefined)
    if (type && !('type' in dest) && !('entity_type' in dest)) dest.entity_type = type
    if (!t.ref) put(t.bindings, id, members)
    kept.push(dest)
  }
  if (!t.ref) {
    for (const id of replaceA) delete t.bindings[id]
    t.evidence.node_mentions = t.bindings
  }
  for (const node of plan.b.clusters) if (takeB.has(node.id)) add(node)
  for (const row of t.mentions) {
    const to = owner.get(mentionId(row))
    if (!to) continue
    if ('proposed_entity_id' in row) row.proposed_entity_id = to
    if ('entity_id' in row || (t.ref && !('proposed_entity_id' in row))) row.entity_id = to
  }
  t.body[t.ref ? 'entities' : 'nodes'] = kept
  const aligned = new Map(plan.metric.relations.aligned.map((m) => [m.a, m.b]))
  const right = new Map(plan.b.edges.map((e) => [e.id, e]))
  plan.a.edges.forEach((x, i) => {
    const y = right.get(aligned.get(x.id)!)!
    for (const side of ends) {
      if (!replaceA.has(x[side])) continue
      const to = fresh.get(y[side])
      if (!to) throw Error('关系端点跨裁决单元，请选择整图或手动指定端点')
      const pin = side === 'head' ? y.headPin : y.tailPin
      const oldPin = side === 'head' ? x.headPin : x.tailPin
      endpoint(t, i, side, to, plan.bToA.get(pin) ?? (owner.get(oldPin) === to ? oldPin : ''))
    }
  })
  indexGroup(out)
  return out
}

function retarget(raw: Raw, edit: Extract<Revision, { kind: 'retarget' }>) {
  const g = indexGroup(raw),
    index = g.edges.findIndex((e) => e.id === edit.edge)
  const m = g.mentions.find((m) => m.id === edit.mention)
  if (!m || index < 0) throw Error('关系或支撑提及不存在')
  const result = structuredClone(raw)
  endpoint(topology(result), index, edit.side, m.entity, m.id)
  return result
}

export function decide(rawA: Raw, rawB: Raw, plan: Plan, edits: Revision[]) {
  const choices = new Map<string, Choice>()
  let manual = false
  let confirmedCustom = false
  let whole: 'A' | 'B' | undefined
  let result = rawA
  for (const edit of edits) {
    if (edit.kind === 'adopt') {
      if (edit.unit === 'all') {
        whole = edit.side
        manual = false
        confirmedCustom = false
        for (const unit of plan.units) choices.set(unit.id, edit.side)
      } else {
        if (manual) throw Error('已进入自定义裁决。先撤销自定义修改，或重新采纳整图。')
        if (!plan.units.some((u) => u.id === edit.unit)) throw Error('裁决单元不存在')
        choices.set(edit.unit, edit.side)
        whole = plan.units.every((u) => choices.get(u.id) === edit.side) ? edit.side : undefined
      }
      result = whole === 'B' ? rawB : whole === 'A' ? rawA : projectB(rawA, rawB, plan, choices)
    } else if (edit.kind === 'custom') {
      // Never let the initial A preview count as a custom verdict.
      if (!manual) throw Error('请先修改实体簇或关系端点，或直接采纳 A / B 方案')
      if (confirmedCustom) throw Error('自定义方案已确认')
      confirmedCustom = true
    } else {
      result = edit.kind === 'retarget' ? retarget(result, edit) : resolveGroup(result, [edit])
      manual = true
      confirmedCustom = false
    }
  }
  const open = confirmedCustom ? 0 : manual ? 1 : plan.units.filter((u) => !choices.has(u.id)).length
  const strategy = manual
    ? 'CUSTOM'
    : (whole ?? (choices.size ? 'MIXED' : plan.units.length ? 'DRAFT' : 'CONSENSUS'))
  return { result, state: { open, choices, manual, confirmedCustom, strategy } }
}
export type VerdictState = ReturnType<typeof decide>['state']
