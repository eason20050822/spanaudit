import { agreement, type Agreement } from './agreement'
import { pending, type History } from './groupEdit'
import type { GroupReview } from './groupReview'

export const causes = {
  IDENTITY_CONFLICT: '身份冲突',
  TEMPORAL_CHANGE: '时间变化',
  SOURCE_INCONSISTENCY: '来源不一致',
  EXTRACTION_ERROR: '抽取错误',
  RELATION_DIRECTION_ERROR: '关系方向错误',
  UNKNOWN: '原因不明',
} as const
export type Cause = keyof typeof causes
export const statusText = { pending: '待审', approved: '已通过', flagged: '存疑' } as const
export type Status = keyof typeof statusText
export interface Mark {
  status: Status
  reason: Cause | ''
  note: string
}
export const emptyMark = (): Mark => ({ status: 'pending', reason: '', note: '' })
export const filters = {
  all: '全部',
  issues: '有冲突',
  disputed: '有争议',
  unresolved: '待裁决',
  pending: '未审',
  edited: '已精修',
  flagged: '存疑',
  approved: '已通过',
} as const
export const sorts = {
  order: '导入顺序',
  risk: '风险分',
  over: '误合并数',
  under: '漏合并数',
  edges: '端点错误数',
} as const
export interface QueueFilter {
  tab: keyof typeof filters
  sort: keyof typeof sorts
  query: string
}
export const startFilter: QueueFilter = { tab: 'all', sort: 'order', query: '' }
export interface BatchRow {
  id: string
  docs: number
  size: number
  over: number
  under: number
  edges: number
  unbound: number
  extra: number
  risk: number
  paired: boolean
  edits: number
  mark: Mark
  pairwise?: number
  b3?: number
  accuracy?: number | null
  dual?: {
    local: Agreement
    stats: import('./agreement').AgreementCounts
    disputed: boolean
    open: number
    strategy: string
    labelErrors: number
  }
}
export type BatchSnapshot = {
  rows: BatchRow[]
  filter: QueueFilter
  agreement?: import('./agreement').Agreement
}
export type MarkPatch = Partial<Mark>
export function checkPatch(patch: MarkPatch) {
  if (patch.status !== undefined && !Object.hasOwn(statusText, patch.status)) throw Error('无效的审核状态')
  if (patch.reason && !Object.hasOwn(causes, patch.reason)) throw Error('无效的冲突原因')
  if (patch.note !== undefined && typeof patch.note !== 'string') throw Error('无效的审核意见')
}
export function afterChange(mark: Mark, history: History, previous: History): Mark {
  if (history === previous || mark.status !== 'approved') return mark
  return { ...mark, status: 'pending' }
}
export function summarize(view: GroupReview, mark: Mark): BatchRow {
  const { current: g, history, alerts, dual } = view
  const m = dual?.plan.metric ?? view.metrics
  const over = m?.overPairs ?? alerts.over.length,
    under = m?.underPairs ?? alerts.under.length
  const unbound = g.clusters.reduce((total, c) => total + pending(g, c).length, 0)
  const edges = m?.relations.errors.length ?? 0
  const extra = m ? m.onlyA + m.onlyB + m.relations.missing.length + m.relations.extra.length : 0
  // A transparent triage heuristic, independent of model suggestions and progress.
  const risk = Math.min(
    100,
    Math.round(
      18 * Math.log2(1 + over) +
        13 * Math.log2(1 + under) +
        11 * Math.log2(1 + edges) +
        8 * Math.log2(1 + extra + unbound + (dual?.plan.tagDisputes.length ?? 0)),
    ),
  )
  return {
    id: g.id,
    docs: g.docs.length,
    size: g.clusters.length,
    over,
    under,
    edges,
    unbound,
    extra,
    risk,
    paired: !!m,
    dual: dual
      ? {
          local: agreement([dual.plan.stats]),
          stats: dual.plan.stats,
          disputed: dual.plan.disputed,
          open: dual.state.open,
          strategy: dual.state.strategy,
          labelErrors: dual.plan.tagDisputes.length,
        }
      : undefined,
    edits: history.past.length,
    mark,
    pairwise: m?.pairwise?.f1,
    b3: m?.b3?.f1,
    accuracy: m?.relations.accuracy,
  }
}
export function progress(rows: BatchRow[]) {
  const totals = { approved: 0, pending: 0, flagged: 0, edited: 0, issues: 0, disputed: 0, unresolved: 0 }
  for (const row of rows) {
    totals[row.mark.status]++
    if (row.edits) totals.edited++
    if (row.risk) totals.issues++
    if (row.dual?.disputed) totals.disputed++
    if (row.dual && row.mark.status !== 'approved') totals.unresolved++
  }
  return totals
}
export function visibleRows(rows: BatchRow[], filter: QueueFilter) {
  const { tab, sort } = filter,
    q = filter.query.trim().toLowerCase()
  const out = rows.filter(
    (r) =>
      (tab === 'all' ||
        (tab === 'issues' && r.risk > 0) ||
        (tab === 'edited' && r.edits > 0) ||
        (tab === 'disputed' && r.dual?.disputed) ||
        (tab === 'unresolved' && r.dual && r.mark.status !== 'approved') ||
        tab === r.mark.status) &&
      (!q || r.id.toLowerCase().includes(q) || r.mark.note.toLowerCase().includes(q)),
  )
  if (sort !== 'order') out.sort((a, b) => b[sort] - a[sort])
  return out
}
export function nextVisible(before: BatchRow[], after: BatchRow[], current: string) {
  if (after.some((row) => row.id === current)) return current
  const at = Math.max(
    0,
    before.findIndex((row) => row.id === current),
  )
  return after[Math.min(at, after.length - 1)]?.id
}
export function ignoreShortcut(e: Pick<KeyboardEvent, 'target' | 'altKey' | 'isComposing'>) {
  return (
    e.isComposing ||
    e.altKey ||
    !!(e.target as Element)?.closest?.('input:not([type=checkbox]),select,textarea,[contenteditable],dialog')
  )
}
