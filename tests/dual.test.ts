import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8, zipSync } from 'fflate'
import { agreementPlan, asDual } from '../src/core/adjudication'
import { agreement, countsOf, kappa, reviewer } from '../src/core/agreement'
import { progress, visibleRows, startFilter } from '../src/core/batch'
import { BatchSession, type StatePort } from '../src/core/batchSession'
import { readBatches } from '../src/core/batchImport'
import { scenario, demoSplit, demoMerge } from '../src/core/batchDemo'
import { dualDemo } from '../src/core/dualDemo'
import { decide } from '../src/core/verdict'
import { resolveGroup, type Revision } from '../src/core/groupEdit'
import { indexGroup, topology, type Raw } from '../src/core/groups'
import { clusterMetrics } from '../src/core/clusterMetrics'
function memory() {
  const map = new Map<string, unknown>()
  const port: StatePort = {
    read: async (k) => structuredClone(map.get(k)),
    write: async (entries) => {
      for (const [k, v] of entries) map.set(k, structuredClone(v))
    },
    persistent: () => true,
  }
  return port
}
const file = (data: unknown, name = 'group.json') => new File([JSON.stringify(data)], name)
const adopt = (unit: string, side: 'A' | 'B'): Revision => ({ kind: 'adopt', unit, side })
function fixture(reverse = false) {
  const { original, reference } = scenario(0)
  const [a, b] = reverse ? [reference!, original] : [original, reference!]
  const plan = agreementPlan(asDual(original, { a, b, first: reviewer(a), second: reviewer(b) }))
  return { a, b, plan, run: (...edits: Revision[]) => decide(a, b, plan, edits) }
}
describe('IAA 的统计单位和退化情况', () => {
  it('同一原因可在组内按 G0 锚点配对，缺失票与 UNKNOWN 分开处理', () => {
    const a = reviewer({
      review: {
        reason: 'A',
        conflict_labels: { n1: 'UNKNOWN', n2: 'A', n4: 'R' },
        edits: [{ kind: 'split', source: 'n4', reason: 'A' }],
      },
    })
    const b = reviewer({
      reason_label: 'A',
      conflict_labels: [
        { entity_id: 'n1', label: 'UNKNOWN' },
        { unit_id: 'n2', reason: 'UNKNOWN' },
        { unit_id: 'n3', reason: 'R' },
      ],
    })
    const g = indexGroup(scenario(1).original)
    const r = agreement([countsOf(clusterMetrics(g, g), a, b)])
    // Three paired votes. Observed = 2/3, expected = 4/9.
    expect(r.reasons).toEqual({ n: 3, same: 2, missing: 2, value: 0.4 })
    expect(r.groupReasons.value).toBeNull()
    expect(r.clusterReasons).toEqual({ n: 2, same: 1, missing: 2, value: 0 })
    expect(
      kappa([
        { unit: '1', a: 'X', b: 'X' },
        { unit: '2', a: 'X', b: 'X' },
      ]).value,
    ).toBeNull()
    expect(
      kappa([
        { unit: '1', a: 'X', b: 'Y' },
        { unit: '2', a: 'Y', b: 'X' },
      ]).value,
    ).toBe(-1)
    expect(agreement([])).toMatchObject({
      accuracy: null,
      pairwise: null,
      b3: null,
      reasons: { value: null },
    })
  })
  it('分母按组内提及对、共享提及和对齐边分别加总，单例组不制造跨组同簇对', () => {
    const { plan } = fixture()
    const a = plan.a
    const one = {
      ...a,
      edges: [],
      mentions: [a.mentions[0]],
      clusters: [{ ...a.clusters[0], members: [a.mentions[0].id] }],
    }
    const singleton = countsOf(clusterMetrics(one, one))
    expect(singleton.labels).toEqual([])
    expect(agreement([singleton]).pairwise?.f1).toEqual(1)
    const r = agreement([plan.stats, singleton])
    expect(r.pairwise?.f1).toBeCloseTo(4 / 7, 10)
    expect(r.b3?.precision).toBeCloseTo((9 - 4 / 3 + 1) / 10, 10)
    expect(r.b3?.recall).toBeCloseTo(9 / 10, 10)
    expect(r).toMatchObject({ shared: 10, correct: 1, aligned: 7, over: 2, under: 1 })
    expect(agreement([{ ...singleton, gold: 2 }]).pairwise?.f1).toBe(0)
    expect(agreement([{ ...singleton, pred: 2 }]).pairwise?.f1).toBe(0)
  })
  it('全局分数与手算一致，区分只错边、只错标签、待复核和共识', async () => {
    const session = await BatchSession.open('case', dualDemo().rows, memory())
    const { rows, filter, agreement: r } = session.snapshot()
    expect(progress(rows)).toMatchObject({ disputed: 4, unresolved: 4, approved: 2 })
    expect(filter.tab).toBe('disputed')
    expect(visibleRows(rows, filter).map((v) => v.id)).toEqual(['LAB-001', 'LAB-002', 'LAB-003', 'LAB-005'])
    expect(r!.pairwise!.f1).toBeCloseTo(40 / 44, 10)
    expect(r!.accuracy).toBe(31 / 42)
    expect(r!.reasons).toMatchObject({ n: 6, same: 3, value: 0.28 })
    expect(rows[1]).toMatchObject({ pairwise: 1, b3: 1, edges: 1, accuracy: 6 / 7, dual: { open: 1 } })
    expect(rows[2]).toMatchObject({
      pairwise: 1,
      b3: 1,
      edges: 0,
      dual: { disputed: true, open: 0, labelErrors: 1 },
    })
    const { original } = scenario(0)
    const v = agreementPlan(
      asDual(original, {
        a: original,
        b: original,
        first: reviewer({ review_status: 'flagged' }),
        second: reviewer({}),
      }),
    )
    expect(v).toMatchObject({ needsReview: true, disputed: true, units: [] })
  })
})
describe('裁决单元、关联边和手工方案', () => {
  it.each([true, false])('两种拓扑间逐簇投影保留无关属性和另一端的归属，反向 %s', (reverse) => {
    const { plan, a, b, run } = fixture(reverse)
    a.extension = { custom: 'intact' }
    topology(b).nodes[0].attributes = { field: 'preserved' }
    const before = structuredClone([a, b])
    expect(plan.units).toHaveLength(2)
    expect(plan.units[0].edges).toContain(plan.a.edges[0].id)
    expect(plan.units[1].edges).toContain(plan.a.edges[0].id)
    const mix = run(adopt('u1', 'B'), adopt('u2', 'A'))
    const g = indexGroup(mix.result)
    expect(mix.state).toMatchObject({ strategy: 'MIXED', open: 0 })
    expect(mix.result.extension).toEqual(a.extension)
    expect(topology(mix.result).nodes.find((node) => node.attributes)?.attributes).toEqual({
      field: 'preserved',
    })
    expect(g.mentions).toHaveLength(9)
    expect(g.edges).toHaveLength(7)
    expect(g.edges[0].tail).toBe(plan.a.edges[0].tail)
    expect(g.edges[0].head === g.edges[2].head).toBe(reverse)
    for (const e of g.edges) {
      expect(g.mentions.find((m) => m.id === e.headPin)?.entity).toBe(e.head)
      expect(g.mentions.find((m) => m.id === e.tailPin)?.entity).toBe(e.tail)
    }
    const second = indexGroup(run(adopt('u2', 'B')).result)
    expect(second.edges[0].tail === second.edges[5].head).toBe(!reverse)
    expect(second.edges[0].head).toBe(plan.a.edges[0].head)
    expect(run(adopt('u1', 'A'), adopt('u2', 'A')).result).toBe(a)
    expect(run(adopt('u1', 'B'), adopt('u2', 'B')).result).toBe(b)
    expect([a, b]).toEqual(before)
  })
  it('单侧关系、未绑定簇保留整图，文本变更阻止错误配对', () => {
    const { a, b } = fixture()
    topology(b).body.relations = topology(b).edges.slice(1)
    const source = asDual(a, { a, b, first: reviewer({}), second: reviewer({}) })
    const p = agreementPlan(source)
    expect(p).toMatchObject({ whole: true, stats: { missing: 1 }, units: [{ id: 'whole' }] })
    expect(decide(a, b, p, [adopt('whole', 'B')]).result).toEqual(b)
    expect(() => decide(a, b, p, [adopt('xx', 'A')])).toThrow('裁决单元')
    ;(b.documents as Raw[])[0].text += '不同'
    expect(() => agreementPlan(source)).toThrow('原文不一致')
  })
  it.each([true, false])('人工更正端点同步证据，确认后再次改动须重审，反向 %s', (reverse) => {
    const { plan, run } = fixture(reverse)
    const e = plan.a.edges[0],
      m = plan.a.mentions[2]
    const edit: Revision = { kind: 'retarget', edge: e.id, side: 'tail', mention: m.id }
    const final = run(edit, { kind: 'custom' })
    expect(indexGroup(final.result).edges[0]).toMatchObject({ tail: m.entity, tailPin: m.id, head: e.head })
    expect(final.state).toMatchObject({ strategy: 'CUSTOM', open: 0 })
    expect(run(edit, { kind: 'custom' }, edit).state.open).toBe(1)
    expect(() => run(edit, adopt('u2', 'B'))).toThrow('自定义')
    expect(() => run({ ...edit, mention: '__missing__' })).toThrow('提及不存在')
    expect(run(edit, adopt('all', 'B')).state).toMatchObject({ open: 0, manual: false, strategy: 'B' })
    expect(() => resolveGroup(scenario(0).original, [edit])).toThrow('双人裁决')
  })
  it('跨会话、批量防误通过、撤销重做、重新修改回到待审并保留意见', async () => {
    const data = dualDemo(),
      rows = data.rows.slice(0, 1),
      port = memory(),
      id = rows[0].id
    const s = await BatchSession.open('x', rows, port)
    const stats = structuredClone(s.snapshot().agreement)
    await expect(s.change({ ids: [id], patch: { status: 'approved' } })).rejects.toThrow('未裁决')
    expect(() => s.export('final')).toThrow('不能导出')
    expect(() => s.export('delivery')).toThrow('不能导出')
    await expect(s.visit(id, { kind: 'custom' })).rejects.toThrow('请先修改')
    expect(s.inspect(id).history.past).toEqual([])
    expect(() => s.export('groups')).toThrow('最终金标')
    await s.visit(id, demoSplit)
    await s.visit(id, demoMerge)
    await s.visit(id, { kind: 'custom' })
    await s.change({
      ids: [id],
      patch: { status: 'approved', note: '裁决 | <保留>', reason: 'IDENTITY_CONFLICT' },
    })
    const next = await BatchSession.open('x', rows, port)
    const graphs = JSON.parse(await next.export('final').text())
    expect(clusterMetrics(indexGroup(graphs[0]), indexGroup(rows[0].group!.dual!.b)).pairwise!.f1).toBe(1)
    const delivery = unzipSync(new Uint8Array(await next.export('delivery').arrayBuffer()))
    expect(Object.keys(delivery).sort()).toEqual([
      'Adjudicated Gold.json',
      'agreement.md',
      'agreement.tex',
      'decisions.json',
    ])
    expect(JSON.parse(strFromU8(delivery['Adjudicated Gold.json']))).toEqual(graphs)
    const trace = JSON.parse(strFromU8(delivery['decisions.json'])).decisions[0]
    expect(trace.units).toEqual(next.inspect(id).dual!.plan.units)
    expect(trace.reviewers.map((r: { side: string }) => r.side)).toEqual(['A', 'B'])
    expect(strFromU8(delivery['agreement.md'])).toContain('身份冲突')
    await expect(next.visit(id, { kind: 'custom' })).rejects.toThrow('已确认')
    const undo = await next.visit(id, 'undo')
    expect(() => next.export('delivery')).toThrow('不能导出')
    expect(undo.row).toMatchObject({ mark: { status: 'pending', note: '裁决 | <保留>' }, dual: { open: 1 } })
    expect(visibleRows(next.snapshot().rows, { ...startFilter, tab: 'unresolved' })).toHaveLength(1)
    expect((await next.visit(id, 'redo')).row.dual!.open).toBe(0)
    expect(next.snapshot().agreement).toEqual(stats)
    const report = unzipSync(new Uint8Array(await next.export('agreement').arrayBuffer()))
    expect(report['Adjudicated Gold.json']).toBeUndefined()
    expect(strFromU8(report['agreement.md'])).toContain('裁决 \\| &lt;保留&gt;')
    expect(strFromU8(report['agreement.tex']).match(/\\toprule/g)).toHaveLength(3)
    expect(JSON.parse(strFromU8(report['decisions.json'])).decisions[0].edits).toHaveLength(3)
  })
})
describe('原图与盲审交接包', () => {
  it('两份独立修订从 JSON 和 ZIP 回灌，按组号配对，标签与意见不串批', async () => {
    const raw = [scenario(0).original, scenario(1).original]
    const users = await Promise.all(
      [raw, [...raw].reverse()].map(async (values) =>
        BatchSession.open('id', (await readBatches({ lanes: [[file(values)]] })).rows, memory()),
      ),
    )
    for (const [i, u] of users.entries()) {
      if (i) await u.visit('LAB-001', demoSplit)
      await u.change({
        ids: ['LAB-001', 'LAB-002'],
        patch: { status: 'approved', reason: 'UNKNOWN', note: '审阅' + i },
      })
    }
    const a = new File([users[0].export('review')], 'a.json'),
      b = new File([users[1].export('zip')], 'b.zip')
    const batch = await readBatches({ lanes: [[file(raw)], [a], [b]] })
    const reviewed = await BatchSession.open('v', batch.rows, memory())
    const plan = (await reviewed.visit('LAB-001')).dual!.plan
    expect(plan.reviewers.map((v) => v.note)).toEqual(['审阅0', '审阅1'])
    expect(plan.stats.labels).toEqual([
      { unit: 'group', a: 'UNKNOWN', b: 'UNKNOWN' },
      { unit: 'cluster:N01', a: '', b: 'IDENTITY_CONFLICT' },
    ])
    expect(reviewed.snapshot().agreement?.reasons).toMatchObject({ missing: 1, n: 2 })
    expect(reviewed.snapshot().rows[1].mark.status).toBe('approved')
    await expect(
      reviewed.change({ ids: batch.rows.map((r) => r.id), patch: { status: 'approved', note: '不可提交' } }),
    ).rejects.toThrow()
    expect(reviewed.snapshot().rows[1].mark.note).toBe('')
  })
  it('不接受侧间缺组、错号、错误文档、损坏的交接或不含 review.json 的 ZIP', async () => {
    const { a, b } = fixture(),
      one = file(a)
    const load = (other: File) => readBatches({ lanes: [[one], [one], [other]] })
    await expect(load(file(scenario(2).original))).rejects.toThrow('标注员 B')
    await expect(load(file({ groups: [a], reviews: [] }))).rejects.toThrow('数量')
    await expect(load(file({ groups: [a], reviews: [{ id: 'other' }] }))).rejects.toThrow('缺少')
    await expect(load(file({ groups: [a], reviews: [{}, {}] }))).rejects.toThrow('为空')
    await expect(load(file({ groups: [null], reviews: [] }))).rejects.toThrow('无效')
    await expect(
      load(new File([new Uint8Array(zipSync({ irrelevant: new Uint8Array() }))], 'x.zip')),
    ).rejects.toThrow('review.json')
    ;(b.documents as Raw[])[0].text += '另一个版本'
    await expect(load(file(b))).rejects.toThrow('原文不一致')
  })
})

