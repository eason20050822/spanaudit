export const kinds = [
  'EXACT',
  'BOUNDARY_SHIFT',
  'TYPE_MISMATCH',
  'LINK_ERROR',
  'FN_MISSED',
  'FP_SPURIOUS',
] as const
export type Kind = (typeof kinds)[number]
export const titles: Record<Kind, string> = {
  EXACT: '完全一致',
  BOUNDARY_SHIFT: '边界偏移',
  TYPE_MISMATCH: '类型错误',
  LINK_ERROR: '链接错误',
  FN_MISSED: '漏标',
  FP_SPURIOUS: '多标',
}
export const EMPTY = '∅'
export interface Entity {
  start: number
  end: number
  mention: string
  label: string
  mention_id?: string
  kb_id?: string
  kb_name?: string
  confidence?: number
}
export interface Version {
  entities: Entity[]
  relations: unknown[]
}
export interface Sample {
  group?: import('./groups').GroupSource
  id: string
  text: string
  versions: (Version | null)[]
  candidates?: string[]
  scope?: string
}
export interface Dataset {
  name: string
  names: string[]
  rows: Sample[]
  demo: boolean
}
export type Pair = [number, number]
export interface Diff {
  kind: Kind
  a?: Entity
  b?: Entity
}
export type Decision = 'A' | 'B' | 'X' | 'R' | ''
export interface Review {
  decision: Decision
  note: string
  resolved?: Version
  originalDecision?: Decision
  risk?: import('./audit').Risk
}
export type Reviews = Map<string, Review>
export type Cell = [string, string]
export interface Filter {
  tab: 'all' | 'issues' | 'pending' | 'flagged' | 'done'
  kind: Kind | ''
  label: string
  confidence: number | null
  query: string
  cell?: Cell
  byRisk?: boolean
}
export const initialFilter: Filter = { tab: 'all', kind: '', label: '', confidence: null, query: '' }
export const percent = (v: number) => (v * 100).toFixed(1) + '%'
export const blank = (): Review => ({ decision: '', note: '' })
export const decisionText = { A: '采纳左侧', B: '采纳右侧', X: '存疑', R: '已精修', '': '未审核' }
export const scores = ['Strict Span', 'Relaxed Overlap', 'Entity Linking'] as const
export const definitions = ['边界和类型均相同', '类型相同且至少重叠一个字符', '边界、类型和非空 KB ID 均相同']
export interface Score {
  tp: number
  gold: number
  pred: number
  precision: number
  recall: number
  micro: number
  macro: number
}
export interface Metrics {
  scores: Score[]
  counts: Record<Kind, number>
  matrix: Map<string, Map<string, number>>
  labels: string[]
  kappa: number | null
  units: number
  total: number
}
export interface Case {
  row: Sample
  diff: Diff[]
}
export function sides({ versions }: Sample, pair: Pair) {
  return pair.map((i) => versions[i]?.entities ?? [])
}
export function selected(row: Sample, pair: Pair, decision: Decision) {
  const [a, b] = pair
  if (decision === 'B') return row.versions[b]
  if (decision === 'A') return row.versions[a]
  return row.versions[a] ?? row.versions[b]
}
