import { describe, it, expect } from 'vitest'
import { compare, relaxed, segment, cells } from '../src/core/align'
import { agreement, evaluate } from '../src/core/metrics'
import { demo } from '../src/core/demo'
import { matches } from '../src/core/query'
import { jsonl, markdown } from '../src/core/export'
import {
  blank,
  initialFilter,
  kinds,
  type Case,
  type Entity,
  type Reviews,
  type Dataset,
  type Pair,
} from '../src/core/types'

const pair: Pair = [0, 1]
const entity = (start = 0, end = 2, label = 'A', kb_id = 'q1'): Entity => ({
  start,
  end,
  label,
  kb_id,
  mention: '某实体',
})
const sample = (a: Entity[], b: Entity[]): Case => ({
  row: {
    id: 's1',
    text: '甲乙丙丁戊己庚辛壬癸',
    versions: [a, b].map((entities) => ({ entities, relations: [] })),
  },
  diff: compare(a, b),
})
describe('六类差异与互斥对齐', () => {
  const e = entity()
  it.each([
    [[e], [e], 'EXACT'],
    [[e], [entity(1, 2, 'B', 'q2')], 'BOUNDARY_SHIFT'],
    [[e], [entity(0, 2, 'B', 'q2')], 'TYPE_MISMATCH'],
    [[e], [entity(0, 2, 'A', 'q2')], 'LINK_ERROR'],
    [[e], [], 'FN_MISSED'],
    [[], [e], 'FP_SPURIOUS'],
  ] as const)('%j vs %j => %s', (left, right, kind) => {
    expect(compare([...left], [...right])).toEqual([{ a: left[0], b: right[0], kind }])
  })
  it('相邻区间不算重叠', () => {
    expect(compare([e], [entity(2, 4)]).map((d) => d.kind)).toEqual(['FN_MISSED', 'FP_SPURIOUS'])
  })
  it('重复边界按链接、类型配对，不复用右侧', () => {
    const f = entity(0, 2, 'A', 'q3'),
      g = entity(0, 2, 'C', 'q4')
    const d = compare([e, f, g], [g, f, e, e])
    expect(d.map((x) => x.kind)).toEqual(['EXACT', 'EXACT', 'EXACT', 'FP_SPURIOUS'])
    expect(d[0].a?.kb_id).toEqual(d[0].b?.kb_id)
  })
  it('精确位置优先于更早的嵌套实体', () => {
    const d = compare([entity(0, 4), e], [e])
    expect(d.map((x) => x.kind)).toEqual(['FN_MISSED', 'EXACT'])
  })
  it('最大匹配能重新分配贪心重叠，且不跨类型计分', () => {
    const a = [entity(0, 8), entity(0, 2)],
      b = [entity(0, 5), entity(5, 8)]
    expect(relaxed(a, b)).toHaveLength(2)
    expect(compare(a, b).map((x) => x.kind)).toEqual(['BOUNDARY_SHIFT', 'BOUNDARY_SHIFT'])
    expect(relaxed(a, [entity(0, 5, 'B')])).toHaveLength(0)
  })
  it('重叠区间可重组，严格匹配不能阻断宽松最大匹配', () => {
    const a = [entity(0, 6), entity(0, 2)],
      b = [entity(0, 6), entity(3, 5)]
    const m = evaluate([sample(a, b)], pair)
    expect(m.scores.map((x) => x.tp)).toEqual([1, 2, 1])
  })
  it('长文扫描线保持相接区间分离，对乱序嵌套记录求最大匹配', () => {
    const a = Array.from({ length: 2000 }, (_, i) => entity(i * 5, i * 5 + 2))
    const b = a.map((e) => entity(e.end, e.end + 3)).reverse()
    expect(relaxed(a, b)).toHaveLength(0)
    expect(compare(a, b)).toHaveLength(4000)
    const expanded = b.map((e) => entity(e.start - 1, e.end))
    expect(relaxed(a, expanded)).toHaveLength(2000)
    expect(compare(a, expanded).every((d) => d.kind === 'BOUNDARY_SHIFT')).toBe(true)
  })
  it('嵌套与交叉、高位 Unicode 码点均只渲染一次', () => {
    const text = '🚀地质构造带'
    const seg = segment(text, [entity(1, 5), entity(1, 3), entity(2, 6)])
    expect(seg.map((p) => p.text)).toEqual(['🚀', '地', '质', '构造', '带'])
    expect(seg.map((p) => p.active.length)).toEqual([0, 2, 3, 2, 1])
    expect(seg.map((p) => p.text).join('')).toBe(text)
    expect(segment('甲', [])[0].active).toEqual([])
  })
})
describe('指标与一致性', () => {
  const a = [entity(), entity(2, 4), entity(5, 7, 'B'), entity(8, 9, 'B')]
  const b = [entity(), entity(2, 4, 'A', 'other'), entity(5, 6, 'B'), entity(8, 9, 'C'), entity(9, 10, 'A')]
  const m = evaluate([sample(a, b)], pair)
  it.each([
    [0, 2, 4 / 5 / 3],
    [1, 3, (4 / 5 + 2 / 3) / 3],
    [2, 1, 2 / 5 / 3],
  ])('口径 %i 的 TP、P、R、Micro、Macro', (i, tp, macro) => {
    const s = m.scores[i]
    expect(s.tp).toBe(tp)
    expect(s.precision).toBeCloseTo(tp / 5, 10)
    expect(s.recall).toBeCloseTo(tp / 4, 10)
    expect(s.micro).toBeCloseTo((2 * tp) / 9, 10)
    expect(s.macro).toBeCloseTo(macro, 10)
  })
  it('矩阵正反方向，边界偏移拆成两票', () => {
    expect(m.units).toBe(6)
    expect(m.matrix.get('A')?.get('A')).toBe(2)
    expect(m.matrix.get('B')?.get('C')).toBe(1)
    expect(m.matrix.get('B')?.get('∅')).toBe(1)
    expect(m.matrix.get('∅')?.get('B')).toBe(1)
    expect(m.matrix.get('∅')?.get('A')).toBe(1)
    expect(m.kappa).toBeCloseTo((2 * 6 - 10) / (36 - 10), 10)
  })
  it('手算二分类 Kappa、负一致、退化分母', () => {
    const matrix = (a: number, b: number, c: number, d: number) =>
      new Map([
        [
          'yes',
          new Map([
            ['yes', a],
            ['no', b],
          ]),
        ],
        [
          'no',
          new Map([
            ['yes', c],
            ['no', d],
          ]),
        ],
      ])
    expect(agreement(matrix(20, 5, 10, 15)).kappa).toBeCloseTo(0.4, 10)
    expect(agreement(matrix(0, 5, 5, 0)).kappa).toBe(-1)
    expect(agreement(matrix(5, 0, 0, 5)).kappa).toBe(1)
    expect(agreement(matrix(1, 0, 0, 0)).kappa).toBeNull()
    expect(agreement(new Map()).kappa).toBeNull()
  })
  it('无链接时普通 NER 不给消歧分数，缺失类型按零计分', () => {
    const e = entity(0, 1, 'A', '')
    expect(evaluate([sample([e], [e])], pair).scores.map((s) => s.micro)).toEqual([1, 1, 0])
    expect(evaluate([], pair).scores[0]).toEqual({
      tp: 0,
      gold: 0,
      pred: 0,
      precision: 0,
      recall: 0,
      micro: 0,
      macro: 0,
    })
  })
})
const data = demo()
const cases = data.rows.map((row) => ({
  row,
  diff: compare(row.versions[0]!.entities, row.versions[1]!.entities),
}))
const metrics = evaluate(cases, pair)
describe('示例与筛选', () => {
  it('40 个独立 ID、三版实体偏移、关系、六类错误', () => {
    expect(data.rows.length).toBe(40)
    expect(new Set(data.rows.map((r) => r.id)).size).toBe(40)
    for (const row of data.rows) {
      expect(row.versions.length).toBe(3)
      for (const version of row.versions) {
        expect(version!.relations.length).toBeGreaterThan(0)
        for (const e of version!.entities)
          expect(Array.from(row.text).slice(e.start, e.end).join('')).toBe(e.mention)
      }
    }
    for (const kind of kinds) expect(metrics.counts[kind]).toBeGreaterThan(0)
    expect(metrics.scores.map((s) => s.tp)).toEqual([132, 141, 123])
  })
  it('所有矩阵单元格能筛选出对应样本', () => {
    metrics.matrix.forEach((r, a) =>
      r.forEach((n, b) => {
        const filtered = cases.filter((item) =>
          matches(item, { ...initialFilter, cell: [a, b] }, blank(), pair),
        )
        const count = filtered
          .flatMap((item) => item.diff.flatMap(cells))
          .filter(([l, r]) => l === a && r === b).length
        expect(count).toBe(n)
      }),
    )
  })
  it('置信度、类型、差异必须落在同一项，且支持搜索与未审状态', () => {
    const f = {
      ...initialFilter,
      kind: 'LINK_ERROR',
      confidence: 0.42,
      label: '地区',
      query: 'kg-10006',
    } as const
    expect(matches(cases[0], f, blank(), pair)).toBe(true)
    expect(matches(cases[0], { ...f, label: '资源' }, blank(), pair)).toBe(false)
    expect(matches(cases[0], { ...f, tab: 'pending' }, { decision: 'X', note: '' }, pair)).toBe(false)
  })
})
describe('导出', () => {
  const reviews: Reviews = new Map([
    ['PET-001', { decision: 'X', note: '复核 | <b>\n错链' }],
    ['PET-002', { decision: 'B', note: '选模型' }],
    ['PET-006', { decision: 'A', note: '一致' }],
  ])
  it('Markdown 总表、比例、高亮、转义、跨类聚合且不泄漏未审样本', () => {
    const md = [...markdown(data, cases, pair, reviews, metrics)].join('')
    for (const key of [
      '# 实体标注审核意见汇总',
      'Cohen’s Kappa',
      '84.3%',
      '占错误项',
      '<strong>塔里木盆地</strong>',
      '复核 \\| &lt;b&gt;<br>错链',
      '选模型',
      '一致样本复核',
    ])
      expect(md).toContain(key)
    expect(md.match(/PET-001/g)).toHaveLength(2)
    expect(md).not.toContain('PET-003')
  })
  it('清洗 JSONL 保留决策选中的完整实体和关系，忽略评语', () => {
    const lines = [...jsonl(data, pair, reviews)].map((s) => JSON.parse(s))
    expect(lines.length).toBe(40)
    for (const [i, r] of lines.entries())
      expect(r).toEqual({
        id: data.rows[i].id,
        text: data.rows[i].text,
        ...data.rows[i].versions[i === 1 ? 1 : 0],
      })
  })
  it('整条缺失时保留单侧原文，显式采纳空侧清空标注', () => {
    const row = { ...data.rows[0], versions: [null, data.rows[0].versions[1]] }
    const d: Dataset = { ...data, rows: [row] }
    expect(JSON.parse([...jsonl(d, pair, reviews)][0]).entities.length).toBe(5)
    expect(
      JSON.parse([...jsonl(d, pair, new Map([[row.id, { decision: 'A', note: '' }]]))][0]).entities,
    ).toEqual([])
  })
})
