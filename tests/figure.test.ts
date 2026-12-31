import { it, expect, describe } from 'vitest'
import { crc32 } from 'node:zlib'
import { demoMerge, demoSplit, scenario } from '../src/core/batchDemo'
import { groupReview } from '../src/core/groupReview'
import { dualDemo } from '../src/core/dualDemo'
import { emptyHistory } from '../src/core/groupEdit'
import { lineage, editRows } from '../src/core/lineage'
import {
  figureModels,
  neighborhood,
  noHidden,
  sidesOf,
  type FigModel,
  type DiagramOptions,
} from '../src/core/figure'
import {
  bounds,
  dragNode,
  fitCaption,
  intersects,
  routePath,
  avoidLabels,
  type Panel,
} from '../src/core/diagramGeometry'
import { diagramLayout, makeDiagram, crossings } from '../src/core/diagramLayout'
import { legend, printPng, rasterDimensions, palette, stroke } from '../src/core/print'

const options = (): DiagramOptions => ({ mode: 'edit', depth: 0, hidden: noHidden() })
const revised = () => groupReview(scenario(0), { past: [demoSplit, demoMerge], future: [] })
const empty: FigModel = { nodes: [], edges: [], seeds: [] }
function checkBoxes(panel: Panel) {
  const labels = [...panel.nodes, ...panel.edges]
  expect(
    labels.flatMap((box, i) =>
      labels
        .slice(0, i)
        .filter((other) => intersects(box, other, 0))
        .map((other) => [other.id, box.id]),
    ),
  ).toEqual([])
  for (const b of labels) {
    expect(b.x - b.width / 2).toBeGreaterThanOrEqual(0)
    expect(b.y - b.height / 2).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width / 2).toBeLessThanOrEqual(panel.width)
    expect(b.y + b.height / 2).toBeLessThanOrEqual(panel.height)
  }
  for (const e of panel.edges) {
    expect(routePath(e.points)).not.toMatch(/NaN|Infinity/)
    expect(routePath(e.points)).toContain(' L ')
  }
}
describe('拆合血缘与多版本关系图', () => {
  it('明确区分原错误边、别名边、新端点、合并节点与无改动边', () => {
    const v = revised(),
      { a, b, rows } = figureModels(v, options())
    expect(rows.filter((r) => r.moved).map((r) => r.a?.id)).toEqual(['r3', 'r4', 'r6', 'r7'])
    expect(a.edges.filter((e) => e.event === 'moved').map((e) => e.id)).toEqual(['r3', 'r4'])
    expect(a.edges.filter((e) => e.event === 'alias').map((e) => e.id)).toEqual(['r6', 'r7'])
    expect(b.edges.filter((e) => e.event === 'moved')).toHaveLength(4)
    expect(a.nodes.find((n) => n.change === 'split')?.id).toBe('N01')
    expect(b.nodes.find((n) => n.change === 'merged')?.id).toBe('N02')
    const scores = figureModels(v, { ...options(), mode: 'ab' })
    expect(scores.a.edges.filter((e) => e.event === 'bad')).toHaveLength(6)
    expect(figureModels(v, { ...options(), mode: 'result' }).rows.every((r) => !r.head && !r.tail)).toBe(true)
  })
  it('跨标注员全量改名不会产生虚假改接，单独更改端点和增删关系均可回溯', () => {
    const v = groupReview(dualDemo().rows[0].group!, {
      past: [{ kind: 'adopt', side: 'B', unit: 'all' }],
      future: [],
    })
    const { a, b } = v.dual!.plan
    expect(sidesOf(v, 'ab')).toEqual([a, b])
    expect(figureModels(v, { ...options(), mode: 'ab' }).rows.filter((r) => r.head || r.tail)).toHaveLength(6)
    expect(
      figureModels(v, { ...options(), mode: 'result' }).rows.filter((r) => r.head || r.tail),
    ).toHaveLength(6)
    const renamed = structuredClone(a)
    for (const m of renamed.mentions) m.entity = 'X' + m.entity
    for (const c of renamed.clusters) c.id = 'X' + c.id
    for (const e of renamed.edges) {
      e.head = 'X' + e.head
      e.tail = 'X' + e.tail
    }
    expect(editRows(a, renamed, true).every((e) => !e.moved)).toBe(true)
    expect(lineage(a, renamed).inherit.size).toBe(a.clusters.length)
    renamed.edges[0].tail = 'XN03'
    renamed.edges[0].tailPin = 'm3'
    renamed.edges.pop()
    renamed.edges.push({ ...renamed.edges[1], predicate: '新增', id: 'extra' })
    const rows = editRows(a, renamed, true)
    expect(rows[0]).toMatchObject({ head: false, tail: true, moved: true })
    expect(rows.filter((r) => !r.b).map((r) => r.a?.id)).toEqual(['r7'])
    expect(rows.filter((r) => !r.a).map((r) => r.b?.id)).toEqual(['extra'])
    const task = { ...v, current: renamed }
    const { a: old, b: next } = figureModels(task, options())
    expect(old.edges[0].event).toBe('previous')
    expect(next.edges.some((e) => e.event === 'B')).toBe(true)
    expect(old.edges.some((e) => e.event === 'A')).toBe(true)
  })
  it('严格限制一跳/两跳，隐藏是双向剪枝，切换视图不改原始图谱', () => {
    const v = groupReview(scenario(0), { past: [demoSplit], future: [] })
    const backup = structuredClone(v)
    const seeds = new Set(['N01'])
    const first = neighborhood(v.original, seeds, 1, [])
    expect(first.has('N03')).toBe(true)
    expect(first.has('N06')).toBe(false)
    expect(neighborhood(v.original, seeds, 2, []).has('N06')).toBe(true)
    expect(neighborhood(v.original, seeds, 2, ['N03']).has('N06')).toBe(false)
    const options1 = { ...options(), depth: 1 as const }
    const scope = figureModels(v, options1)
    expect(scope.a.nodes).toHaveLength(5)
    expect(scope.b.nodes).toHaveLength(6)
    expect(scope.rows).toHaveLength(5)
    const trimmed = figureModels(v, { ...options1, hidden: { a: ['N04'], b: ['N04'] } })
    expect(trimmed.rows).toHaveLength(3)
    expect(trimmed.b.edges.some((e) => e.head === 'N04' || e.tail === 'N04')).toBe(false)
    expect(v).toEqual(backup)
    const raw = groupReview({ original: scenario(0).original }, emptyHistory())
    expect(figureModels(raw, options1).hasCore).toBe(false)
    expect(() => sidesOf(raw, 'ab')).toThrow('对照图')
  })
})
describe('坐标避让与视图交互', () => {
  it('同一输入排版可重现，原图和修订图均无标签覆盖或路径交叉', () => {
    const d = makeDiagram(revised(), options())
    expect(d).toEqual(makeDiagram(revised(), options()))
    for (const panel of [d.left, d.right]) {
      checkBoxes(panel)
      expect(crossings(panel)).toBe(0)
      const layer = panel.nodes[0]
      const peer = panel.nodes[1]
      const blocked = dragNode(panel, layer.id, { x: peer.x - layer.x, y: peer.y - layer.y })
      expect(blocked).toBe(panel)
      const moved = dragNode(panel, layer.id, { x: 44, y: -102 })
      expect(moved.nodes[0].x).toBe(layer.x + 44)
      expect(moved.edges.some((e, i) => routePath(e.points) !== routePath(panel.edges[i].points))).toBe(true)
      expect(bounds(moved.nodes, moved.edges).height).toBeGreaterThan(0)
    }
  })
  it('多语种长标签、并行边、自环、循环、相同名称和孤立点', () => {
    const graph: FigModel = {
      nodes: Array.from({ length: 12 }, (_, i) => ({
        id: 'v' + i,
        name: 'graph🙂中文'.repeat(6),
        error: false,
        change: 'plain',
      })),
      edges: Array.from({ length: 21 }, (_, i) => ({
        id: 'e' + i,
        head: 'v' + (i % 8),
        tail: 'v' + ((i * i) % 9),
        event: 'both',
        lane: 'both',
        predicate: '多语言消歧边测量'.repeat(2),
      })),
      seeds: [],
    }
    const { left, right } = diagramLayout(graph, empty)
    checkBoxes(left)
    expect(left.nodes).toHaveLength(12)
    expect(right.nodes).toHaveLength(0)
    expect(left.nodes.every((n) => n.caption.endsWith('…'))).toBe(true)
    expect(left.edges.filter((e) => e.head === e.tail).length).toBeGreaterThan(1)
    expect(fitCaption('🚢'.repeat(27), 15, 55).caption).not.toMatch(/[\ud800-\udfff]/u)
    const c = left.nodes[0]
    const label = {
      ...left.edges[0],
      x: c.x,
      y: c.y,
      points: [
        { x: c.x, y: c.y },
        { x: c.x, y: c.y },
      ],
    }
    const placed = avoidLabels([c], [label, label])
    expect(intersects(placed[0], c)).toBe(false)
    expect(intersects(placed[0], placed[1])).toBe(false)
    const isolated = diagramLayout({ ...graph, edges: [] }, empty)
    checkBoxes(isolated.left)
  })
  it('按主题动态生成图例，颜色与线型区分，可排除无关项', () => {
    const keys = ['alias', 'cross', 'moved', 'merged', 'both']
    const paper = legend('paper', true, keys),
      dark = legend('dark', true, keys)
    expect(paper).toHaveLength(5)
    expect(dark.map((v) => v.color)).not.toEqual(paper.map((v) => v.color))
    expect(new Set(paper.map((v) => v.color)).size).toBe(5)
    expect(paper.some((v) => v.node)).toBe(true)
    expect(legend('dark', false, ['A', 'B', 'bad'])).toHaveLength(3)
    expect(stroke(palette.paper, 'a', 'moved').dash).not.toEqual(stroke(palette.paper, 'a', 'alias').dash)
  })
})
describe('PNG 打印尺寸和校验', () => {
  it('2× 与 180 mm × 300 dpi，替换已有 pHYs，原始 IDAT 不变且校验正确', () => {
    expect(rasterDimensions(1600, 600, 'png')).toEqual({ width: 3200, height: 1200 })
    expect(rasterDimensions(1600, 600, 'print')).toEqual({ width: 2126, height: 797 })
    expect(() => rasterDimensions(18000, 4000, 'png')).toThrow('过大')
    const input = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    const out = Buffer.from(printPng(input))
    expect(out.length).toBe(input.length + 21)
    expect(out.subarray(37, 41).toString()).toBe('pHYs')
    expect(out.readUInt32BE(41)).toBe(11811)
    expect(out.readUInt32BE(45)).toBe(11811)
    expect(out[49]).toBe(1)
    expect(out.readUInt32BE(50)).toBe(crc32(out.subarray(37, 50)))
    expect(out.subarray(54)).toEqual(input.subarray(33))
    expect(Buffer.from(printPng(out))).toEqual(out)
    expect(() => printPng(input.subarray(1))).toThrow()
    expect(() => printPng(input.subarray(0, 52))).toThrow()
    expect(() => printPng(input.subarray(0, 33))).toThrow()
  })
})
