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
import { readDrop, selectedFolder, repeatedNames } from '../src/ui/drop'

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
  it('按跨目录重复文件名提供选项，默认不会跳过文件', () => {
    const chosen = ['graph.json', 'run.json', 'graph.json', 'run.json', 'graph.json', 'info.json'].map(
      (name) => file({}, name),
    )
    expect(repeatedNames(chosen)).toEqual([
      ['graph.json', 3],
      ['run.json', 2],
    ])
    expect(repeatedNames(chosen.filter((f) => f.name === 'run.json'))).toEqual([])
    expect(chosen).toHaveLength(6)
  })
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

describe('继续审校交接图', () => {
  it.each(['json', 'zip'])('回读 %s 后只撤销新增操作，原图、修订与意见均可再交接', async (kind) => {
    const start = await BatchSession.open('a', batchDemo(2).rows, fixture().port)
    const id = 'LAB-001'
    await start.visit(id, demoSplit)
    const patch = { status: 'approved', reason: 'EXTRACTION_ERROR', note: '核过 D02' } as const
    await start.change({ ids: [id], patch })
    const original = JSON.parse(await start.export('review').text())
    const f = new File([start.export(kind === 'json' ? 'review' : 'zip')], 'review.' + kind)
    const batch = await readBatches({ lanes: [[f]] })
    const port = fixture().port
    const copy = await BatchSession.open('b', batch.rows, port)
    expect(copy.snapshot().rows[0]).toMatchObject({ edits: 1, mark: patch })
    expect(copy.inspect(id).history.past).toHaveLength(0)
    expect(copy.inspect(id).archived).toEqual(1)
    await copy.visit(id, 'undo')
    expect(JSON.parse(await copy.export('review').text())).toEqual(original)
    const merge = { ...demoMerge, reason: 'SOURCE_INCONSISTENCY' } as const
    await copy.visit(id, merge)
    const reopen = await BatchSession.open('b', batch.rows, port)
    expect(reopen.snapshot().rows[0]).toMatchObject({ edits: 2, mark: { ...patch, status: 'pending' } })
    const hand = JSON.parse(await reopen.export('review').text())
    expect(hand.reviews[0].edits).toEqual([demoSplit, merge])
    const paired = await readBatches({
      lanes: [[file(batchDemo(2).rows.map((r) => r.group!.reference))], [file(hand)]],
    })
    expect(paired.rows[0].group!.prior!.edits).toEqual([demoSplit, merge])
    expect(paired.rows[0].group!.reference).toBeDefined()
    await reopen.visit(id, 'undo')
    expect(JSON.parse(await reopen.export('review').text()).groups).toEqual(original.groups)
  })
  it('无效存档命令不能进入本地操作历史', async () => {
    const session = await BatchSession.open('a', batchDemo(1).rows, fixture().port)
    const hand = JSON.parse(await session.export('review').text())
    for (const wrong of [
      { kind: 'custom' },
      null,
      { kind: 'merge', ids: ['n', 'n'] },
      { ...demoSplit, confirm: { a: 32 } },
    ]) {
      hand.reviews[0].edits = [wrong]
      await expect(readBatches({ lanes: [[file(hand)]] })).rejects.toThrow('拆合记录无效')
    }
    hand.reviews[0].status = 'constructor'
    await expect(readBatches({ lanes: [[file(hand)]] })).rejects.toThrow('审核状态')
  })
})

it('双批三线表与 Markdown 按组内计数汇总，单图不生成参照分数', async () => {
  const data = batchDemo(1),
    original = data.rows[0]
  const one = {
    sample_id: 'one',
    documents: [{ id: 'd', text: '鱼' }],
    mentions: [{ id: 'm', document: 'd', entity_id: 'n', start: 0, end: 1 }],
    graph: { nodes: [{ id: 'n' }] },
    evidence: {},
  }
  const rows = [original, { ...original, id: 'one', group: { original: one, reference: one } }]
  const session = await BatchSession.open('review', rows, fixture().port)
  const output = unzipSync(new Uint8Array(await session.export('zip').arrayBuffer()))
  const tex = strFromU8(output['summary.tex'])
  expect(tex).toContain('Pairwise & 0.6667 & 0.5000 & 0.5714')
  expect(tex).toContain('B-cubed & 0.9000 & 0.8667 & 0.8830')
  expect(tex).toContain('Endpoint accuracy & 0.1429')
  expect(strFromU8(output['summary.md'])).toContain('双端正确 1 / 7')
  const standalone = await BatchSession.open(
    'solo',
    [{ ...original, id: 'one', group: { original: one } }],
    fixture().port,
  )
  const zip = unzipSync(new Uint8Array(await standalone.export('zip').arrayBuffer()))
  expect(strFromU8(zip['summary.tex'])).not.toContain('B-cubed')
})
