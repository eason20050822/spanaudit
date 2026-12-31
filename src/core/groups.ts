import { object } from './stream'
export type Raw = Record<string, unknown>
export interface GroupSource {
  original: Raw
  reference?: Raw
  dual?: import('./agreement').DualInput
  prior?: import('./receipt').Receipt
}
export interface Doc {
  id: string
  text: string
  title: string
}
export interface Mention {
  id: string
  doc: string
  start: number
  end: number
  surface: string
  type: string
  entity: string
}
export interface Cluster {
  id: string
  name: string
  aliases: string[]
  members: string[]
  type: string
  degree: number
}
export interface Support {
  doc: string
  start: number
  end: number
  text: string
  sentence: string
}
export interface Edge {
  id: string
  head: string
  tail: string
  predicate: string
  headPin: string
  tailPin: string
  support: Support[]
}
export interface Group {
  id: string
  docs: Doc[]
  mentions: Mention[]
  clusters: Cluster[]
  edges: Edge[]
}
export const record = (v: unknown): Raw => (object(v) ? v : {})
export const recordsOf = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(object) : [])
export const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : [])
export const uniq = <T>(xs: T[]) => [...new Set(xs)]
export const nodeId = (v: Raw) => str(v.entity_id ?? v.id)
export const mentionId = (v: Raw) => str(v.mention_id ?? v.id)
export const edgeId = (v: Raw, i: number) => str(v.relation_id ?? v.id) || '@' + i
export const own = (v: Raw, key: string) => (Object.hasOwn(v, key) ? v[key] : undefined)
export const groupId = (raw: Raw) => str(raw.group_id ?? raw.sample_id)
export function topology(raw: Raw) {
  const ref = object(raw.proposed_reference)
  const body = record(ref ? raw.proposed_reference : raw.graph)
  const evidence = record(raw.evidence)
  const nodes = ref ? body.entities : body.nodes
  const mentions = ref ? body.mentions : raw.mentions
  const edges = (ref ? body.relations : body.triples) ?? []
  if (
    ![nodes, mentions, edges, raw.documents].every((a) => Array.isArray(a) && a.every(object)) ||
    (!ref && !object(raw.evidence))
  )
    throw Error('请检查 Group JSON 的文档、实体、提及与关系结构')
  return {
    ref,
    body,
    nodes: recordsOf(nodes),
    mentions: recordsOf(mentions),
    edges: recordsOf(edges),
    evidence,
    bindings: record(evidence.node_mentions),
    links: record(evidence.relations),
  }
}
function unique<T extends { id: string }>(rows: T[], kind: string) {
  const map = new Map<string, T>()
  for (const row of rows) {
    if (!row.id || map.has(row.id)) throw Error(kind + ' ID 为空或重复')
    map.set(row.id, row)
  }
  return map
}
// Keep the original object intact. Only the derived index crosses the worker boundary.
export function indexGroup(raw: Raw): Group {
  const id = groupId(raw)
  if (!id) throw Error('缺少 group_id 或 sample_id')
  const t = topology(raw)
  const docs = recordsOf(raw.documents).map((d) => ({
    id: str(d.doc_id ?? d.id),
    title: str(d.title),
    text: str(d.text),
  }))
  if (!docs.length) throw Error('样本组缺少文档')
  const docMap = unique(docs, '文档')
  const chars = new Map(docs.map((d) => [d.id, Array.from(d.text)]))
  const sentences = new Map(recordsOf(raw.documents).map((d, i) => [docs[i].id, recordsOf(d.sentences)]))
  const owners = new Map<string, string>()
  for (const n of t.nodes) {
    const key = nodeId(n)
    for (const m of strings(t.ref ? n.mention_ids : (own(t.bindings, key) ?? n.mention_ids))) {
      if (owners.has(m) && owners.get(m) !== key) throw Error('同一提及归属多个实体簇')
      owners.set(m, key)
    }
  }
  const mentions = t.mentions.map((m) => {
    const id = mentionId(m),
      doc = str(m.doc_id ?? m.document),
      start = Number(m.start),
      end = Number(m.end)
    const text = chars.get(doc)
    if (
      !text ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start >= end ||
      end > text.length
    )
      throw Error('提及的文档或码点偏移无效')
    const surface = text.slice(start, end).join('')
    if (str(m.surface ?? m.text) && str(m.surface ?? m.text) !== surface) throw Error('提及与文档偏移不一致')
    const entity = str(m.entity_id ?? m.proposed_entity_id) || owners.get(id)
    if (!entity || (owners.has(id) && owners.get(id) !== entity)) throw Error('提及归属缺失或与实体簇冲突')
    return { id, doc, start, end, surface, entity, type: str(m.entity_type ?? m.type) }
  })
  const byMention = unique(mentions, '提及')
  for (const key of owners.keys()) if (!byMention.has(key)) throw Error('实体簇引用了不存在的提及')
  const grouped = new Map<string, Mention[]>()
  for (const m of mentions) {
    if (!grouped.has(m.entity)) grouped.set(m.entity, [])
    grouped.get(m.entity)!.push(m)
  }
  const clusters = t.nodes.map((n) => {
    const id = nodeId(n),
      ms = grouped.get(id) ?? []
    const aliases = uniq([...strings(n.surface_forms), ...ms.map((m) => m.surface)])
    return {
      id,
      name: str(n.provisional_label ?? n.name ?? n.label) || aliases[0] || id,
      aliases,
      type: str(n.entity_type ?? n.type) || ms[0]?.type || '',
      members: ms.map((m) => m.id),
      degree: 0,
    }
  })
  const nodes = unique(clusters, '实体簇')
  for (const key of grouped.keys()) if (!nodes.has(key)) throw Error('提及引用了不存在的实体簇')
  const edges = t.edges.map((r, i) => {
    const id = edgeId(r, i),
      ev = record(own(t.links, id))
    const head = str(r.head_entity_id ?? r.head),
      tail = str(r.tail_entity_id ?? r.tail)
    const headPin = str(r.head_mention_id ?? ev.head_mention ?? ev.head_mention_id),
      tailPin = str(r.tail_mention_id ?? ev.tail_mention ?? ev.tail_mention_id)
    const predicate = str(r.predicate ?? r.relation)
    if (!predicate || !nodes.has(head) || !nodes.has(tail)) throw Error('关系谓词或端点无效')
    nodes.get(head)!.degree++
    if (head !== tail) nodes.get(tail)!.degree++
    const fallback =
      str(r.doc_id) ||
      byMention.get(headPin)?.doc ||
      byMention.get(tailPin)?.doc ||
      (docs.length === 1 ? docs[0].id : '')
    const refs: Raw[] = [...recordsOf(r.evidence), ...recordsOf(ev.sentences)]
    if (!refs.length) refs.push(...strings(r.sentence_ids).map((sentence) => ({ sentence })))
    const support = refs.map((s) => {
      const doc = str(s.doc_id ?? s.document) || fallback
      const sentence = str(s.sentence_id ?? s.sentence)
      const src = sentences.get(doc)?.find((x) => sentence && str(x.sentence_id ?? x.id) === sentence)
      const start = Number(s.start ?? src?.start ?? -1),
        end = Number(s.end ?? src?.end ?? -1)
      const text =
        str(s.text ?? src?.text) || (start >= 0 ? chars.get(doc)?.slice(start, end).join('') : '') || ''
      return { doc, sentence, start, end, text }
    })
    if (!support.length && docMap.has(fallback)) {
      const m = byMention.get(headPin) ?? byMention.get(tailPin)
      const s = sentences
        .get(fallback)
        ?.find((s) => m && Number(s.start) <= m.start && Number(s.end) >= m.end)
      if (s)
        support.push({
          doc: fallback,
          sentence: str(s.id ?? s.sentence_id),
          start: Number(s.start),
          end: Number(s.end),
          text: chars.get(fallback)!.slice(Number(s.start), Number(s.end)).join(''),
        })
    }
    return { id, head, tail, headPin, tailPin, predicate, support }
  })
  unique(edges, '关系')
  return { id, docs, mentions, clusters, edges }
}
