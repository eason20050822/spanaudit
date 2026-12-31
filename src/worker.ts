import { makeDiagram } from './core/diagramLayout'
import { requestDiagnosis } from './core/diagnosis'
import { auditBatch, validate, idle, type Progress } from './core/audit'
import { openDB, type IDBPDatabase } from 'idb'
import { graph } from './core/relations'
import { compare } from './core/align'
import { evaluate } from './core/metrics'
import { groupDemo } from './core/groupDemo'
import { resolveGroup } from './core/groupEdit'
import { BatchSession } from './core/batchSession'
import { readBatches } from './core/batchImport'
import { indexGroup } from './core/groups'
import { clusterMetrics } from './core/clusterMetrics'
import { dualDemo } from './core/dualDemo'
import { batchDemo } from './core/batchDemo'
import { demo } from './core/demo'
import { preview, readDataset } from './core/import'
import { jsonl, markdown } from './core/export'
import { matches, summary } from './core/query'
import { type Pair, type Dataset, type Case, type Reviews, sides, blank } from './core/types'
import type { Info, View, Message, Source, Action } from './rpc'

let db: IDBPDatabase | undefined
let batchSession: BatchSession | undefined
function requireBatch(p: string) {
  if (!batchSession || p !== project) throw Error('样本组已切换')
  return batchSession
}
async function writeState(entries: [string, unknown][]) {
  for (const [name, value] of entries) fallback.set(name, value)
  if (!db) return
  try {
    const tx = db.transaction('state', 'readwrite')
    await Promise.all([...entries.map(([name, value]) => tx.store.put(value, name)), tx.done])
  } catch {
    db = undefined
  }
}
let data: Dataset, pair: Pair, cases: Case[], info: Info
let source: Source = 'demo',
  project = '',
  key = '',
  position = ''
let reviews: Reviews = new Map()
let recent: { name: string; key: string } | undefined
let memoryFile: Dataset | undefined
let job: AbortController | undefined
let progress: Progress = idle
let riskCount = 0
function stopAudit() {
  job?.abort()
  job = undefined
  progress = idle
}
async function saveReview(id: string, review: ReturnType<typeof blank>) {
  reviews.set(id, review)
  try {
    await db?.put('reviews', { id, review }, [key, id])
  } catch {
    db = undefined
  }
}
let reviewed = 0,
  flagged = 0
let lastFilter = '',
  filtered: Case[] = [],
  cursor = 0,
  watchNotes = false,
  watchDecision = false
