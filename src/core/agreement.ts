import { record, str, recordsOf, strings, type Raw } from './groups'
import type { ClusterMetrics } from './clusterMetrics'

export type Reviewer = { note: string; status: string; labels: Map<string, string> }
export type DualInput = { a: Raw; b: Raw; first: Reviewer; second: Reviewer }
type LabelPair = { unit: string; a: string; b: string }
export interface AgreementCounts {
  tp: number
  gold: number
  pred: number
  shared: number
  onlyA: number
  onlyB: number
  b3p: number
  b3r: number
  correct: number
  aligned: number
  missing: number
  extra: number
  labels: LabelPair[]
}

// A missing response is not an UNKNOWN vote. Only explicit labels are compared.
export function reviewer(raw: Raw, metadata?: Raw): Reviewer {
  const data = metadata ?? record(raw.review ?? raw.annotation)
  const labels = new Map<string, string>()
  const group = str(
    data.reason ??
      data.conflict_reason ??
      data.conflict_type ??
      raw.conflict_reason ??
      raw.conflict_type ??
      raw.reason ??
      raw.reason_label,
  ).trim()
  if (group) labels.set('group', group)
  const tags = data.conflict_labels ?? raw.conflict_labels
  for (const [unit, reason] of Object.entries(record(tags))) {
    if (unit && str(reason).trim()) labels.set('cluster:' + unit, str(reason).trim())
  }
  for (const item of recordsOf(tags)) {
    const unit = str(item.unit_id ?? item.entity_id)
    const label = str(item.reason ?? item.label)
    if (unit && label) labels.set('cluster:' + unit, label)
  }
  // Edit sources denote the pre-edit G0 cluster. Last explicit vote wins per source.
  for (const edit of recordsOf(data.edits)) {
    if (edit.kind === 'split' && str(edit.source) && str(edit.reason)) {
      labels.set('cluster:' + str(edit.source), str(edit.reason))
    } else if (edit.kind === 'merge' && str(edit.reason)) {
      for (const source of strings(edit.ids)) labels.set('cluster:' + source, str(edit.reason))
    }
  }
  return { note: str(data.note ?? raw.review_note), status: str(data.status ?? raw.review_status), labels }
}
export function labelPairs(first: Reviewer, second: Reviewer) {
  const keys = new Set([...first.labels.keys(), ...second.labels.keys()])
  return Array.from(keys, (unit) => ({
    unit,
    a: first.labels.get(unit) ?? '',
    b: second.labels.get(unit) ?? '',
  }))
}
export function countsOf(metric: ClusterMetrics, first?: Reviewer, second?: Reviewer): AgreementCounts {
  const rel = metric.relations
  return {
    tp: metric.tp,
    gold: metric.reference,
    pred: metric.positive,
    shared: metric.shared,
    onlyA: metric.onlyA,
    onlyB: metric.onlyB,
    b3p: (metric.b3?.precision ?? 0) * metric.shared,
    b3r: (metric.b3?.recall ?? 0) * metric.shared,
    correct: rel.aligned.length - rel.errors.length,
    aligned: rel.aligned.length,
    missing: rel.missing.length,
    extra: rel.extra.length,
    labels: first && second ? labelPairs(first, second) : [],
  }
}
export function kappa(labels: LabelPair[]) {
  const left = new Map<string, number>(),
    right = new Map<string, number>()
  let same = 0,
    n = 0
  for (const { a, b } of labels) {
    if (!a || !b) continue
    n++
    if (a === b) same++
    left.set(a, (left.get(a) ?? 0) + 1)
    right.set(b, (right.get(b) ?? 0) + 1)
  }
  let chance = 0
  for (const [k, a] of left) chance += a * (right.get(k) ?? 0)
  return {
    n,
    same,
    missing: labels.length - n,
    value: n >= 2 && chance !== n * n ? (same * n - chance) / (n * n - chance) : null,
  }
}
function pr(precision: number, recall: number) {
  return { precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 }
}
// No cross-group mention pairs. Sum within-group pair counts and B³ contributions.
export function agreement(rows: AgreementCounts[]) {
  const sum = (k: Exclude<keyof AgreementCounts, 'labels'>) => rows.reduce((s, r) => s + r[k], 0)
  const tp = sum('tp'),
    gold = sum('gold'),
    pred = sum('pred'),
    n = sum('shared'),
    empty = Number(!pred && !gold)
  const aligned = sum('aligned'),
    correct = sum('correct'),
    labels = rows.flatMap((r) => r.labels)
  return {
    groups: rows.length,
    shared: n,
    onlyA: sum('onlyA'),
    onlyB: sum('onlyB'),
    over: pred - tp,
    under: gold - tp,
    pairwise: n ? pr(pred ? tp / pred : empty, gold ? tp / gold : empty) : null,
    b3: n ? pr(sum('b3p') / n, sum('b3r') / n) : null,
    aligned,
    correct,
    missing: sum('missing'),
    extra: sum('extra'),
    accuracy: aligned ? correct / aligned : null,
    reasons: kappa(labels),
    groupReasons: kappa(labels.filter((l) => l.unit === 'group')),
    clusterReasons: kappa(labels.filter((l) => l.unit !== 'group')),
  }
}
export type Agreement = ReturnType<typeof agreement>
