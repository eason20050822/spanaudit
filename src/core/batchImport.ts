import { indexGroup, type Raw } from './groups'
import { records } from './stream'
import type { Dataset, Sample } from './types'

export type ImportPlan = { lanes: File[][] }
export interface LaneEntry {
  raw: Raw
  file: string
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
      if (!/\.jsonl?$/i.test(file.name)) throw Error('批量导入只支持 Group JSON 或 JSONL')
      for await (const raw of records(file, (n) => progress(done + n))) {
        count++
        const { id } = indexGroup(raw)
        const old = groups.get(id)
        if (old) throw Error('重复样本组 ID · ' + id + '（已见于 ' + old.file + '）')
        groups.set(id, { raw, file: name })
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
export async function readBatches(
  { lanes }: ImportPlan,
  progress: (n: number) => void = () => {},
): Promise<Dataset> {
  if (!lanes.length || lanes.length > 2) throw Error('需要一批原图，或两批同组对照图')
  const total = lanes.flat().reduce((n, f) => n + f.size, 0)
  let done = 0
  const sets: Map<string, LaneEntry>[] = []
  for (const files of lanes) {
    sets.push(await readLane(files, (n) => progress(Math.floor((100 * (n + done)) / Math.max(1, total)))))
    done += files.reduce((n, f) => n + f.size, 0)
  }
  const [left, right] = sets
  if (right) checkLanes(left, right, 'B 文件')
  const rows: Sample[] = Array.from(left, ([id, entry]) => ({
    id,
    text: '',
    versions: [],
    group: right ? { reference: entry.raw, original: right.get(id)!.raw } : { original: entry.raw },
  }))
  const names = lanes.map(laneLabel)
  return { name: names.join(' × '), names, rows, demo: false }
}
