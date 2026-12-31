import { agreement, type Agreement } from './agreement'
import { archive, mdCell, numberText, scores, table, type ExportItem } from './batchExport'
import { progress, statusText, causes } from './batch'

export function agreementReports(items: ExportItem[], all: Agreement) {
  const rows = items.map((i) => i.row),
    totals = progress(rows)
  const pct = (n: number | null | undefined) => numberText(n)
  const tex = (n?: number | null) => (n == null ? '--' : numberText(n))
  const main = scores(all, 'Inter-annotator agreement before adjudication')
  const summary = [
    '# 双审一致性报告',
    '',
    '原始双审结果，A 为参照侧，B 为比较侧。裁决不会回写一致性分数。',
    '',
    '共 ' +
      rows.length +
      ' 组，争议 ' +
      totals.disputed +
      ' 组，已通过 ' +
      totals.approved +
      ' 组，待审 ' +
      totals.pending +
      ' 组，存疑 ' +
      totals.flagged +
      ' 组。',
    '',
    ...main.markdown,
    '- 提及对齐 ' +
      all.shared +
      ' 个。A 独有 ' +
      all.onlyA +
      '，B 独有 ' +
      all.onlyB +
      '。同簇对只在各组内计数，B³ 按对齐提及数加权。',
    '- 关系端点一致率 ' +
      pct(all.accuracy) +
      '，双端一致 ' +
      all.correct +
      ' / ' +
      all.aligned +
      '。A 独有 ' +
      all.missing +
      '，B 独有 ' +
      all.extra +
      '。',
    '- 冲突标签 Cohen’s κ ' +
      pct(all.reasons.value) +
      '，一致 ' +
      all.reasons.same +
      ' / ' +
      all.reasons.n +
      '，单侧缺失 ' +
      all.reasons.missing +
      '。组级标签 κ ' +
      pct(all.groupReasons.value) +
      '，簇级标签 κ ' +
      pct(all.clusterReasons.value) +
      '。',
    '- 只计同组、同一标注单元的成对标签。修订包仅计组级与 G0 原有实体簇上的标签。显式 UNKNOWN 计为一类，未填标签不参与。少于两个配对单元或期望一致率为 1 时，κ 不可估计。',
    '',
    '## 各组与裁决意见',
    '',
    '| 组 | Pairwise F1 | B³ F1 | 端点一致率 | 原因 κ | 标签对 | 争议 | 方案 | 状态 | 裁决原因 | 意见 |',
    '|---|---:|---:|---:|---:|---:|---|---|---|---|---|',
    ...rows.map((r) => {
      const d = r.dual!,
        s = agreement([d.stats])
      return (
        '| ' +
        [
          mdCell(r.id),
          pct(s.pairwise?.f1),
          pct(s.b3?.f1),
          pct(s.accuracy),
          pct(s.reasons.value),
          s.reasons.n,
          d.disputed ? '有' : '无',
          d.strategy,
          statusText[r.mark.status],
          r.mark.reason ? causes[r.mark.reason] : '—',
          mdCell(r.mark.note),
        ].join(' | ') +
        ' |'
      )
    }),
    '',
  ].join('\n')
  const latex =
    main.latex +
    '\n' +
    table(
      'Endpoint and cause-label agreement',
      ['Measure', 'Units', 'Agreement', 'Kappa'],
      [
        ['Endpoints', String(all.aligned), tex(all.accuracy), '--'],
        ...[all.reasons, all.groupReasons, all.clusterReasons].map((m, i) => [
          ['Cause labels', 'Groups', 'Clusters'][i],
          String(m.n),
          tex(m.n ? m.same / m.n : null),
          tex(m.value),
        ]),
      ],
    ) +
    '\n' +
    table(
      'Review progress',
      ['Groups', 'Disputed', 'Approved', 'Pending', 'Flagged'],
      [[rows.length, totals.disputed, totals.approved, totals.pending, totals.flagged].map(String)],
    )
  return { summary, latex }
}
export function agreementZip(items: ExportItem[], all: Agreement, includeGold = false) {
  const { summary, latex } = agreementReports(items, all)
  const decisions = items.map(({ row, edits, plan }) => ({
    id: row.id,
    review: row.mark,
    edits,
    comparison: row.dual,
    // The operation log references local unit IDs. Keep their original scope,
    // without duplicating the source text of any of the three versions.
    units: plan?.units,
    reviewers: plan?.reviewers.map(({ note, status }, index) => ({ side: index ? 'B' : 'A', status, note })),
  }))
  return archive({
    ...(includeGold
      ? {
          'Adjudicated Gold.json': JSON.stringify(
            items.map((i) => i.graph),
            null,
            2,
          ),
        }
      : {}),
    'agreement.md': summary,
    'agreement.tex': latex,
    'decisions.json': JSON.stringify(
      { format: 'spanaudit.adjudication/3', agreement: all, decisions },
      null,
      2,
    ),
  })
}