it('零共享提及、空标签和未绑定实体只报告覆盖，不填充一致性', () => {
  const left = reviewer({
    annotation: {
      conflict_labels: { '': 'X', n: ' ' },
      edits: [{ kind: 'merge' }, { kind: 'split' }, { kind: 'split', source: 'N01', reason: '' }],
    },
  })
  const right = reviewer({ conflict_labels: [{ label: 'X' }, { entity_id: 'N01' }] })
  expect(left.labels.size + right.labels.size).toBe(0)
  const { a, b } = fixture()
  const g = indexGroup(a)
  const r = agreement([
    countsOf(clusterMetrics(g, { ...g, edges: [], clusters: [], mentions: [] }), left, right),
  ])
  expect(r).toMatchObject({ onlyA: 9, shared: 0, pairwise: null, b3: null, accuracy: null })
  const base = structuredClone(a)
  ;(base.mentions as Raw[]).push({ id: 'new', start: 2, end: 3, document: 'D01', entity_id: 'N01' })
  const input = { a, b, first: left, second: right }
  expect(agreementPlan(asDual(base, input)).units[0].base).toEqual(['N01'])
  const t = topology(a)
  t.body.nodes = [...t.nodes, { id: 'empty' }]
  t.edges[0].head = 'empty'
  expect(agreementPlan(asDual(base, input)).whole).toBe(true)
})

