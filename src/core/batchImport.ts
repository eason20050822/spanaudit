import { unzipSync } from 'fflate'
import { indexGroup, recordsOf, str, type Raw } from './groups'
import { reviewer, type Reviewer } from './agreement'
import { asDual, sameDocuments } from './adjudication'
import { records } from './stream'
import { readReceipt, type Receipt } from './receipt'
import type { Dataset, Sample } from './types'

export type ImportPlan = { lanes: File[][] }
export interface LaneEntry {
  raw: Raw
  file: string
  review: Reviewer
  prior?: Receipt
}
export function laneLabel(files: File[]) {
  return files.length === 1 ? files[0].name : files.length + ' 个文件'
}
export async function readLane(files: File[], progress: (bytes: number) => void) {
  if (!files.length) throw Error('请选择该侧的文件或文件夹')
  const groups = new Map<string, LaneEntry>()
  let done = 0
  for (const file of files) {
    const name = file.webkitRelativePath || file.name
    let count = 0
    try {
      let payload = file
      if (/\.zip$/i.test(file.name)) {
        const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter: (entry) => entry.name === 'review.json' && entry.originalSize <= 256 * 1024 * 1024,
        })
        if (!entries['review.json']) throw Error('只可读取含 review.json 的审校包（JSON 不超过 256 MiB）')
        payload = new File([new Uint8Array(entries['review.json'])], 'review.json')
      }
      if (!/\.jsonl?$/i.test(payload.name)) throw Error('批量导入只支持 Group JSON、JSONL 或审校 ZIP')
      for await (const obj of records(
        payload,
        (n) => progress(done + Math.floor((file.size * n) / Math.max(1, payload.size))),
        true,
      )) {
        const handoff = Array.isArray(obj.groups) && Array.isArray(obj.reviews)
        const metadata = new Map<string, Raw>()
        const items = handoff ? recordsOf(obj.groups) : [obj]
        if (handoff) {
          if (!items.length || items.length !== (obj.groups as unknown[]).length)
            throw Error('无效的修订图谱数组')
          for (const entry of recordsOf(obj.reviews)) {
            const id = str(entry.id ?? entry.group_id ?? entry.sample_id)
            if (!id || metadata.has(id)) throw Error('修订记录 ID 为空或重复')
            metadata.set(id, entry)
          }
          if (metadata.size !== items.length) throw Error('修订与图谱数量不一致')
        }
        for (const raw of items) {
          count++
          const { id } = indexGroup(raw)
          const old = groups.get(id)
          if (old) throw Error('重复样本组 ID · ' + id + '（已见于 ' + old.file + '）')
          if (handoff && !metadata.has(id)) throw Error('修订缺少对应样本组 · ' + id)
          const detail = metadata.get(id)
          const prior = detail && obj.format === 'spanaudit.review/3' ? readReceipt(detail) : undefined
          // A canonical handoff carries the reviewer's actual votes. Do not give
          // either human credit for pre-existing labels in the imported graph.
          const review = prior ? reviewer({}, { ...prior.mark, edits: prior.edits }) : reviewer(raw, detail)
          groups.set(id, { raw, file: name, review, prior })
        }
      }
    } catch (e) {
      throw Error(name + ' · 记录 ' + (count || 1) + ' · ' + (e as Error).message)
    }
    done += file.size
  }
  return groups
}
export function checkLanes(base: Map<string, LaneEntry>, other: Map<string, LaneEntry>, name: string) {
  const missing = [...base.keys()].filter((id) => !other.has(id))
  const extra = [...other.keys()].filter((id) => !base.has(id))
  if (missing.length || extra.length) {
    const describe = (what: string, ids: string[]) =>
      ids.length ? ' · ' + what + ' ' + ids.length + ' 组（' + ids.slice(0, 4).join('、') + '）' : ''
    throw Error(
      '样本组 ID 不匹配 · ' +
        name +
        describe('缺少', missing) +
        describe('多出', extra) +
        '。请核对 group_id / sample_id',
    )
  }
}
function votesForBase(entry: LaneEntry, anchors: Set<string>): Reviewer {
  if (!entry.prior) return entry.review
  // R001 can denote two unrelated split descendants in independent sessions.
  // Only operations referring to a shared original entity are comparable votes.
  const labels = new Map([...entry.review.labels].filter(([id]) => id === 'group' || anchors.has(id)))
  return { ...entry.review, labels }
}
export async function readBatches(
  { lanes }: ImportPlan,
  progress: (n: number) => void = () => {},
): Promise<Dataset> {
  if (!lanes.length || lanes.length > 3) throw Error('需要一批原图、两批对照图或三批裁决输入')
  const total = lanes.flat().reduce((n, f) => n + f.size, 0)
  let done = 0
  const sets: Map<string, LaneEntry>[] = []
  for (const files of lanes) {
    sets.push(await readLane(files, (n) => progress(Math.floor((100 * (n + done)) / Math.max(1, total)))))
    done += files.reduce((n, f) => n + f.size, 0)
  }
  const [left, right, third] = sets
  if (right) checkLanes(left, right, third ? '标注员 A' : 'B 文件')
  if (third) checkLanes(left, third, '标注员 B')
  const rows: Sample[] = Array.from(left, ([id, entry]) => {
    let group: Sample['group']
    if (third) {
      const a = right.get(id)!,
        b = third.get(id)!
      const base = indexGroup(entry.raw)
      if (!sameDocuments(base, indexGroup(a.raw)) || !sameDocuments(base, indexGroup(b.raw)))
        throw Error('三份图的文档 ID 或原文不一致 · ' + id)
      const anchors = new Set(base.clusters.map((c) => 'cluster:' + c.id))
      group = asDual(entry.raw, {
        a: a.raw,
        b: b.raw,
        first: votesForBase(a, anchors),
        second: votesForBase(b, anchors),
      })
    } else {
      const active = right?.get(id) ?? entry
      group = { original: active.raw }
      if (right) group.reference = entry.raw
      if (active.prior) group.prior = active.prior
    }
    return { id, text: '', versions: [], group }
  })
  const names = lanes.map(laneLabel)
  return { name: names.join(' × '), names, rows, demo: false }
}
