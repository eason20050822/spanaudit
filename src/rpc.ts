import type { AuditConfig, Progress } from './core/audit'
import type { Graph } from './core/relations'
import type { Filter, Pair, Metrics, Case, Review } from './core/types'
import type { Mapping, Preview } from './core/import'
import type { summary } from './core/query'

export type Source = 'demo' | 'file' | 'group'
export interface Info {
  groups?: string[]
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
  groupStats: [{ project: string; baseline: boolean }, GroupStats[]]
  group: [
    { id: string; project: string; command?: import('./core/groupEdit').Command },
    import('./core/groupReview').GroupReview & { persistent: boolean },
  ]
  groupExport: [{ project: string; id?: string; log?: boolean }, Blob]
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