it('合并溯因同样按原簇归档，已有操作原因不被未填写的原因擦除', () => {
  const r = reviewer({
    annotation: {
      edits: [
        { kind: 'merge', ids: ['left', 'right'], reason: 'UNKNOWN' },
        { kind: 'merge', ids: ['left', 'other'] },
      ],
    },
  })
  expect([...r.labels]).toEqual([
    ['cluster:left', 'UNKNOWN'],
    ['cluster:right', 'UNKNOWN'],
  ])
})

it('盲审包只计双方实际提交的共同原簇标签，排除继承标签与各自新簇编号', async () => {
  const base = scenario(0).original
  base.conflict_labels = { N03: 'IDENTITY_CONFLICT' }
  const meta = {
    id: 'LAB-001',
    note: '',
    status: 'approved',
    reason: '',
    edits: [demoSplit, { kind: 'merge', ids: ['R001', 'N02'], reason: 'EXTRACTION_ERROR' }],
  }
  const f = file({
    format: 'spanaudit.review/3',
    groups: [resolveGroup(base, meta.edits as Revision[])],
    reviews: [meta],
  })
  const d = await readBatches({ lanes: [[file(base)], [f], [f]] })
  const s = await BatchSession.open('a', d.rows, memory())
  expect(s.snapshot().agreement!.clusterReasons.n).toBe(2)
  expect(s.inspect('LAB-001').dual!.plan.stats.labels.map((v) => v.unit)).toEqual([
    'cluster:N01',
    'cluster:N02',
  ])
})

