import { describe, it, expect } from 'vitest'
import { groupDemo } from '../src/core/groupDemo'
import { clusterMetrics } from '../src/core/clusterMetrics'
import { groupReview, warnings } from '../src/core/groupReview'
import { advance, emptyHistory, pending, resolveGroup, type GroupEdit } from '../src/core/groupEdit'
import { indexGroup, topology, record, type Group, type Raw } from '../src/core/groups'
import { preview, readDataset } from '../src/core/import'
const src = groupDemo().rows[0].group!
const g = indexGroup(src.reference!),
  b = indexGroup(src.original)
const split: GroupEdit = {
  kind: 'split',
  source: 'N01',
  members: ['m4'],
  reason: 'IDENTITY_CONFLICT',
  name: '林舟 · 编剧',
  confirm: {},
}
const merge: GroupEdit = { kind: 'merge', ids: ['N02', 'N06'] }
const resolved = resolveGroup(src.original, [split, merge])
const clean = indexGroup(resolved)
const score = (a: Group, z: Group) => clusterMetrics(a, z)
function subset(graph: Group, ms: number[], es: number[] = []) {
  const mentions = ms.map((i) => graph.mentions[i])
  const clusters = graph.clusters.map((c) => ({
    ...c,
    members: mentions.filter((m) => m.entity === c.id).map((m) => m.id),
  }))
  return { ...graph, mentions, clusters, edges: es.map((i) => graph.edges[i]) }
}
describe('Group JSON 双版本与同簇评测', () => {
  it('按错序组 ID 对齐，预设优先于平铺 KG', async () => {
    const f = [
      new File(
        [JSON.stringify({ ...src.reference, group_id: 'X' }) + '\n' + JSON.stringify(src.reference)],
        'a.jsonl',
      ),
      new File([JSON.stringify([src.original, { ...src.original, sample_id: 'X' }])], 'b.json'),
    ]
    const maps = await Promise.all(f.map(async (file) => (await preview(file)).map))
    expect(maps.map((m) => m.preset)).toEqual(['group', 'group'])
    const d = await readDataset(f, maps)
    expect(d.rows).toHaveLength(2)
    expect(d.rows[1].group).toEqual(src)
    expect(d.rows[0].group!.original.sample_id).toBe('X')
    await expect(readDataset(f, [maps[0], { ...maps[1], preset: 'kg' }])).rejects.toThrow('双文件')
    const other = new File([JSON.stringify({ ...src.original, sample_id: 'Z' })], 'z.json')
    await expect(readDataset([f[0], other], maps)).rejects.toThrow('不匹配')
    await expect(
      readDataset([f[0], new File([JSON.stringify(src.original)], 'a.json')], maps),
    ).rejects.toThrow('缺少')
  })
  it('遍历四个提及的 225 种双侧分区组合，逐对枚举与逐提及平均独立核验', () => {
    const parts: number[][] = []
    function enumerate(v: number[]) {
      if (v.length === 4) {
        parts.push(v)
        return
      }
      for (let k = 0; k <= Math.max(...v) + 1; k++) enumerate([...v, k])
    }
    enumerate([0])
    expect(parts).toHaveLength(15)
    const group = (p: number[]) => {
      const x = subset(g, [0, 1, 2, 3])
      x.mentions = x.mentions.map((m, i) => ({ ...m, entity: String(p[i]) }))
      return x
    }
    for (const a of parts)
      for (const b of parts) {
        const m = score(group(a), group(b))
        let tp = 0,
          over = 0,
          under = 0,
          p = 0,
          r = 0
        for (let i = 0; i < 4; i++) {
          let hit = 0,
            pred = 0,
            gold = 0
          for (let j = 0; j < 4; j++) {
            const sameA = a[i] === a[j],
              sameB = b[i] === b[j]
            if (sameA) gold++
            if (sameB) pred++
            if (sameA && sameB) hit++
            if (j <= i) continue
            if (sameA && sameB) tp++
            if (!sameA && sameB) over++
            if (sameA && !sameB) under++
          }
          p += hit / pred / 4
          r += hit / gold / 4
        }
        expect([m.tp, m.overPairs, m.underPairs]).toEqual([tp, over, under])
        expect(m.b3!.f1).toBeCloseTo((2 * p * r) / (p + r), 12)
        expect(m.pairwise!.f1).toBeCloseTo(
          tp + over + under === 0 ? 1 : (2 * tp) / (2 * tp + over + under),
          12,
        )
      }
  })
  it('证据的句子编号、范围或文本跨结构匹配，歧义回退保持最大匹配', () => {
    const x = structuredClone(subset(b, [0, 1], [0]))
    const y = structuredClone(x)
    const edge = x.edges[0]
    edge.headPin = ''
    y.edges[0].headPin = ''
    const s = edge.support[0],
      other = { ...s, start: 112, end: 132, text: 'second' }
    edge.support = [s, other]
    x.edges.push({ ...edge, id: 'next', support: [s] })
    y.edges.push({ ...y.edges[0], id: 'extra', support: [other] })
    const matches = score(x, y).relations.aligned
    expect(matches).toHaveLength(2)
    expect(matches).toContainEqual({ a: 'next', b: 'r1', head: false, tail: false })
    x.edges[0].support = [{ ...s, start: -1, end: -1 }]
    y.edges[1].support = [{ ...s, doc: 'elsewhere' }]
    expect(score(x, y).relations.aligned).toHaveLength(1)
    y.edges[1].predicate = 'different'
    x.edges[1].predicate = 'unknown'
    expect(score(x, y).relations.accuracy).toBe(1)
    x.edges[0].support = [{ ...s, start: -1, end: -1, sentence: '', text: '' }]
    expect(score(x, y).relations.accuracy).toBeNull()
  })
  it('已匹配的提及绑定优先，其他同句关系不能复用该证据边', () => {
    const a = structuredClone(subset(b, [0, 1], [0]))
    const z = structuredClone(a)
    a.edges.unshift({ ...a.edges[0], id: 'extra', headPin: '' })
    expect(score(a, z).relations.missing).toEqual(['extra'])
  })
  it('原图端点错误但提及绑定明确，拆分时追回属于新簇的边', () => {
    const x = structuredClone(src.original)
    topology(x).edges[2].head = 'N04'
    expect(indexGroup(resolveGroup(x, [split])).edges[2].head).toBe('R001')
  })
  it('同簇对交表精确计数与 B³ 提及加权', () => {
    const m = score(g, b)
    expect(m).toMatchObject({
      shared: 9,
      onlyA: 0,
      onlyB: 0,
      over: ['N01'],
      fragmented: ['N02', 'N06'],
      under: ['E03'],
      overPairs: 1,
      underPairs: 2,
      tp: 2,
      positive: 3,
      reference: 4,
    })
    expect(m.pairwise!.precision).toBeCloseTo(2 / 3, 12)
    expect(m.pairwise!.recall).toBe(0.5)
    expect(m.pairwise!.f1).toBeCloseTo(4 / 7, 12)
    expect(m.b3!.precision).toBeCloseTo(8 / 9, 12)
    expect(m.b3!.recall).toBeCloseTo(23 / 27, 12)
    expect(m.b3!.f1).toBeCloseTo(1104 / 1269, 12)
    expect(m.relations.accuracy).toBeCloseTo(1 / 7)
    expect(m.relations.errors).toContainEqual({ a: 'a0', b: 'r1', head: true, tail: true })
    expect(m.relations.errors).toContainEqual({ a: 'a2', b: 'r3', head: true, tail: false })
  })
  it('实体、提及和关系全部重命名且顺序颠倒，指标仍满分', () => {
    const z = structuredClone(clean)
    z.edges.reverse()
    z.mentions.reverse()
    z.docs.reverse()
    expect(score(g, z)).toMatchObject({
      pairwise: { f1: 1 },
      b3: { f1: 1 },
      overPairs: 0,
      underPairs: 0,
      relations: { accuracy: 1, errors: [], missing: [], extra: [] },
    })
  })
  it('空集、单例、零正例与完全相反的分区', () => {
    const x = subset(g, []),
      y = subset(b, [0])
    expect(score(x, y)).toMatchObject({
      pairwise: null,
      b3: null,
      shared: 0,
      onlyB: 1,
      relations: { accuracy: null },
    })
    expect(score(y, y).pairwise).toEqual({ precision: 1, recall: 1, f1: 1 })
    const a = subset(g, [0, 3]),
      z = subset(b, [0, 3])
    expect(score(a, z).pairwise!.f1).toBe(0)
    expect(score(z, a).pairwise!.f1).toBe(0)
    expect(score(a, z).b3!.precision).toBe(0.5)
  })
  it('同文档内优先偏移再按提及 ID 补齐，避免跨文档碰撞', () => {
    const z = structuredClone(b)
    z.mentions[0].end++
    z.mentions[1].doc = 'other'
    z.mentions.push({ ...b.mentions[3], id: 'duplicate' })
    expect(score(b, z)).toMatchObject({ shared: 8, onlyA: 1, onlyB: 2 })
    const duplicate = structuredClone(b)
    duplicate.mentions.push({ ...duplicate.mentions[0], id: 'another' })
    expect(score(g, duplicate).onlyB).toBe(1)
    const swapped = structuredClone(b)
    swapped.mentions[0].id = b.mentions[1].id
    swapped.mentions[1].id = b.mentions[0].id
    expect(score(b, swapped).b3!.f1).toBe(1)
  })
  it('证据句和谓词兜底，同句不同绑定不串边，重复边一对一', () => {
    const a = subset(g, [0, 1], [0]),
      z = subset(clean, [0, 1], [0])
    const clone = structuredClone(z)
    clone.edges[0].headPin = ''
    clone.edges.push({ ...clone.edges[0], id: 'extra' })
    const q = score(a, clone)
    expect(q.relations).toMatchObject({ accuracy: 1, extra: ['extra'] })
    expect(score(clone, a).relations.missing).toEqual(['extra'])
    clone.edges[0].predicate = 'other'
    clone.edges[1].support = []
    expect(score(a, clone).relations.accuracy).toBeNull()
    const changed = structuredClone(z)
    changed.edges[0].tailPin = changed.edges[0].headPin
    expect(score(a, changed).relations.extra).toEqual(['r1'])
  })
  it('证据仅有文本或句号、单侧没有绑定，验证缺漏计数', () => {
    for (const ev of [
      { text: 'ABC', sentence: '' },
      { text: '', sentence: 'S1' },
      { text: '', sentence: '', start: 2 },
    ]) {
      const v = structuredClone(subset(b, [0, 1], [0]))
      v.edges[0].headPin = ''
      v.edges[0].support = [
        { doc: 'D01', start: -1, end: 4, ...ev },
        { doc: '', start: 1, end: 2, text: '', sentence: '' },
      ]
      expect(score(v, v).relations.accuracy).toBe(1)
    }
  })
  it('聚类正确但关系端点挂错，或左右图一致地引用错提及，仍逐端标错', () => {
    const z = structuredClone(clean)
    z.edges[0].tail = 'N03'
    expect(score(g, z).relations.errors).toEqual([{ a: 'a0', b: 'r1', head: false, tail: true }])
    expect(score(z, z).relations.errors[0].tail).toBe(true)
    const a = subset(g, [0], [0]),
      d = subset(clean, [0], [0])
    expect(score(a, d).relations.errors[0].tail).toBe(true)
    const x = structuredClone(clean)
    x.edges[0].headPin = 'm4'
    expect(score(clean, x).relations.missing).toContain('r1')
  })
})
describe('Resolved Gold 拆合、证据和回灌', () => {
  it('自动重排两端，不污染原始对象和证据，撤销重做保持原因标签', () => {
    const prev = advance(emptyHistory(), split)
    const h = advance(prev, merge)
    expect(advance(h, 'redo')).toBe(h)
    expect(advance(emptyHistory(), 'undo')).toEqual(emptyHistory())
    const undo = advance(h, 'undo')
    expect(undo.past).toEqual([split])
    expect(advance(undo, 'redo')).toEqual(h)
    expect(advance(undo, merge).future).toHaveLength(0)
    const view = groupReview(src, h)
    expect(view.current.clusters.find((c) => c.id === 'R001')).toMatchObject({
      name: '林舟 · 编剧',
      members: ['m4'],
    })
    expect(view.current.clusters.find((c) => c.id === 'N02')?.members).toEqual(['m2', 'm7', 'm9'])
    expect(view.moved).toEqual(['r3', 'r4', 'r6', 'r7'])
    expect(view.alerts).toEqual({ over: [], under: [] })
    expect(view.baseline!.overPairs).toBe(1)
    expect(view.metrics!.overPairs).toBe(0)
    expect(record(resolved.evidence).relations).toEqual(record(src.original.evidence).relations)
    expect(indexGroup(src.original)).toEqual(b)
  })
  it('proposed_reference 保持额外元数据、别名、mention_ids 和尾端正确', () => {
    const raw = structuredClone(src.reference!)
    const t = topology(raw)
    t.nodes[2].surface_forms = ['云川研究院', '云研院', '另一别名']
    t.edges[0].qualifiers = { time: 'soon' }
    const edited = resolveGroup(raw, [{ ...split, source: 'E03', members: ['am2'], name: '另一个机构' }])
    expect(indexGroup(edited).edges[0].tail).toBe('R001')
    expect(topology(edited).edges[0].qualifiers).toEqual({ time: 'soon' })
    expect(topology(edited).nodes[2].surface_forms).toContain('另一别名')
    expect(topology(edited).mentions[1].entity_id).toEqual('R001')
    const back = resolveGroup(edited, [{ kind: 'merge', ids: ['E03', 'R001'] }])
    expect(score(g, indexGroup(back)).relations.accuracy).toBe(1)
    expect(topology(back).nodes[2].surface_forms).toEqual(
      expect.arrayContaining(['云研院', '云川研究院', '另一别名']),
    )
  })
  it.each([true, false])('无绑定的端点须人工确认后写回，reference=%s', (ref) => {
    const raw = structuredClone(ref ? src.reference! : src.original)
    const t = topology(raw)
    const edit: GroupEdit = ref ? { ...split, source: 'E03', members: ['am2'] } : { ...split }
    if (ref) delete t.edges[0].tail_mention_id
    else delete record(t.links.r3).head_mention
    const group = indexGroup(raw)
    const queue = pending(
      group,
      group.clusters.find((c) => c.id === edit.source)!,
    )
    expect(queue).toHaveLength(1)
    expect(() => resolveGroup(raw, [edit])).toThrow('待人工确认')
    const patched = resolveGroup(raw, [{ ...edit, confirm: { [queue[0].key]: edit.members[0] } }])
    expect(indexGroup(patched).edges[ref ? 0 : 2][ref ? 'tail' : 'head']).toEqual('R001')
    expect(indexGroup(patched).edges[ref ? 0 : 2][ref ? 'tailPin' : 'headPin']).toEqual(edit.members[0])
  })
  it('合并后只删同证据同限定的重复边，不误删同谓词其他证据', () => {
    const raw = structuredClone(src.original),
      t = topology(raw)
    record(raw.graph).triples = [...t.edges, { ...t.edges[0], id: 'copy' }, { ...t.edges[0], id: 'new' }]
    t.links.copy = t.links.r1
    t.links.new = { ...record(t.links.r1), sentences: [] }
    const out = resolveGroup(raw, [merge])
    expect(topology(out).edges).toHaveLength(b.edges.length + 1)
    expect(topology(out).links.copy).toBeUndefined()
    expect(topology(out).links.new).toBeTruthy()
  })
  it('全簇拆分、重复选择、跨簇提及和无效文档不写入', () => {
    for (const members of [[], ['m1', 'm4'], ['m3']])
      expect(() => resolveGroup(src.original, [{ ...split, members }])).toThrow('部分提及')
    expect(() => resolveGroup(src.original, [{ kind: 'merge', ids: ['N01', 'N01'] }])).toThrow('至少')
    const raw: Raw = structuredClone(src.original)
    topology(raw).mentions[0].document = 'no'
    expect(() => indexGroup(raw)).toThrow('偏移')
  })
  it('无参照图时用跨文档邻域差异与规范化表面词提示风险', () => {
    const v = groupReview({ original: src.original }, emptyHistory())
    expect(v.metrics).toBeUndefined()
    expect(v.alerts.over).toContain('N01')
    const c = structuredClone(clean)
    c.clusters[2].aliases.push('云川研究院')
    expect(warnings(c).under).toContain('N02')
  })
})
