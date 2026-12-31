import type { Dataset } from './types'
import type { Raw } from './groups'
// Original, fictional example. Each mention occurs exactly once in its document.
export function groupDemo(): Dataset {
  const id = 'DEMO-01'
  const docs = [
    ['海上观测', '林舟在云川研究院负责潮汐阵列的标定，首轮试验已在近岸完成。'],
    ['剧场通讯', '林舟为白帆剧团创作了舞台剧《晚风》，周末将在小剧场首演。'],
    ['设备简讯', '云研院公布了潮汐阵列的测量结果。该院将于下月开放数据。'],
  ].map(([title, text], i) => ({
    title,
    text,
    id: 'D0' + (i + 1),
    sentences: [{ id: 's1', start: 0, end: text.length }],
  }))
  const entries: [number, string, number, number][] = [
    [0, '林舟', 1, 1],
    [0, '云川研究院', 3, 2],
    [0, '潮汐阵列', 4, 3],
    [1, '林舟', 2, 1],
    [1, '白帆剧团', 5, 4],
    [1, '《晚风》', 6, 5],
    [2, '云研院', 3, 6],
    [2, '潮汐阵列', 4, 3],
    [2, '该院', 3, 6],
  ]
  const mentions = entries.map(([d, text], i) => {
    const start = docs[d].text.indexOf(text)
    return { id: 'm' + (i + 1), text, document: docs[d].id, start, end: start + text.length, sentence: 's1' }
  })
  const b = (i: number) => 'N0' + entries[i][3],
    a = (i: number) => 'E0' + entries[i][2]
  const links: [number, string, number][] = [
    [0, '任职于', 1],
    [0, '标定', 2],
    [3, '合作', 4],
    [3, '创作', 5],
    [4, '上演', 5],
    [6, '公布结果', 7],
    [8, '开放数据', 7],
  ]
  const triples = links.map(([h, relation, t], i) => ({
    id: 'r' + (i + 1),
    head: b(h),
    relation,
    tail: b(t),
  }))
  const nodes = ['林舟', '云川研究院', '潮汐阵列', '白帆剧团', '《晚风》', '云研院'].map((label, i) => ({
    id: 'N0' + (i + 1),
    label,
  }))
  const original: Raw = {
    sample_id: id,
    documents: docs,
    mentions,
    graph: { nodes, triples },
    evidence: {
      node_mentions: Object.fromEntries(
        nodes.map((n) => [n.id, mentions.filter((_, i) => b(i) === n.id).map((m) => m.id)]),
      ),
      relations: Object.fromEntries(
        links.map(([h, , t], i) => [
          triples[i].id,
          {
            head_mention: mentions[h].id,
            tail_mention: mentions[t].id,
            sentences: [{ document: mentions[h].document, sentence: 's1' }],
          },
        ]),
      ),
    },
  }
  const reference: Raw = {
    group_id: id,
    documents: docs.map((d) => ({ doc_id: d.id, text: d.text, title: d.title })),
    proposed_reference: {
      entities: ['林舟 · 研究员', '林舟 · 编剧', '云川研究院', '潮汐阵列', '白帆剧团', '《晚风》'].map(
        (provisional_label, i) => {
          const entity_id = 'E0' + (i + 1)
          return {
            entity_id,
            provisional_label,
            mention_ids: mentions.filter((_, j) => a(j) === entity_id).map((m) => 'a' + m.id),
          }
        },
      ),
      mentions: mentions.map((m, i) => ({
        doc_id: m.document,
        mention_id: 'a' + m.id,
        start: m.start,
        end: m.end,
        surface: m.text,
        entity_id: a(i),
      })),
      relations: links.map(([h, predicate, t], i) => ({
        relation_id: 'a' + i,
        doc_id: mentions[h].document,
        head_mention_id: 'a' + mentions[h].id,
        tail_mention_id: 'a' + mentions[t].id,
        head_entity_id: a(h),
        tail_entity_id: a(t),
        predicate,
        evidence: [{ start: 0, end: docs[entries[h][0]].text.length, text: docs[entries[h][0]].text }],
      })),
    },
  }
  return {
    demo: true,
    name: '多文档同名混淆演示',
    names: ['金标', '错误图'],
    rows: [{ id, text: '', versions: [], group: { reference, original } }],
  }
}