it('一处组级分歧与两处原簇一致得到 κ = 0.4，单列退化口径', async () => {
  const a = scenario(0).original
  const users = await Promise.all(
    ['IDENTITY_CONFLICT', 'UNKNOWN'].map(async (reason) => {
      const input = await readBatches({ lanes: [[file(a)]] })
      const local = await BatchSession.open('review', input.rows, memory())
      await local.visit('LAB-001', { kind: 'merge', ids: ['N02', 'N06'], reason: 'SOURCE_INCONSISTENCY' })
      await local.change({
        ids: ['LAB-001'],
        patch: { status: 'approved', reason: reason as 'IDENTITY_CONFLICT' | 'UNKNOWN' },
      })
      return new File([local.export('review')], 'review.json')
    }),
  )
  const dataset = await readBatches({ lanes: [[file(a)], [users[0]], [users[1]]] })
  const s = await BatchSession.open('judge', dataset.rows, memory())
  expect(s.snapshot().agreement).toMatchObject({
    groupReasons: { n: 1, value: null },
    clusterReasons: { n: 2, same: 2, value: null },
    reasons: { n: 3, value: 0.4 },
  })
  expect(s.snapshot().rows[0].dual).toMatchObject({ disputed: true, open: 0, labelErrors: 1 })
})