const fallback = new Map<string, unknown>()
const fallbackReviews = new Map<string, Reviews>()
// Persist immutable datasets separately. An edit writes only one review, even for a large file.
async function put(k: string, val: unknown) {
  fallback.set(k, val)
  try {
    await db?.put('state', val, k)
  } catch {
    db = undefined
  }
}
async function get(k: string) {
  return fallback.get(k) ?? (await db?.get('state', k))
}
async function restore(): Promise<Dataset | undefined> {
  if (memoryFile) return memoryFile
  if (!db) return
  const stored = await db.get('data', 'file')
  if (!stored) return
  if (stored.rows) return stored
  const { pages, ...meta } = stored
  const rows: Dataset['rows'] = []
  for (let i = 0; i < pages; i++) {
    const chunk = await db.get('data', i)
    if (!chunk) throw Error('本地数据不完整，请重新导入')
    rows.push(...chunk)
  }
  return { ...meta, rows }
}
async function activate(s: Source, requested?: Pair): Promise<Info> {
  stopAudit()
  const p =
    s === 'demo'
      ? 'demo-v1'
      : s === 'group'
        ? 'group-demo-v1'
        : s === 'batch'
          ? 'batch-demo-v3'
          : s === 'dual'
            ? 'dual-demo-v3'
            : recent!.key
  const dataset =
    p === project
      ? data
      : s === 'demo'
        ? demo()
        : s === 'group'
          ? groupDemo()
          : s === 'batch'
            ? batchDemo()
            : s === 'dual'
              ? dualDemo()
              : await restore()
  if (!dataset) throw Error('本地数据不可用，请重新导入')
  const selected: Pair = requested ?? (await get(p + '-pair')) ?? [0, dataset.names.length > 1 ? 1 : -1]
  const k = p + ':' + selected.join(':')
  const saved = fallbackReviews.get(k) ?? new Map<string, ReturnType<typeof blank>>()
  if (db && !fallbackReviews.has(k)) {
    const entries = await db.getAll('reviews', IDBKeyRange.bound([k], [k, []]))
    for (const r of entries) saved.set(r.id, r.review)
  }
  const groups = dataset.rows[0].group ? dataset.rows.map((r) => r.id) : undefined
  const batch = groups
    ? []
    : dataset.rows.map((row) => {
        const [a, b] = sides(row, selected)
        return { row, diff: selected[1] < 0 ? [] : compare(a, b) }
      })
  const metrics = evaluate(batch, selected)
  batchSession = groups
    ? await BatchSession.open(k, dataset.rows, { read: get, write: writeState, persistent: () => !!db })
    : undefined
  data = dataset
  cases = batch
  pair = selected
  project = p
  source = s
  key = k
  reviews = saved
  fallbackReviews.set(key, reviews)
  reviewed = 0
  flagged = 0
  riskCount = 0
  reviews.forEach((r) => {
    if (r.risk) riskCount++
    if (r.decision) reviewed++
    if (r.decision === 'X') flagged++
  })
  position = (await get(key + '-pos')) ?? ''
  lastFilter = ''
  await put(project + '-pair', pair)
  await put('source', source)
  info = {
    name: data.name,
    names: data.names,
    demo: data.demo,
    count: dataset.rows.length,
    project,
    groups,
    batch: batchSession?.snapshot(),
    pair,
    metrics,
    issues: cases.filter((c) => c.diff.some((d) => d.kind !== 'EXACT')).length,
    persistent: !!db,
    previous: recent?.name ?? '',
    position,
  }
  return info
}
async function query({ filter, id, index, step, pin }: Action['query'][0]): Promise<View> {
  const hash = JSON.stringify([filter, pin])
  if (hash !== lastFilter) {
    watchNotes = !!filter.query.trim()
    watchDecision = ['done', 'pending', 'flagged'].includes(filter.tab)
    filtered =
      filter.tab === 'all' &&
      !filter.kind &&
      !filter.cell &&
      !filter.label &&
      filter.confidence === null &&
      !watchNotes
        ? cases
        : cases.filter((c) => c.row.id === pin || matches(c, filter, reviews.get(c.row.id) ?? blank(), pair))
    if (filter.byRisk)
      filtered = [...filtered].sort(
        (a, b) => (reviews.get(b.row.id)?.risk?.score ?? -1) - (reviews.get(a.row.id)?.risk?.score ?? -1),
      )
    lastFilter = hash
  }
  const target = id ?? position
  let i =
    index ?? (filtered[cursor]?.row.id === target ? cursor : filtered.findIndex((c) => c.row.id === target))
  if (i < 0 && target && id === undefined) i = cursor - (step === 1 ? 1 : 0)
  i = Math.min(filtered.length - 1, Math.max(0, i + (step ?? 0)))
  cursor = i
  const start = Math.floor(Math.max(0, i) / 60) * 60,
    current = filtered[i]
  if (current && position !== current.row.id) {
    position = current.row.id
    await put(key + '-pos', position)
  }
  return {
    list: filtered.slice(start, start + 60).map((c) => summary(c, reviews)),
    current,
    review: reviews.get(current?.row.id ?? '') ?? blank(),
    start,
    index: i,
    size: filtered.length,
    riskCount,
    reviewed,
    flagged,
    persistent: !!db,
  }
}
function makeBlob(format: 'jsonl' | 'md') {
  const chunks: BlobPart[] = []
  let chunk = ''
  for (const part of format === 'md'
    ? markdown(data, cases, pair, reviews, info.metrics)
    : jsonl(data, pair, reviews)) {
    chunk += part
    if (chunk.length >= 262144) {
      chunks.push(chunk)
      chunk = ''
    }
  }
  chunks.push(chunk)
  return new Blob(chunks, {
    type: format === 'md' ? 'text/markdown;charset=utf-8' : 'application/x-ndjson;charset=utf-8',
  })
}

