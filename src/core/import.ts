import { indexGroup } from './groups'
import { records, object } from './stream'
import { infer, template, documents, zeshel, type Preset } from './presets'
import { EMPTY, type Dataset, type Version, type Sample, type Entity } from './types'

const aliases = {
  id: ['id', 'sample_id', 'mention_id', 'doc_id', 'document_id', 'uid', '编号', '样本id'],
  text: ['text', 'content', 'sentence', 'context', 'raw_text', '原文', '文本'],
  gold: ['gold', 'reference', 'ground_truth', 'annotator_a', '标注a'],
  pred: ['pred', 'prediction', 'predictions', 'predicted', 'model_a', 'annotator_b', '标注b'],
  entities: ['entities', 'spans', 'annotations', 'ner', 'labels', 'mentions', '实体'],
  relations: ['relations', 'triples', 'edges', 'spo_list', '关系', '三元组'],
  start: ['start', 'start_offset', 'offset', 'begin', 'start_pos', '起始'],
  end: ['end', 'end_offset', 'stop', 'end_pos', '终止'],
  mention: ['mention', 'surface', 'word', 'name', 'entity', 'text', '提及'],
  label: ['label', 'type', 'entity_type', 'category', 'tag', '类型'],
  kb_id: ['kb_id', 'entity_id', 'kb', 'qid', 'link', 'wikidata_id', '消歧id'],
  kb_name: ['kb_name', 'entity_name', 'canonical_name', 'title', '标准名'],
  confidence: ['confidence', 'score', 'prob', 'probability', '置信度'],
}
export type Key = keyof typeof aliases
export type Mapping = Record<Key, string> & { utf16: boolean; preset?: Preset }
export type Preview = {
  name: string
  keys: string[]
  fields: string[]
  map: Mapping
  base: Mapping
  example: string
}
type Raw = Record<string, unknown>
function value(v: unknown, path: string) {
  if (!path) return undefined
  if (object(v) && Object.hasOwn(v, path)) return v[path]
  return path.split('.').reduce<unknown>((a, k) => (object(a) && Object.hasOwn(a, k) ? a[k] : undefined), v)
}
const present = (v: unknown) => v != null && v !== ''
const str = (v: unknown) => (present(v) ? String(v).trim() : '')
function decode(v: unknown) {
  if (typeof v === 'string' && /^\s*[[{]/.test(v)) return JSON.parse(v)
  return v
}
function paths(v: unknown, prefix = '', depth = 0): string[] {
  if (!object(v)) return []
  return Object.entries(v).flatMap(([k, x]) => [
    prefix + k,
    ...(depth < 3 ? paths(x, prefix + k + '.', depth + 1) : []),
  ])
}
function detect(keys: string[], name: Key) {
  const simple = (s: string) => s.toLowerCase().replace(/[_ -]/g, '')
  for (const a of aliases[name]) {
    const key = keys.find((k) => simple(k) === simple(a))
    if (key) return key
  }
  return ''
}
function get(r: unknown, m: Mapping, k: Key): unknown {
  if (!m[k]) return undefined
  const v = value(r, m[k])
  if (v !== undefined || !object(r)) return v
  return value(r, detect(Object.keys(r), k))
}
export async function preview(file: File): Promise<Preview> {
  const rows: Raw[] = []
  for await (const r of records(file)) {
    rows.push(r)
    if (rows.length === 16) break
  }
  const keys = [...new Set(rows.flatMap((r) => paths(r)))]
  const fields = new Set<string>()
  function scan(raw: unknown, n = 0) {
    if (n > 3) return
    let v
    try {
      v = decode(raw)
    } catch {
      return
    }
    if (Array.isArray(v)) {
      v.slice(0, 4).forEach((x) => scan(x, n + 1))
      return
    }
    if (!object(v)) return
    for (const [k, x] of Object.entries(v)) {
      fields.add(k)
      if (typeof x !== 'string' || /^\s*[[{]/.test(x)) scan(x, n + 1)
    }
  }
  rows.forEach((r) => Object.values(r).forEach((x) => scan(x)))
  const embedded = detect(keys, 'gold') || detect(keys, 'pred') || detect(keys, 'entities')
  if (!fields.size && !embedded) keys.forEach((k) => fields.add(k))
  const found = [...fields]
  const names = Object.keys(aliases) as Key[]
  const map = {
    ...Object.fromEntries(names.map((k, i) => [k, detect(i < 4 ? keys : [...found, ...keys], k)])),
    utf16: false,
  } as Mapping
  if (map.mention === map.text && !fields.has('text')) map.mention = ''
  if (!map.entities && !map.gold && !map.pred && map.mention === map.text) map.mention = ''
  if (!fields.size && embedded) map.mention = ''
  return {
    name: file.name,
    keys,
    fields: [...new Set([...found, ...keys])],
    base: map,
    map: template(infer(keys), map, keys),
    example: JSON.stringify(rows[0], null, 2).slice(0, 1800),
  }
}

function normalize(
  raw: unknown,
  m: Mapping,
  text: string,
  chars: string[],
  units: Map<number, number>,
): Entity {
  if (Array.isArray(raw)) raw = { start: raw[0], end: raw[1], label: raw[2], kb_id: raw[3] }
  if (!object(raw)) throw Error('实体应为对象或 [start, end, label] 数组')
  // The preview can contain only empty entity arrays. Detect the first real span on demand.
  const auto = !m.start && !m.end && !m.mention && !(m.label || m.kb_id)
  const prop = (k: Key) => (auto ? value(raw, detect(Object.keys(raw), k)) : get(raw, m, k))
  const offset = (v: number) => (units.size ? (units.get(v) ?? NaN) : v)
  const mention = present(prop('mention')) ? String(prop('mention')) : ''
  let start = NaN,
    end = NaN
  const s = prop('start'),
    e = prop('end')
  if (present(s)) {
    start = m.utf16 ? offset(Number(s)) : Number(s)
  } else if (mention) {
    const i = text.indexOf(mention)
    if (i >= 0 && text.indexOf(mention, i + 1) >= 0) throw Error('提及重复，请提供位置 · ' + mention)
    if (i >= 0) start = offset(i)
  }
  if (present(e)) end = m.utf16 ? offset(Number(e)) : Number(e)
  else if (mention) end = start + Array.from(mention).length
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > chars.length || start >= end)
    throw Error('实体偏移无效，请检查 start / end 或字符单位')
  const surface = chars.slice(start, end).join('')
  if (mention && surface !== mention) throw Error('提及与原文偏移不符 · ' + mention + ' ≠ ' + surface)
  const label = str(prop('label')) || '未分类'
  if (label === EMPTY) throw Error('∅ 为矩阵保留类型')
  const result: Entity = { start, end, mention: surface, label }
  if (present(raw.mention_id ?? raw.span_id ?? raw.id))
    result.mention_id = str(raw.mention_id ?? raw.span_id ?? raw.id)
  for (const k of ['kb_id', 'kb_name'] as const) if (str(prop(k))) result[k] = str(prop(k))
  if (present(prop('confidence'))) {
    const s = str(prop('confidence'))
    const c = s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s)
    if (!Number.isFinite(c) || c < 0 || c > 1) throw Error('置信度须为 0–1 或百分数')
    result.confidence = c
  }
  return result
}
function parseRow(r: Raw, m: Mapping, n: number, two: boolean): Sample {
  const content = get(r, m, 'text')
  if (typeof content !== 'string' || !content.trim()) throw Error('缺少原文，请映射 text')
  const text = content,
    id = str(get(r, m, 'id')) || (!two && !m.id ? String(n) : '')
  if (!id) throw Error('缺少样本 ID，双文件须按 ID 对齐')
  const chars = Array.from(text),
    units = new Map<number, number>()
  if (text.length !== chars.length) {
    let u = 0
    chars.forEach((s, i) => {
      units.set(u, i)
      u += s.length
    })
    units.set(u, chars.length)
  }
  function version(raw: unknown): Version {
    const v = decode(raw)
    if (present(v) && !object(v) && !Array.isArray(v)) throw Error('版本应为标注对象或实体数组')
    const flat = v === r && !m.entities && (m.start || m.mention)
    const es = Array.isArray(v)
      ? v
      : flat
        ? present(get(v, m, 'start')) || present(get(v, m, 'mention'))
          ? [v]
          : []
        : decode(get(v, m, 'entities'))
    if (present(es) && !Array.isArray(es)) throw Error('实体字段应为数组或 JSON 数组字符串')
    if (!Array.isArray(v) && !flat && m.entities && es === undefined && v != null && v !== '')
      throw Error('未找到实体字段 · ' + m.entities)
    if (!Array.isArray(v) && !flat && !m.entities && object(v) && !m.relations)
      throw Error('请选择实体数组或起始位置字段')
    const relations = decode(get(v, m, 'relations') ?? get(r, m, 'relations')) || []
    if (!Array.isArray(relations)) throw Error('关系字段应为数组')
    const entities = (es || []).map((e: unknown) => {
      const mapping = Array.isArray(e)
        ? { ...m, start: 'start', end: 'end', label: 'label', kb_id: 'kb_id', mention: '' }
        : m
      return normalize(e, mapping, text, chars, units)
    })
    return { entities, relations }
  }
  const versions =
    !two && m.gold && m.pred
      ? [version(get(r, m, 'gold')), version(get(r, m, 'pred'))]
      : [version(m.gold ? get(r, m, 'gold') : m.pred ? get(r, m, 'pred') : r)]
  return { text, id, versions }
}

export async function readDataset(
  files: File[],
  maps: Mapping[],
  progress: (n: number) => void = () => {},
): Promise<Dataset> {
  const two = files.length === 2,
    rows = new Map<string, Sample>()
  const group = maps.some((m) => m.preset === 'group')
  if (group && !maps.every((m) => m.preset === 'group')) throw Error('双文件需同时使用多文档 Group JSON 预设')
  let done = 0
  const total = files.reduce((t, f) => t + f.size, 0)
  for (const [i, file] of files.entries()) {
    let n = 0
    const m = maps[i]
    const flat = !m.entities && !m.gold && !m.pred && /\.csv$/i.test(file.name)
    try {
      for await (const obj of records(file, (bytes) =>
        progress(Math.round(((bytes + done) / total) * 100)),
      )) {
        n++
        if (group) {
          const { id } = indexGroup(obj)
          const prior = rows.get(id)
          if (i === 0) {
            if (prior) throw Error('重复样本组 ID · ' + id)
            rows.set(id, { id, text: '', versions: [], group: { original: obj } })
          } else {
            if (!prior?.group) throw Error('样本组 ID 不匹配，请核对 group_id / sample_id · ' + id)
            if (prior.group.reference) throw Error('重复样本组 ID · ' + id)
            prior.group = { reference: prior.group.original, original: obj }
          }
          continue
        }
        const grouped = m.preset === 'kg' && Array.isArray(obj.documents)
        const docs = grouped ? documents(obj) : [obj]
        if (!docs.length) throw Error('没有可读取的文档')
        for (const doc of docs) {
          const row = m.preset === 'zeshel' ? zeshel(doc, m, n, two) : parseRow(doc, m, n, two)
          if (grouped) row.scope = str(obj.group_id ?? obj.sample_id)
          const old = rows.get(row.id)
          if (old) {
            if (row.text !== old.text) throw Error('同 ID 原文不一致 · ' + row.id)
            if (old.versions[i]) {
              if (!flat) throw Error('重复 ID · ' + row.id)
              old.versions[i]!.entities.push(...row.versions[0]!.entities)
              old.versions[i]!.relations.push(...row.versions[0]!.relations)
            } else old.versions[i] = row.versions[0]
          } else {
            if (two) row.versions = i ? [null, row.versions[0]] : [row.versions[0], null]
            rows.set(row.id, row)
          }
        }
      }
    } catch (e) {
      throw Error(file.name + ' · 记录 ' + (n || 1) + ' · ' + (e as Error).message)
    }
    done += file.size
  }
  if (group && two && [...rows.values()].some((r) => !r.group?.reference))
    throw Error('B 文件缺少对应的样本组，请核对 group_id / sample_id')
  const embedded = maps[0].gold && maps[0].pred
  const names = two
    ? files.map((f) => f.name)
    : maps[0].preset === 'zeshel' && (maps[0].entities || maps[0].pred)
      ? ['Gold', maps[0].pred ? 'Pred' : '检索 Top-1']
      : embedded
        ? ['Gold', 'Pred']
        : ['原始标注']
  return { name: files.map((f) => f.name).join(' × '), names, rows: [...rows.values()], demo: false }
}
