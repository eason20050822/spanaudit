import type { BatchSnapshot, BatchRow } from './core/batch'
import type { BatchAction, DownloadMode } from './core/batchSession'
import type { AuditConfig, Progress } from './core/audit'
import type { Graph } from './core/relations'
import type { Filter, Pair, Metrics, Case, Review } from './core/types'
import type { Mapping, Preview } from './core/import'
import type { summary } from './core/query'

export type Source = 'demo' | 'file' | 'group' | 'batch' | 'dual'
export interface Info {
  groups?: string[]
  batch?: BatchSnapshot
  project: string
  name: string
  names: string[]
  demo: boolean
  count: number
  pair: Pair
  metrics: Metrics
  issues: number
  previous: string
  persistent: boolean
  position: string
}
export interface View {
  list: ReturnType<typeof summary>[]
  current?: Case
  review: Review
  start: number
  index: number
  size: number
  reviewed: number
  flagged: number
  riskCount: number
  persistent: boolean
}
export interface GroupStats {
  id: string
  pairwise?: number
  b3?: number
  accuracy?: number | null
  over: [number, string?]
  under: [number, string?]
  edge: [number, string?]
}
export type Action = {
  diagram: [
    { project: string; id: string; options: import('./core/figure').DiagramOptions },
    import('./core/diagramLayout').Diagram,
  ]
  diagnosticPreview: [
    { project: string; id: string },
    { ticket: number; cases: import('./core/diagnosticContext').DiagnosticCase[] },
  ]
  diagnose: [
    { ticket: number; index: number; config: import('./core/diagnosis').LocalModel },
    import('./core/diagnosis').Suggestion,
  ]
  cancelDiagnosis: [{ discard: boolean }, boolean]
  batchOpen: [import('./core/batchImport').ImportPlan, Info]
  batchChange: [{ project: string; action: BatchAction }, { snapshot: BatchSnapshot; persistent: boolean }]
  groupStats: [{ project: string; baseline: boolean }, GroupStats[]]
  group: [
    { id: string; project: string; command?: import('./core/groupEdit').Command },
    import('./core/groupReview').GroupReview & { persistent: boolean; row: BatchRow },
  ]
  groupExport: [{ project: string; id?: string; mode?: DownloadMode }, Blob]
  boot: [undefined, Info]
  peek: [File[], Preview[]]
  open: [{ files: File[]; maps: Mapping[] }, Info]
  switch: [Source, Info]
  pair: [Pair, Info]
  query: [{ filter: Filter; id?: string; index?: number; step?: number; pin?: string }, View]
  audit: [{ config: AuditConfig; filter: Filter }, Progress]
  auditStatus: [undefined, Progress]
  cancelAudit: [undefined, Progress]
  graph: [{ id: string; cross: boolean }, Graph]
  save: [{ id: string; review: Review }, boolean]
  export: ['md' | 'jsonl', Blob]
}
export type Message = { [K in keyof Action]: { id: number; cmd: K; arg: Action[K][0] } }[keyof Action]