let previewed: Action['diagnosticPreview'][1] | undefined
let diagnosis: AbortController | undefined
function cancelDiagnosis(discard: boolean) {
  diagnosis?.abort()
  diagnosis = undefined
  if (discard) previewed = undefined
}
async function handle({ id, cmd, arg }: Message) {
  if (['switch', 'boot', 'open', 'batchOpen', 'group', 'diagnosticPreview'].includes(cmd))
    cancelDiagnosis(true)
  switch (cmd) {
    case 'boot': {
      try {
        db = await openDB('spanaudit.v1', 1, {
          upgrade(database) {
            for (const store of ['state', 'reviews', 'data']) database.createObjectStore(store)
          },
        })
        recent = await get('recent')
      } catch {
        db = undefined
      }
      const last = await get('source')
      return activate(
        last === 'dual'
          ? 'dual'
          : last === 'batch'
            ? 'batch'
            : last === 'group'
              ? 'group'
              : recent && last === 'file'
                ? 'file'
                : 'demo',
      )
    }
    case 'peek':
      return Promise.all(arg.map(preview))
    case 'batchOpen':
    case 'open': {
      stopAudit()
      let prev = -1
      function notify(n: number) {
        if (prev !== n) {
          postMessage({ id, progress: n })
          prev = n
        }
      }
      const dataset =
        cmd === 'batchOpen' ? await readBatches(arg, notify) : await readDataset(arg.files, arg.maps, notify)
      const next = { key: 'import-' + Date.now(), name: dataset.name }
      if (db)
        try {
          const tx = db.transaction(['state', 'data', 'reviews'], 'readwrite')
          const state = tx.objectStore('state')
          // Keep the replacement atomic without serializing the entire corpus as one IDB value.
          const store = tx.objectStore('data')
          const writes: Promise<unknown>[] = [
            store.clear(),
            state.put(next, 'recent'),
            state.put('file', 'source'),
          ]
          const { rows, ...meta } = dataset
          let pages = 0,
            start = 0,
            weight = 0
          for (const [i, row] of rows.entries()) {
            weight +=
              (row.group ? JSON.stringify(row.group).length : 0) +
              row.text.length +
              row.versions.reduce(
                (s, v) => s + (v?.entities.length ?? 0) * 160 + (v?.relations.length ?? 0) * 128,
                0,
              )
            if (weight >= 1024 * 1024 || i - start >= 511 || i === rows.length - 1) {
              writes.push(store.put(rows.slice(start, i + 1), pages++))
              start = i + 1
              weight = 0
            }
          }
          writes.push(store.put({ ...meta, pages }, 'file'))
          if (recent) {
            const range = IDBKeyRange.bound(recent.key, recent.key + '\uffff')
            writes.push(
              state.delete(range),
              tx.objectStore('reviews').delete(IDBKeyRange.bound([recent.key], [recent.key + '\uffff'])),
            )
          }
          await Promise.all([...writes, tx.done])
        } catch {
          db = undefined
        }
      if (recent) {
        for (const map of [fallback, fallbackReviews])
          for (const k of map.keys()) if (k.startsWith(recent.key)) map.delete(k)
      }
      memoryFile = dataset
      recent = next
      return activate('file')
    }
    case 'switch':
      return activate(arg)
    case 'pair':
      return activate(source, arg)
    case 'diagram':
      return makeDiagram(requireBatch(arg.project).inspect(arg.id), arg.options)
    case 'diagnosticPreview': {
      const cases = requireBatch(arg.project).diagnoses(arg.id)
      previewed = { ticket: id, cases }
      return previewed
    }
    case 'cancelDiagnosis':
      cancelDiagnosis(arg.discard)
      return true
    case 'diagnose': {
      const ctx = previewed?.ticket === arg.ticket ? previewed.cases[arg.index]?.context : undefined
      if (!ctx) throw Error('当前候选已变化，请重新预览')
      if (diagnosis) throw Error('已有诊断进行中')
      const job = (diagnosis = new AbortController())
      try {
        return await requestDiagnosis(ctx, arg.config, job.signal)
      } finally {
        if (diagnosis === job) diagnosis = undefined
      }
    }
    case 'auditStatus':
      return progress
    case 'cancelAudit': {
      if (progress.running) {
        job?.abort()
        progress = { ...progress, running: false, message: '预审已停止，已完成的结果已保留' }
      }
      return progress
    }
    case 'audit': {
      if (progress.running) throw Error('当前已有预审任务')
      validate(arg.config)
      const snapshot = cases.filter((c) => matches(c, arg.filter, reviews.get(c.row.id) ?? blank(), pair))
      if (!snapshot.length) throw Error('当前筛选结果为空')
      const task = new AbortController()
      job = task
      void auditBatch(
        snapshot,
        pair,
        arg.config,
        task.signal,
        async (id, risk) => {
          if (task !== job || task.signal.aborted) return
          const review = reviews.get(id) ?? blank()
          if (!review.risk) riskCount++
          lastFilter = ''
          await saveReview(id, { ...review, risk })
        },
        (p) => {
          if (task === job) progress = p
        },
      ).catch((e) => {
        if (task === job) progress = { ...progress, running: false, message: e.message }
      })
      return progress
    }
    case 'groupStats': {
      if (!info.groups || arg.project !== project) throw Error('样本组已切换')
      const result: Action['groupStats'][1] = []
      const histories = arg.baseline
        ? []
        : await Promise.all(data.rows.map((r) => get(key + '-resolved-' + r.id)))
      for (const [i, row] of data.rows.entries()) {
        const source = row.group!
        const reference = indexGroup(source.reference!)
        const current = indexGroup(resolveGroup(source.original, histories[i]?.past ?? []))
        const m = clusterMetrics(reference, current)
        result.push({
          id: row.id,
          pairwise: m.pairwise?.f1,
          b3: m.b3?.f1,
          accuracy: m.relations.accuracy,
          over: [m.overPairs, m.over[0]],
          under: [m.underPairs, m.fragmented[0]],
          edge: [m.relations.errors.length, m.relations.errors[0]?.b],
        })
      }
      return result
    }
    case 'group':
      return requireBatch(arg.project).visit(arg.id, arg.command)
    case 'batchChange':
      return requireBatch(arg.project).change(arg.action)
    case 'groupExport':
      return requireBatch(arg.project).export(arg.mode ?? 'groups', arg.id)
    case 'graph':
      return graph(cases, pair, arg.id, arg.cross)
    case 'query':
      return query(arg)
    case 'save': {
      const { id: item, review } = arg,
        old = reviews.get(item) ?? blank()
      reviewed += Number(!!review.decision) - Number(!!old.decision)
      flagged += Number(review.decision === 'X') - Number(old.decision === 'X')
      if (old.risk) review.risk = old.risk
      if ((watchDecision && old.decision !== review.decision) || (watchNotes && old.note !== review.note))
        lastFilter = ''
      await saveReview(item, review)
      return !!db
    }
    case 'export':
      return makeBlob(arg)
  }
}
let queue = Promise.resolve()
self.onmessage = ({ data: msg }: MessageEvent<Message>) => {
  async function reply() {
    try {
      postMessage({ id: msg.id, value: await handle(msg) })
    } catch (err) {
      postMessage({ id: msg.id, error: (err as Error).message })
    }
  }
  queue = queue.then(() => {
    // Network latency must never hold navigation, undo or a cancellation behind it.
    const job = reply()
    if (msg.cmd !== 'diagnose') return job
  })
}
