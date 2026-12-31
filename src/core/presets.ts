import { object } from './stream'
import type { Mapping } from './import'
import type { Sample, Entity } from './types'

type Raw = Record<string, unknown>
export const presets = {
  group: '多文档图谱合并/拆分（Group JSON）',
  standard: '标准实体消歧 JSONL',
  zeshel: '旧版候选格式',
  kg: '知识图谱三元组 JSONL',
}
export type Preset = keyof typeof presets
const asRecord = (v: unknown): Raw => (object(v) ? v : {})
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(object) : [])
const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const read = (r: Raw, k: string) => k.split('.').reduce<unknown>((v, p) => asRecord(v)[p], r)
const first = (keys: string[], options: string[]) => options.find((k) => keys.includes(k)) || ''
const candidateKeys = ['candidates', 'tfidf_candidates', 'candidate_ids', 'candidate_entities', 'top_k']
const goldKeys = [
  'gold_entity_id',
  'label_document_id',
  'label_id',
  'gold_id',
  'gold_kb_id',
  'gold',
  'entity_id',
  'kb_id',
]
const predKeys = [
  'predicted_entity_id',
  'pred_entity_id',
  'prediction_id',
  'predicted_id',
  'pred_id',
  'pred',
  'prediction',
]
export function infer(keys: string[]): Preset {
  if (
    keys.includes('documents') &&
    (keys.includes('proposed_reference') || (keys.includes('graph') && keys.includes('evidence')))
  )
    return 'group'
  if (keys.includes('documents') || keys.includes('proposed_reference')) return 'kg'
  if (
    (first(keys, candidateKeys) || first(keys, goldKeys.slice(0, 5))) &&
    first(keys, ['mention', 'mention_text', 'mention_id', 'context_left', 'left_context'])
  )
    return 'zeshel'
  return first(keys, ['relations', 'triples', 'spo_list', 'edges', 'gold.relations', 'pred.triples'])
    ? 'kg'
    : 'standard'
}

export function template(preset: Preset, base: Mapping, keys: string[]): Mapping {
  if (preset === 'group') return { ...base, preset, id: first(keys, ['group_id', 'sample_id']) }
  if (preset === 'zeshel') {
    const pred = first(keys, predKeys)
    return {
      ...base,
      preset,
      id: first(keys, ['sample_id', 'mention_id', 'id', 'uid']),
      text: first(keys, ['context.full', 'full_text', 'sentence', 'context_text', 'text', 'context']),
      gold: first(keys, goldKeys),
      pred,
      entities: first(keys, candidateKeys),
      start: first(keys, ['mention.start', 'start', 'mention_start', 'start_index']),
      end: first(keys, ['mention.end', 'end', 'mention_end', 'end_index']),
      mention: first(keys, ['mention.text', 'mention', 'mention_text', 'surface', 'text']),
      label: first(keys, ['mention.type', 'entity_type', 'type', 'category', 'world', 'corpus']),
      kb_id: 'entity_id',
      kb_name: 'title',
      confidence: 'confidence',
      relations: '',
    }
  }
  if (preset === 'kg') {
    if (keys.includes('documents'))
      return {
        ...base,
        preset,
        id: 'doc_id',
        text: 'text',
        entities: 'mentions',
        relations: 'relations',
        gold: '',
        pred: '',
        mention: 'surface',
        label: 'entity_type',
        kb_id: 'entity_id',
        kb_name: 'kb_name',
        start: 'start',
        end: 'end',
      }
    return {
      ...base,
      preset,
      entities: first(keys, ['mentions', 'spans']) || base.entities,
      relations: first(keys, ['relations', 'triples', 'edges', 'spo_list']) || base.relations,
    }
  }
  return { ...base, preset }
}

