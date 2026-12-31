import {
  afterChange,
  checkPatch,
  emptyMark,
  startFilter,
  summarize,
  type BatchRow,
  type BatchSnapshot,
  type Mark,
  type MarkPatch,
  type QueueFilter,
} from './batch'
import { batchZip, handoff, type ExportItem } from './batchExport'
import { advance, emptyHistory, resolveGroup, type Command, type History } from './groupEdit'
import { groupReview } from './groupReview'
import type { GroupSource } from './groups'
import type { Sample } from './types'

export type StatePort = {
  read: (key: string) => Promise<unknown>
  write: (entries: [string, unknown][]) => Promise<void>
  persistent: () => boolean
}
interface Item {
  row: BatchRow
  source: GroupSource
  history: History
}
export type BatchAction = { ids: string[]; patch: MarkPatch } | { filter: QueueFilter }
export type DownloadMode = 'zip' | 'review' | 'log' | 'groups'
interface SavedQueue {
  filter: QueueFilter
  marks: Map<string, Mark>
}

// The v2.1 per-group edit keys remain valid. Marks and the edit that invalidates
// a previous approval are written in a single IndexedDB transaction.
export class BatchSession {
  private items = new Map<string, Item>()
  private filter = startFilter
  private constructor(
    private key: string,
    private port: StatePort,
  ) {}
  static async open(key: string, rows: Sample[], port: StatePort) {
    const session = new BatchSession(key, port)
    const saved = (await port.read(key + '-batch')) as SavedQueue | undefined
    session.filter = saved?.filter ?? startFilter
    const histories = (await Promise.all(rows.map((r) => port.read(key + '-resolved-' + r.id)))) as (
      History | undefined
    )[]
    for (const [i, sample] of rows.entries()) {
      const source = sample.group!,
        history = histories[i] ?? emptyHistory(),
        mark = saved?.marks.get(sample.id) ?? emptyMark()
      const view = groupReview(source, history)
      session.items.set(sample.id, { source, history, row: summarize(view, mark) })
    }
    return session
  }
  private find(id: string) {
    const item = this.items.get(id)
    if (!item) throw Error('该组不在当前队列中')
    return item
  }
  private state(): [string, SavedQueue] {
    return [
      this.key + '-batch',
      { filter: this.filter, marks: new Map(Array.from(this.items, ([id, i]) => [id, i.row.mark])) },
    ]
  }
  snapshot(): BatchSnapshot {
    return { rows: Array.from(this.items.values(), (i) => i.row), filter: this.filter }
  }
  async change(action: BatchAction) {
    if ('filter' in action) this.filter = action.filter
    else {
      checkPatch(action.patch)
      const targets = action.ids.map((id) => this.find(id))
      for (const item of targets) item.row = { ...item.row, mark: { ...item.row.mark, ...action.patch } }
    }
    await this.port.write([this.state()])
    return { snapshot: this.snapshot(), persistent: this.port.persistent() }
  }
  async visit(id: string, command?: Command) {
    const item = this.find(id)
    const history = command ? advance(item.history, command) : item.history
    const view = groupReview(item.source, history)
    const writes: [string, unknown][] = [[this.key + '-pos', id]]
    if (history !== item.history) {
      const mark = afterChange(item.row.mark, history, item.history)
      item.row = summarize(view, mark)
      item.history = history
      writes.push([this.key + '-resolved-' + id, history], this.state())
    }
    await this.port.write(writes)
    return { ...view, row: item.row, persistent: this.port.persistent() }
  }
  entries(id?: string): ExportItem[] {
    return (id ? [this.find(id)] : Array.from(this.items.values())).map(({ row, source, history }) => ({
      row,
      graph: resolveGroup(source.original, history.past),
      edits: history.past,
    }))
  }
  export(format: DownloadMode, id?: string) {
    const items = this.entries(id)
    if (format === 'zip') return batchZip(items)
    const values = items.map((i) => (format === 'log' ? { id: i.row.id, edits: i.edits } : i.graph))
    return new Blob(
      [format === 'review' ? handoff(items) : JSON.stringify(id ? values[0] : values, null, 2)],
      { type: 'application/json;charset=utf-8' },
    )
  }
}
