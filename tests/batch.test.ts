import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { readBatches } from '../src/core/batchImport'
import { batchDemo, scenario, demoMerge, demoSplit } from '../src/core/batchDemo'
import { BatchSession, type StatePort } from '../src/core/batchSession'
import {
  causes,
  emptyMark,
  ignoreShortcut,
  nextVisible,
  progress,
  startFilter,
  visibleRows,
} from '../src/core/batch'
import { mdCell, texCell } from '../src/core/batchExport'
import { readDrop, selectedFolder } from '../src/ui/drop'

function fixture() {
  const state = new Map<string, unknown>()
  const port: StatePort = {
    read: async (k) => structuredClone(state.get(k)),
    write: async (entries) => {
      for (const [k, v] of entries) state.set(k, structuredClone(v))
    },
    persistent: () => true,
  }
  return { port, state }
}
const file = (data: unknown, name = 'a.json') => new File([JSON.stringify(data)], name)
describe('批量目录和组校验', () => {
  it('只读遍历多页文件夹和下级目录，过滤无关文件', async () => {
    const f = (name: string) => ({
      name,
      isFile: true,
      isDirectory: false,
      file: (cb: (f: File) => void) => cb(file({}, name)),
    })
    function dir(name: string, pages: unknown[][]) {
      return {
        name,
        isDirectory: true,
        createReader: () => ({ readEntries: (cb: (xs: unknown[]) => void) => cb(pages.shift() ?? []) }),
      }
    }
    const root = dir('root', [
      [f('a.json'), f('readme.md')],
      [dir('nested', [[f('b.jsonl')]]), f('c.json')],
    ])
    const dt = { files: [], items: [{ webkitGetAsEntry: () => root }] } as unknown as DataTransfer
    expect((await readDrop(dt)).folders![0].map((f) => f.name)).toEqual(['a.json', 'c.json', 'b.jsonl'])
    expect(() => selectedFolder([file({}, 'skip.csv')])).toThrow('没有 JSON')
  })
  it('双目录 60+60 乱序配对与进度单调递增', async () => {
    const samples = batchDemo().rows
    const ticks: number[] = []
    const batch = await readBatches(
      {
        lanes: [
          samples.map((r) => file(r.group!.reference)),
          samples.map((r) => file(r.group!.original)).reverse(),
        ],
      },
      (n) => ticks.push(n),
    )
    expect(batch.rows.map((r) => r.group)).toEqual(samples.map((r) => r.group))
    expect(ticks.at(-1)).toBe(100)
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b))
  })
  it('300 组 JSONL、数组与独立文件共存', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => scenario(i).original)
    const lines = new File(
      [
        rows
          .slice(0, 230)
          .map((r) => JSON.stringify(r))
          .join('\n'),
      ],
      'large.jsonl',
    )
    const batch = await readBatches({ lanes: [[lines, file(rows.slice(230, 299)), file(rows[299])]] })
    expect(batch.rows).toHaveLength(300)
    expect(batch.rows.at(-1)!.id).toBe('LAB-300')
    const session = await BatchSession.open('x', batch.rows, fixture().port)
    expect(progress(session.snapshot().rows)).toMatchObject({ pending: 300, approved: 0, edited: 0 })
  })
  it('不吞掉重号、空目录、错组和非 Group 文件', async () => {
    const one = file(scenario(0).original)
    await expect(readBatches({ lanes: [[one, one]] })).rejects.toThrow('重复样本组')
    await expect(readBatches({ lanes: [[]] })).rejects.toThrow('请选择')
    await expect(readBatches({ lanes: [[one], [file(scenario(1).reference)]] })).rejects.toThrow('多出')
    await expect(readBatches({ lanes: [[one, file({}, 'bad.json')]] })).rejects.toThrow('bad.json')
    await expect(readBatches({ lanes: [[file({}, 'bad.csv')]] })).rejects.toThrow('JSONL')
  })
})
describe('批次审校状态', () => {
  it('状态与精修正交，编辑后通过项回到待审，存疑不会被撤销覆盖', async () => {
    const { port, state } = fixture()
    const data = batchDemo(4),
      a = await BatchSession.open('sample', data.rows, port)
    const ids = data.rows.map((r) => r.id)
    await a.change({ ids: [ids[0]], patch: { status: 'approved', note: '👩‍🔬', reason: 'IDENTITY_CONFLICT' } })
    await a.change({ ids: ids.slice(1), patch: { status: 'flagged' } })
    expect(progress(a.snapshot().rows)).toMatchObject({ approved: 1, pending: 0, flagged: 3, edited: 0 })
    await a.visit(ids[0], demoSplit)
    const edited = await a.visit(ids[0], demoMerge)
    expect(edited.row.mark).toMatchObject({ status: 'pending', note: '👩‍🔬' })
    expect(edited.row.risk).toBe(0)
    await a.change({ ids: [ids[0]], patch: { status: 'flagged' } })
    await a.visit(ids[0], 'undo')
    await a.change({ filter: { tab: 'flagged', query: '👩', sort: 'risk' } })
    const b = await BatchSession.open('sample', data.rows, port)
    expect(state.get('sample-pos')).toBe(ids[0])
    expect(b.snapshot()).toEqual(a.snapshot())
    expect((await b.visit(ids[0], 'redo')).row).toMatchObject({ edits: 2, mark: { status: 'flagged' } })
    expect(progress(b.snapshot().rows).edited).toBe(1)
    await expect(a.change({ ids: [ids[0], 'unknown'], patch: { status: 'approved' } })).rejects.toThrow()
    expect(a.snapshot().rows[0].mark.status).toBe('flagged')
    await expect(a.change({ ids, patch: { status: 'wrong' as never } })).rejects.toThrow('状态')
    await expect(a.change({ ids, patch: { reason: 'wrong' as never } })).rejects.toThrow('原因')
  })
  it('四种排序稳定，筛选结果变化时保持或前移游标', async () => {
    const session = await BatchSession.open('x', batchDemo(12).rows, fixture().port)
    const { rows } = session.snapshot()
    expect(rows[0]).toMatchObject({ over: 1, under: 2, edges: 6, paired: true })
    expect(rows[3].risk).toBe(0)
    for (const sort of ['over', 'under', 'edges', 'risk'] as const) {
      const ordered = visibleRows(rows, { ...startFilter, sort })
      expect(ordered.map((r) => r[sort])).toEqual(rows.map((r) => r[sort]).sort((a, b) => b - a))
    }
    const issues = visibleRows(rows, { ...startFilter, tab: 'issues' })
    expect(issues.every((r) => r.risk > 0)).toBe(true)
    expect(nextVisible(rows, issues, rows[0].id)).toEqual(rows[0].id)
    expect(nextVisible(rows, issues, rows.at(-1)!.id)).toBe(issues.at(-1)!.id)
    expect(nextVisible(rows, [], rows.at(-1)!.id)).toBeUndefined()
    expect(visibleRows(rows, { ...startFilter, query: 'lab-002' })).toHaveLength(1)
    expect(ignoreShortcut({ target: null, isComposing: true, altKey: false })).toBe(true)
    expect(ignoreShortcut({ target: null, isComposing: false, altKey: true })).toBe(true)
  })
  it('ZIP 内修订可回读，状态与标签完整，报告安全转义且不含对侧参照图', async () => {
    const data = batchDemo(2),
      session = await BatchSession.open('x', data.rows, fixture().port)
    const [id, other] = data.rows.map((r) => r.id)
    const note = 'A | B\n<script> <b> & 3%'
    await session.change({ ids: [id], patch: { reason: 'TEMPORAL_CHANGE', status: 'flagged', note } })
    await session.visit(id, demoSplit)
    const files = unzipSync(new Uint8Array(await session.export('zip').arrayBuffer()))
    expect(Object.keys(files)).toEqual(['review.json', 'summary.md', 'summary.tex'])
    const raw = strFromU8(files['review.json']),
      json = JSON.parse(raw)
    expect(raw).not.toContain('proposed_reference')
    expect(json.reviews[0]).toMatchObject({
      id,
      reason: 'TEMPORAL_CHANGE',
      note,
      status: 'flagged',
      edits: [demoSplit],
    })
    expect(json.reviews[1]).toEqual({ id: other, ...emptyMark(), edits: [] })
    expect(json.groups[0].graph.triples[2].head).toBe('R001')
    const batch = await readBatches({ lanes: [[file(json)]] })
    expect(batch.rows).toHaveLength(2)
    expect(strFromU8(files['summary.md'])).toContain('A \\| B<br>&lt;script&gt;')
    expect(strFromU8(files['summary.md'])).toContain(causes.TEMPORAL_CHANGE)
    expect(strFromU8(files['summary.tex'])).toMatch(/\\toprule[\s\S]*\\midrule[\s\S]*\\bottomrule/)
    expect(mdCell('x | y')).toBe('x \\| y')
    expect(texCell('文#_\\&{X}')).toBe('文\\#\\_\\textbackslash{}\\&\\{X\\}')
  })
})
