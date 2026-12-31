import type { Filter, Pair, Metrics, Case, Review } from './core/types'
import type { Mapping, Preview } from './core/import'
import type { summary } from './core/query'

export type Source = 'demo' | 'file'
export interface Info {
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
  persistent: boolean
}
export type Action = {
  boot: [undefined, Info]
  peek: [File[], Preview[]]
  open: [{ files: File[]; maps: Mapping[] }, Info]
  switch: [Source, Info]
  pair: [Pair, Info]
  query: [{ filter: Filter; id?: string; index?: number; step?: number }, View]
  save: [{ id: string; review: Review }, boolean]
  export: ['md' | 'jsonl', Blob]
}
export type Message = { [K in keyof Action]: { id: number; cmd: K; arg: Action[K][0] } }[keyof Action]
