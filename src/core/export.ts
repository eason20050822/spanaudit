import { segment } from './align'
import {
  type Dataset,
  type Case,
  type Diff,
  type Metrics,
  type Entity,
  type Pair,
  type Reviews,
  type Kind,
  blank,
  percent,
  kinds,
  selected,
  titles,
  decisionText,
  scores,
  definitions,
} from './types'

export function* jsonl(dataset: Dataset, pair: Pair, reviews: Reviews) {
  for (const row of dataset.rows) {
    const review = reviews.get(row.id)
    const version = review?.resolved ?? selected(row, pair, review?.decision || '')
    yield (
      JSON.stringify({
        id: row.id,
        text: row.text,
        entities: version?.entities ?? [],
        relations: version?.relations ?? [],
      }) + '\n'
    )
  }
}
function esc(v: string) {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\|\x60*_[\]~])/g, '\\$1')
    .replace(/\r?\n/g, '<br>')
}
function describe(e?: Entity) {
  return e
    ? esc(
        e.mention +
          ' · ' +
          e.label +
          ' · ' +
          (e.kb_id || '无 ID') +
          (e.kb_name ? ' / ' + e.kb_name : '') +
          ' [' +
          e.start +
          ', ' +
          e.end +
          ')',
      )
    : '—'
}
function highlight(text: string, diffs: Diff[]) {
  const marks = diffs.flatMap((d) => [d.a, d.b]).filter((s): s is Entity => !!s)
  return segment(text, marks)
    .map((s) => (s.active.length ? '<strong>' + esc(s.text) + '</strong>' : esc(s.text)))
    .join('')
}
export function* markdown(data: Dataset, cases: Case[], pair: Pair, reviews: Reviews, m: Metrics) {
  const single = data.names.length === 1
  const [a, b] = pair.map((i) => data.names[i])
  const groups = new Map<Kind | 'SINGLE' | 'NOTE', string[]>()
  let reviewed = 0,
    flagged = 0,
    notes = 0
  for (const { row, diff } of cases) {
    const review = reviews.get(row.id) ?? blank()
    if (!review.decision && !review.note.trim()) continue
    if (review.decision) reviewed++
    if (review.decision === 'X') flagged++
    if (review.note.trim()) notes++
    const issues = diff.filter((d) => d.kind !== 'EXACT')
    const byKind = new Set<Kind | 'SINGLE' | 'NOTE'>(issues.map((d) => d.kind))
    if (!byKind.size) byKind.add(single ? 'SINGLE' : 'NOTE')
    for (const k of byKind) {
      const ds = issues.filter((d) => d.kind === k)
      const snippet = highlight(
        row.text,
        ds.length ? ds : single ? (row.versions[0]?.entities ?? []).map((a) => ({ a, kind: 'EXACT' })) : diff,
      )
      const list = (side: 'a' | 'b') => ds.map((d) => describe(d[side])).join('<br>') || '—'
      const record = [
        esc(row.id),
        snippet,
        list('a'),
        list('b'),
        decisionText[review.decision] +
          (review.resolved ? '<br>Resolved Gold · ' + review.resolved.entities.length + ' 个实体' : ''),
        esc(review.note) || '—',
      ]
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k)!.push('| ' + record.join(' | ') + ' |\n')
    }
  }
  yield '# 实体标注审核意见汇总\n\n'
  yield '**数据集**　' + esc(data.name) + '　·　' + esc(a) + (single ? '' : ' → ' + esc(b)) + '\n\n'
  yield (
    '共 ' +
    cases.length +
    ' 条，已审 ' +
    reviewed +
    ' 条，其中存疑 ' +
    flagged +
    ' 条，有评语 ' +
    notes +
    ' 条。\n\n'
  )
  if (!single) {
    yield '## 整体指标\n\n| 评测口径 | TP | Precision | Recall | Micro-F1 | Macro-F1 |\n|:--|--:|--:|--:|--:|--:|\n'
    for (const [i, s] of m.scores.entries())
      yield (
        '| ' +
        scores[i] +
        ' | ' +
        s.tp +
        ' | ' +
        [s.precision, s.recall, s.micro, s.macro].map(percent).join(' | ') +
        ' |\n'
      )
    yield (
      '\n左侧实体 ' +
      m.scores[0].gold +
      ' 个，右侧实体 ' +
      m.scores[0].pred +
      ' 个。Cohen’s Kappa 为 ' +
      (m.kappa?.toFixed(4) ?? '未定义') +
      '（' +
      m.units +
      ' 个对齐区间）。\n\n'
    )
    yield (
      '按完整原始版本评测，审核决策仅用于清洗。三项口径分别要求' +
      definitions.join('、') +
      '。每个实体最多匹配一次。宏平均按两侧类型并集等权计算。Kappa 按精确区间对齐，缺失票记为 ∅。\n\n'
    )
    yield '## 差异分布\n\n| 归因 | 数量 | 占全部对齐项 | 占错误项 |\n|:--|--:|--:|--:|\n'
    for (const k of kinds) {
      const v = m.counts[k]
      yield (
        '| ' +
        titles[k] +
        ' (' +
        k +
        ') | ' +
        v +
        ' | ' +
        percent(v / (m.total || 1)) +
        ' | ' +
        (k === 'EXACT' ? '—' : percent(v / (m.total - m.counts.EXACT || 1))) +
        ' |\n'
      )
    }
  } else yield '单文件质检，无对照版本，未计算跨版本指标。\n'
  yield '\n## 审核记录与典型案例\n\n'
  if (!groups.size) yield '尚无审核决策或评语。\n'
  else yield '同一条样本可能有多类差异。加粗部分为相关提及，偏移按 Unicode 码点计算，左闭右开。\n\n'
  for (const [k, entries] of groups) {
    const title = k === 'SINGLE' ? '单文件质检' : k === 'NOTE' ? '一致样本复核' : titles[k] + ' · ' + k
    yield '### ' + title + '（' + entries.length + ' 条）\n\n'
    yield '| 样本 | 原句 | 左侧标注 | 右侧标注 | 审核决策 | 人工评语 |\n|:--|:--|:--|:--|:--|:--|\n'
    yield* entries
    yield '\n'
  }
}
