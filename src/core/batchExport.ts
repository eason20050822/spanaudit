import { strToU8, zipSync } from 'fflate'
import { causes, progress, statusText, type BatchRow } from './batch'
import type { GroupEdit } from './groupEdit'
import type { Raw } from './groups'

export interface ExportItem {
  row: BatchRow
  graph: Raw
  edits: GroupEdit[]
}
export const numberText = (v?: number | null) => (v == null ? '—' : v.toFixed(4))
export const mdCell = (v: string) =>
  v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\|\x60*_[\]~]/g, '\\$&')
    .replace(/[\r\n]+/g, '<br>')
const slash = '\\'
export const texCell = (v: string) =>
  v
    .replace(
      /[\\{}$&#%_^~]/gu,
      (c) => slash + ({ '\\': 'textbackslash{}', '^': 'textasciicircum{}', '~': 'textasciitilde{}' }[c] ?? c),
    )
    .replace(/[\r\n]+/g, ' ')
export function archive(entries: Record<string, string>) {
  const files = Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, strToU8(text)]))
  const payload = zipSync(files, { level: 4 })
  return new Blob([new Uint8Array(payload)], { type: 'application/zip' })
}
export function table(caption: string, head: string[], rows: string[][]) {
  const line = (cells: string[]) => cells.map(texCell).join(' & ') + ' ' + slash + slash
  return [
    '% Requires booktabs',
    '\\begin{table}[htbp]',
    '\\centering',
    '\\caption{' + texCell(caption) + '}',
    '\\begin{tabular}{l' + 'r'.repeat(head.length - 1) + '}',
    '\\toprule',
    line(head),
    '\\midrule',
    ...rows.map(line),
    '\\bottomrule',
    '\\end{tabular}',
    '\\end{table}',
    '',
  ].join('\n')
}
export function batchReport(rows: BatchRow[]) {
  const t = progress(rows),
    paired = rows[0].paired
  const sum = (key: 'over' | 'under' | 'edges' | 'unbound' | 'extra') => rows.reduce((s, r) => s + r[key], 0)
  const title = paired ? '误合并对 | 漏合并对' : '疑似误合并簇 | 疑似漏合并簇'
  const summary = [
    '# 多文档图谱审核统计',
    '',
    '共 ' +
      rows.length +
      ' 组，已通过 ' +
      t.approved +
      '，待审 ' +
      t.pending +
      '，存疑 ' +
      t.flagged +
      '。精修过的组有 ' +
      t.edited +
      ' 个，单独计数。',
    '',
    paired ? '按参照图与精修结果逐组计算，空值不作零分。' : '单图风险仅供复核，未提供参照图时不计算一致性。',
    '',
    '| 组 | 状态 | 精修次数 | ' +
      title +
      ' | 端点错误 | 待核端点 | 风险分 | Pairwise F1 | B³ F1 | 端点准确率 | 冲突原因 | 意见 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|',
    ...rows.map(
      (r) =>
        '| ' +
        [
          mdCell(r.id),
          statusText[r.mark.status],
          r.edits,
          r.over,
          r.under,
          paired ? r.edges : '—',
          r.unbound,
          r.risk,
          numberText(r.pairwise),
          numberText(r.b3),
          numberText(r.accuracy),
          r.mark.reason ? causes[r.mark.reason] : '未标注',
          mdCell(r.mark.note),
        ].join(' | ') +
        ' |',
    ),
    '',
    '已通过、待审和存疑互斥。待核端点指缺少有效提及绑定的关系端点。风险分用于安排复核顺序。',
    '',
  ].join('\n')
  const tex =
    table(
      'Group review status',
      ['Groups', 'Approved', 'Pending', 'Flagged', 'Edited', 'With risks'],
      [[rows.length, t.approved, t.pending, t.flagged, t.edited, t.issues].map(String)],
    ) +
    '\n' +
    table(
      paired ? 'Errors against the reference' : 'Single-graph risk flags',
      [
        'Groups',
        paired ? 'Over-merged pairs' : 'Over-merge flags',
        paired ? 'Missed pairs' : 'Missed-merge flags',
        'Wrong edges',
        'Unbound',
      ],
      [
        [
          String(rows.length),
          String(sum('over')),
          String(sum('under')),
          paired ? String(sum('edges')) : '--',
          String(sum('unbound')),
        ],
      ],
    )
  return { summary, tex }
}
// The hand-off contains only this reviewer's output, never the comparison reference.
export function handoff(items: ExportItem[]) {
  return JSON.stringify(
    {
      format: 'spanaudit.review/3',
      groups: items.map((i) => i.graph),
      reviews: items.map(({ row, edits }) => ({ id: row.id, ...row.mark, edits })),
    },
    null,
    2,
  )
}
export function batchZip(items: ExportItem[]) {
  const { summary, tex } = batchReport(items.map((i) => i.row))
  return archive({ 'review.json': handoff(items), 'summary.md': summary, 'summary.tex': tex })
}
