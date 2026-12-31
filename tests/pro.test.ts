import { describe, it, expect } from 'vitest'
import { demo } from '../src/core/demo'
import { compare } from '../src/core/align'
import { evaluate } from '../src/core/metrics'
import { graph } from '../src/core/relations'
import { resolve, revise, basis } from '../src/core/resolve'
import { jsonl } from '../src/core/export'
import { template } from '../src/core/presets'
import { preview, readDataset } from '../src/core/import'
import { type Case, type Sample, blank, type Pair } from '../src/core/types'

const data = demo()
const pair: Pair = [0, 1]
const cases: Case[] = data.rows.map((row) => ({
  row,
  diff: compare(row.versions[0]!.entities, row.versions[1]!.entities),
}))
const row = data.rows[0]
const source = row.versions[0]!
const metrics = evaluate(cases, pair)
async function load(obj: unknown) {
  const file = new File([JSON.stringify(obj)], 'input.jsonl')
  const { map: inferred, base, keys } = await preview(file)
  // Explicit single-document KG mode remains available for legacy grouped records.
  const map = inferred.preset === 'group' ? template('kg', base, keys) : inferred
  const data = await readDataset([file], [map])
  return { map, data, s: data.rows[0] }
}
describe('精修与原始评测隔离', () => {
  it('还原精修版保留此前的 B 决策和审核意见', () => {
    const prev = { decision: 'B' as const, note: '保留备注' }
    const after = resolve(resolve(prev, source), source)
    expect(resolve(after, undefined)).toEqual(prev)
  })
  it('码点偏移支持表情和重叠，人工版本不保留模型置信度', () => {
    const v = revise('🚀海上油田', { entities: [], relations: [] }, -1, { start: 1, end: 5, label: '资源' })
    const nested = revise('🚀海上油田', v, -1, { start: 3, end: 5, label: '地点' })
    expect(nested.entities.map((s) => s.mention)).toEqual(['海上油田', '油田'])
    expect(v.entities).toHaveLength(1)
    const b = row.versions[1]!
    expect(revise(row.text, b, 0, { ...b.entities[0], kb_id: 'new' }).entities[0].confidence).toBeUndefined()
  })
  it('拒绝越界、重复、未分类内容和空白', () => {
    for (const draft of [{ start: -1 }, { end: 10000 }, { label: '' }, { label: '∅' }, {}]) {
      expect(() => revise(row.text, source, -1, { ...source.entities[0], ...draft })).toThrow()
    }
    expect(() => revise(' ', { entities: [], relations: [] }, -1, { label: 't', start: 0, end: 1 })).toThrow()
  })
  it('错链修正、删除孤立关系、导出优先，F1 / Kappa 原值不变', () => {
    const copy = structuredClone(row)
    const edited = revise(row.text, source, 0, { ...source.entities[0], kb_id: 'corrected' })
    expect(edited.relations[0]).toMatchObject({ head: 'corrected' })
    const next = revise(row.text, edited, 3)
    expect(next.relations.length).toBe(edited.relations.length - 1)
    const review = resolve({ ...blank(), decision: 'X' }, next)
    expect(review.decision).toBe('X')
    const exported = JSON.parse([...jsonl(data, pair, new Map([[row.id, review]]))][0])
    expect(exported.entities[0].kb_id).toBe('corrected')
    expect(exported.entities.length).toBe(4)
    expect(exported.relations).toEqual(next.relations)
    expect(basis(row, pair, { ...review, decision: 'B' })).toBe(next)
    expect(row).toEqual(copy)
    expect(evaluate(cases, pair)).toEqual(metrics)
    expect(metrics.kappa).toBeCloseTo(0.7315, 4)
  })
  it('共享 KB 的两次提及仅修改有明确指向的边，其他关系不丢失', () => {
    const e = { ...source.entities[0], mention_id: 'm1' }
    const version = {
      entities: [e, { ...e, mention_id: 'm2' }],
      relations: [
        { head_entity_id: e.kb_id, head_mention_id: 'm1', predicate: 'r', tail_entity_id: 't' },
        { head_entity_id: e.kb_id, head_mention_id: 'm2', predicate: 'r', tail_entity_id: 't' },
        [e.kb_id, 'other', 't'],
        { custom: 'raw' },
      ],
    }
    const v = revise(row.text, version, 0, { ...e, kb_id: 'fix' })
    expect(v.relations[0]).toMatchObject({ head_entity_id: 'fix' })
    expect(v.relations.slice(1)).toEqual(version.relations.slice(1))
  })
})
describe('三元组子图与证据', () => {
  it('在本条区分双侧和错链节点，在跨样本模式按 KB 邻接扩展', () => {
    const g = graph(cases, pair, row.id, false)
    expect(g.links.map((l) => l.side).sort()).toEqual(['A', 'B', 'both', 'both', 'both'])
    expect(g.nodes.filter((n) => n.error)).toHaveLength(2)
    expect(g.links.find((l) => l.side === 'A')!.support[0].text).toBe(row.text)
    const cross = graph(cases, pair, row.id, true)
    expect(cross.samples).toBeGreaterThan(1)
    expect(cross.links.flatMap((l) => l.support.map((s) => s.rowId))).toContain('PET-017')
  })
  it('方向、谓词和样本隔离，明确证据优先并拒绝捏造', () => {
    const sample: Sample = {
      id: 'x',
      text: '第一句。甲在乙。额外证据。',
      versions: [
        {
          entities: [],
          relations: [
            ['甲', '位于', '乙'],
            ['甲', '参观', '乙'],
            ['id1', 'r', 'id2'],
          ],
        },
        {
          entities: [],
          relations: [
            { subject: '乙', predicate: '位于', object: '甲' },
            { source: '甲', target: '乙', type: '参观', evidence: '额外证据。' },
          ],
        },
      ],
    }
    const g = graph([{ row: sample, diff: [] }], pair, 'x', false)
    expect(g.links.filter((l) => l.side === 'both')).toHaveLength(1)
    expect(g.links[0].support[0]).toMatchObject({ start: 4, end: 8, text: '甲在乙。' })
    expect(g.links[1].support.some((s) => s.text === '额外证据。')).toBe(true)
    expect(g.links[2].support[0].located).toBe(false)
  })
})
describe('科研预设', () => {
  it('ZESHEL 词序号闭区间、重复提及、Top-1、空候选', async () => {
    const input = {
      sample_id: 'x',
      mention_id: 'm',
      mention: { text: 'New York', start: 4, end: 5 },
      context: { full: '🚆 New York and New York', left: '🚆 New York and', right: '' },
      gold_entity_id: 'g',
      world: 'World',
      candidates: [
        { entity_id: 'b', retrieval_rank: 2 },
        { entity_id: 'c', retrieval_rank: 1 },
      ],
    }
    const { map, s, data } = await load(input)
    expect(map.preset).toBe('zeshel')
    expect(data.names).toEqual(['Gold', '检索 Top-1'])
    expect(s.versions[0]?.entities[0]).toMatchObject({ start: 15, end: 23, kb_id: 'g', mention: 'New York' })
    expect(s.versions[1]?.entities[0].kb_id).toBe('c')
    expect(s.candidates).toEqual(['c', 'b'])
    expect((await load({ ...input, candidates: [] })).s.versions[1]?.entities).toEqual([])
  })
  it('可用显式预测覆盖 Top-1，左右上下文重建保留语言', async () => {
    const { s, data } = await load({
      mention_id: 'm',
      mention: 'Öl',
      context_left: 'Das',
      context_right: 'ist teuer.',
      label_id: 7,
      predicted_entity_id: 'a',
      candidates: ['b', 'a'],
    })
    expect(s.text).toBe('Das Öl ist teuer.')
    expect(data.names).toEqual(['Gold', 'Pred'])
    expect(s.versions[1]?.entities[0]).toMatchObject({ kb_id: 'a', start: 4, end: 6 })
  })
  it('多语言标注组按文档拆分并使用提及和证据还原三元组', async () => {
    const { map, s, data } = await load({
      group_id: 'G',
      documents: [
        { doc_id: 'es', text: 'A y B.' },
        { doc_id: 'en', text: 'A.' },
      ],
      proposed_reference: {
        entities: [{ entity_id: 'e1', provisional_label: 'Abstract' }],
        mentions: [
          {
            doc_id: 'es',
            mention_id: 'm1',
            surface: 'A',
            start: 0,
            end: 1,
            entity_id: 'e1',
            entity_type: 'name',
          },
          {
            doc_id: 'es',
            mention_id: 'm2',
            surface: 'B',
            start: 4,
            end: 5,
            entity_id: 'e2',
            entity_type: 'name',
          },
        ],
        relations: [
          {
            doc_id: 'es',
            head_entity_id: 'e1',
            tail_entity_id: 'e2',
            predicate: 'R',
            evidence: [{ start: 0, end: 6, text: 'A y B.' }],
          },
        ],
      },
    })
    expect(map.preset).toBe('kg')
    expect(data.rows.length).toBe(2)
    expect(s.versions[0]?.entities[0]).toMatchObject({ kb_name: 'Abstract', mention_id: 'm1' })
    expect(graph([{ row: s, diff: [] }], [0, -1], s.id, false).links[0].support[0].text).toBe('A y B.')
  })
  it('model_input 节点与证据映射', async () => {
    const { s } = await load({
      sample_id: 'S',
      documents: [{ id: 'd', text: 'A B', sentences: [{ id: 's', start: 0, end: 3 }] }],
      mentions: [
        { document: 'd', id: 'a', text: 'A', start: 0, end: 1 },
        { document: 'd', id: 'b', text: 'B', start: 2, end: 3 },
      ],
      graph: {
        nodes: [
          { id: 'n1', label: 'a' },
          { id: 'n2', label: 'b' },
        ],
        triples: [{ head: 'n1', tail: 'n2', relation: 'r', id: 'edge' }],
      },
      evidence: {
        node_mentions: { n1: ['a'], n2: ['b'] },
        relations: {
          edge: { head_mention: 'a', tail_mention: 'b', sentences: [{ document: 'd', sentence: 's' }] },
        },
      },
    })
    expect(s.versions[0]!.entities.map((e) => e.kb_id)).toEqual(['n1', 'n2'])
    expect(s.versions[0]!.relations[0]).toMatchObject({ head_mention_id: 'a', tail_mention_id: 'b' })
  })
})
