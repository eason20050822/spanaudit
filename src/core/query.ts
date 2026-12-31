import { cells } from './align'
import { type Case, type Filter, type Reviews, type Review, type Pair, type Kind, blank } from './types'
export function matches(item: Case, f: Filter, r: Review, pair: Pair) {
  const { row, diff } = item
  if (
    (f.tab === 'pending' && r.decision) ||
    (f.tab === 'done' && !r.decision) ||
    (f.tab === 'flagged' && r.decision !== 'X')
  )
    return false
  const q = f.query.trim().toLocaleLowerCase()
  if (
    q &&
    ![
      row.id,
      row.text,
      r.note,
      ...pair.flatMap((i) => row.versions[i]?.entities.flatMap((e) => [e.kb_id, e.kb_name, e.label]) ?? []),
    ].some((v) => v?.toLocaleLowerCase().includes(q))
  )
    return false
  if (f.tab === 'issues' && !diff.some((d) => d.kind !== 'EXACT')) return false
  if (!f.kind && !f.label && !f.cell && f.confidence === null) return true
  if (pair[1] === -1)
    return !!row.versions[0]?.entities.some(
      (e) =>
        (!f.label || e.label === f.label) &&
        (f.confidence === null || (e.confidence !== undefined && e.confidence <= f.confidence)),
    )
  return diff.some((d) => {
    if (f.kind && f.kind !== d.kind) return false
    if (f.cell && !cells(d).some(([a, b]) => f.cell![0] === a && f.cell![1] === b)) return false
    if (f.label && d.a?.label !== f.label && d.b?.label !== f.label) return false
    if (
      f.confidence !== null &&
      ![d.a, d.b].some((e) => e?.confidence !== undefined && e.confidence <= f.confidence!)
    )
      return false
    return true
  })
}
export function summary(item: Case, reviews: Reviews) {
  const errors = [...new Set(item.diff.map((d) => d.kind).filter((k) => k !== 'EXACT'))] as Kind[]
  const r = reviews.get(item.row.id) ?? blank()
  return {
    id: item.row.id,
    text: item.row.text.slice(0, 130),
    errors,
    risk: r.risk?.score,
    decision: r.decision,
    note: !!r.note,
  }
}