function candidateId(v: unknown, field: string): string {
  const c = asRecord(v)
  return str(v) || str(c[field] ?? c.entity_id ?? c.kb_id ?? c.document_id ?? c.id ?? c.qid ?? c.candidate_id)
}
export function zeshel(row: Raw, m: Mapping, n: number, two: boolean): Sample {
  const context = asRecord(row.context)
  const left = str(context.left ?? row.context_left ?? row.left_context)
  const right = str(context.right ?? row.context_right ?? row.right_context)
  const mention = str(read(row, m.mention))
  const full = str(read(row, m.text))
  if (!mention) throw Error('旧版候选记录缺少提及文本')
  const fromParts = [left, mention, right].filter(Boolean).join(' ')
  const text = full && !(full === mention && (left || right)) ? full : fromParts
  const chars = Array.from(text)
  let start = -1
  const a = Number(read(row, m.start)),
    b = Number(read(row, m.end))
  // ZESHEL's indices address whitespace tokens, with inclusive ends. Preserve original whitespace.
  if (text === fromParts) start = Array.from(left).length + Number(!!left)
  else if (left && text.startsWith(left) && text.slice(left.length).trimStart().startsWith(mention)) {
    start = Array.from(text.slice(0, text.indexOf(mention, left.length))).length
  } else if (Number.isInteger(a) && a >= 0) {
    const candidate = m.utf16 ? Array.from(text.slice(0, a)).length : a
    if (chars.slice(candidate, candidate + Array.from(mention).length).join('') === mention) start = candidate
    if (start < 0) {
      const words = Array.from(text.matchAll(/\S+/gu))
      if (
        words[a] &&
        words[b] &&
        text.slice(words[a].index!, words[b].index! + words[b][0].length) === mention
      )
        start = Array.from(text.slice(0, words[a].index)).length
    }
  }
  if (start < 0) {
    const at = text.indexOf(mention)
    if (at < 0 || text.indexOf(mention, at + 1) >= 0) throw Error('无法唯一定位提及，请检查上下文或偏移')
    start = Array.from(text.slice(0, at)).length
  }
  const id = str(read(row, m.id)) || (!two && !m.id ? String(n) : '')
  if (!id) throw Error('缺少样本 ID')
  const gold = read(row, m.gold)
  const rawCandidates = read(row, m.entities)
  const ranked = Array.isArray(rawCandidates)
    ? [...rawCandidates].sort(
        (a, b) =>
          Number(asRecord(a).retrieval_rank ?? asRecord(a).rank ?? Infinity) -
          Number(asRecord(b).retrieval_rank ?? asRecord(b).rank ?? Infinity),
      )
    : []
  const candidates = ranked.map((c) => candidateId(c, m.kb_id)).filter(Boolean)
  const prediction = m.pred ? read(row, m.pred) : ranked[0]
  const label = str(read(row, m.label)) || '实体'
  function version(raw: unknown, isGold: boolean) {
    const kb_id = candidateId(raw, m.kb_id)
    if (!kb_id && !isGold) return { entities: [], relations: [] }
    const e: Entity = { start, end: start + Array.from(mention).length, mention, label }
    if (kb_id) e.kb_id = kb_id
    const details = object(raw) ? raw : asRecord(ranked.find((r) => candidateId(r, m.kb_id) === kb_id))
    const name = str(
      details[m.kb_name] ?? details.kb_name ?? details.name ?? (isGold ? row.label_title : row.pred_title),
    )
    if (name) e.kb_name = name
    const score = details[m.confidence] ?? details.score
    if (!isGold && score != null && Number(score) >= 0 && Number(score) <= 1) e.confidence = Number(score)
    return { entities: [e], relations: [] }
  }
  const versions = [version(gold, true)]
  if (!two && (m.entities || m.pred)) versions.push(version(prediction, false))
  return { id, text, versions, candidates }
}

// Flatten grouped multilingual records without mixing group-local entity IDs.
export function documents(row: Raw): Raw[] {
  const graph = asRecord(row.graph),
    source = object(row.proposed_reference) ? row.proposed_reference : row
  const group = str(row.group_id ?? row.sample_id)
  const evidence = asRecord(row.evidence)
  const assignment = new Map<string, string>()
  for (const [node, ids] of Object.entries(asRecord(evidence.node_mentions))) {
    if (Array.isArray(ids)) for (const id of ids) assignment.set(str(id), node)
  }
  const names = new Map(
    list(source.entities ?? graph.nodes).map((e) => [
      str(e.entity_id ?? e.id),
      str(e.provisional_label ?? e.name ?? e.label),
    ]),
  )
  return list(row.documents).map((doc) => {
    const docId = str(doc.doc_id ?? doc.id)
    const mentions = list(source.mentions)
      .filter((m) => str(m.doc_id ?? m.document) === docId)
      .map((m) => {
        const mention_id = str(m.mention_id ?? m.id)
        const entity_id = str(m.entity_id ?? m.proposed_entity_id ?? assignment.get(mention_id))
        return {
          mention_id,
          entity_id,
          entity_type: m.entity_type ?? m.type ?? '实体',
          surface: m.surface ?? m.text,
          start: m.start,
          end: m.end,
          kb_name: names.get(entity_id),
        }
      })
    const ids = new Set(mentions.map((m) => m.mention_id))
    const sentences = list(doc.sentences)
    const relations = list(source.relations ?? graph.triples).flatMap((r) => {
      if (r.doc_id != null && str(r.doc_id) !== docId) return []
      const ev = asRecord(asRecord(evidence.relations)[str(r.id)])
      const h = str(r.head_mention_id ?? ev.head_mention)
      const t = str(r.tail_mention_id ?? ev.tail_mention)
      if (r.doc_id == null && h && !ids.has(h)) return []
      const refs = list(ev.sentences)
        .filter((s) => s.document === docId)
        .map((s) => s.sentence)
      const ranges = sentences.filter(
        (s) =>
          refs.includes(s.id) || (Array.isArray(r.sentence_ids) && r.sentence_ids.includes(s.sentence_id)),
      )
      return [
        {
          ...r,
          head_mention_id: h,
          tail_mention_id: t,
          evidence: r.evidence ?? r.source_sentences ?? ranges,
        },
      ]
    })
    return { doc_id: group ? group + '/' + docId : docId, text: doc.text, mentions, relations }
  })
}
