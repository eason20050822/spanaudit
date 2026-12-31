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
import { agreement, type Agreement } from './agreement'
import type { Plan } from './adjudication'
import { decide } from './verdict'
import { agreementZip } from './agreementExport'
import { batchZip, handoff, type ExportItem } from './batchExport'
import { advance, emptyHistory, resolveGroup, type Command, type History } from './groupEdit'
import { diagnosticCases } from './diagnosticContext'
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
  plan?: Plan
  history: History
}
export type BatchAction = { ids: string[]; patch: MarkPatch } | { filter: QueueFilter }
export type DownloadMode = 'delivery' | 'final' | 'agreement' | 'zip' | 'review' | 'log' | 'groups'
interface SavedQueue {
  filter: QueueFilter
  marks: Map<string, Mark>
}

// The v2.1 per-group edit keys remain valid. Marks and the edit that invalidates
// a previous approval are written in a single IndexedDB transaction.
export class BatchSession {
  private items = new Map<string, Item>()
  private filter = startFilter
  private global?: Agreement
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
        mark = saved?.marks.get(sample.id) ?? (source.prior ? { ...source.prior.mark } : emptyMark())
      const view = groupReview(source, history)
      if (view.dual && !saved?.marks.has(sample.id) && !view.dual.plan.disputed && !history.past.length)
        mark.status = 'approved'
      session.items.set(sample.id, { source, plan: view.dual?.plan, history, row: summarize(view, mark) })
    }
    const list = session.snapshot().rows
    if (list[0].dual) {
      session.global = agreement(list.map((row) => row.dual!.stats))
      if (!saved && list.some((row) => row.dual!.disputed))
        session.filter = { ...startFilter, tab: 'disputed' }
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
    return {
      rows: Array.from(this.items.values(), (i) => i.row),
      filter: this.filter,
      agreement: this.global,
    }
  }
  async change(action: BatchAction) {
    if ('filter' in action) this.filter = action.filter
    else {
      checkPatch(action.patch)
      const targets = action.ids.map((id) => this.find(id))
      if (action.patch.status === 'approved' && targets.some((item) => item.row.dual?.open))
        throw Error('仍有未裁决的单元，请先采纳簇方案或确认自定义裁决')
      for (const item of targets) item.row = { ...item.row, mark: { ...item.row.mark, ...action.patch } }
    }
    await this.port.write([this.state()])
    return { snapshot: this.snapshot(), persistent: this.port.persistent() }
  }
  inspect(id: string) {
    const item = this.find(id)
    return groupReview(item.source, item.history, item.plan)
  }
  diagnoses(id: string) {
    return diagnosticCases(this.inspect(id))
  }
  async visit(id: string, command?: Command) {
    const item = this.find(id)
    const history = command ? advance(item.history, command) : item.history
    const view = groupReview(item.source, history, item.plan)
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
    return (id ? [this.find(id)] : Array.from(this.items.values())).map(({ row, source, history, plan }) => ({
      row,
      graph:
        source.dual && plan
          ? decide(source.dual.a, source.dual.b, plan, history.past).result
          : resolveGroup(source.original, history.past),
      edits: source.prior ? [...source.prior.edits, ...history.past] : history.past,
      plan,
    }))
  }
  export(format: DownloadMode, id?: string) {
    const final = format === 'final' || format === 'delivery'
    if (this.global && format !== 'agreement' && !final && format !== 'log')
      throw Error('请使用双审一致性报告或最终金标导出')
    const items = this.entries(id)
    if (final || format === 'agreement') {
      if (id || !this.global) throw Error('请在双人裁决中导出整批结果')
      if (format === 'agreement') return agreementZip(items, this.global)
      if (items.some((i) => i.row.mark.status !== 'approved' || i.row.dual!.open))
        throw Error('仍有待裁决或存疑的组，不能导出最终金标')
      if (format === 'delivery') return agreementZip(items, this.global, true)
    }
    if (format === 'zip') return batchZip(items)
    const values = items.map((i) => (format === 'log' ? { id: i.row.id, edits: i.edits } : i.graph))
    return new Blob(
      [format === 'review' ? handoff(items) : JSON.stringify(id ? values[0] : values, null, 2)],
      { type: 'application/json;charset=utf-8' },
    )
  }
}
