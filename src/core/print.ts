import type { EventKind, Side } from './figure'
export type Theme = 'paper' | 'dark'
export type ImageFormat = 'svg' | 'png' | 'print'
export const palette = {
  dark: {
    background: '#10141b',
    ink: '#edf4fc',
    muted: '#a2b2c7',
    border: '#364253',
    node: '#1c2430',
    line: '#677f98',
    core: '#ac9ee8',
    merged: '#66e4bb',
    both: '#9db3cc',
    A: '#ffc174',
    B: '#ac9bf8',
    bad: '#ff8894',
    moved: '#75caff',
    alias: '#cbb1ff',
    previous: '#ff9e73',
    caption: '#161e29',
  },
  paper: {
    background: '#ffffff',
    ink: '#142c42',
    muted: '#435970',
    border: '#c2cdd8',
    node: '#f5f8fb',
    line: '#698099',
    core: '#684f9c',
    merged: '#007054',
    both: '#51677d',
    A: '#9e5b0b',
    B: '#6f4bb0',
    bad: '#b33328',
    moved: '#005599',
    alias: '#674495',
    previous: '#9a4423',
    caption: '#ffffff',
  },
} as const
export type Colors = (typeof palette)[Theme]
export function stroke(c: Colors, side: Side, event: EventKind) {
  return {
    color: event === 'moved' && side === 'a' ? c.bad : c[event],
    dash:
      event === 'alias'
        ? '2 4'
        : event === 'previous'
          ? '9 3 2 3'
          : event === 'moved' && side === 'a'
            ? '7 4'
            : event === 'B'
              ? '3 4'
              : event === 'A'
                ? '10 4'
                : undefined,
  }
}
export function legend(theme: Theme, before: boolean, kinds: string[]) {
  const c = palette[theme]
  const entry = (label: string, side: Side, e: EventKind, node = false) => ({
    label,
    key: node ? 'merged' : e === 'moved' && side === 'a' ? 'cross' : e,
    ...stroke(c, side, e),
    node,
  })
  const captions = before
    ? [
        entry('原错误跨身份边', 'a', 'moved'),
        entry('别名归并前的边', 'a', 'alias'),
        entry('原端点', 'a', 'previous'),
        entry('重分配后的边', 'b', 'moved'),
        { ...entry('合并归并节点', 'b', 'both', true), color: c.merged },
        entry('保留边', 'a', 'both'),
        entry('移除边', 'a', 'A'),
        entry('新增边', 'b', 'B'),
      ]
    : [
        entry('端点分歧', 'a', 'bad'),
        entry('一致关系', 'a', 'both'),
        entry('A 独有', 'a', 'A'),
        entry('B 独有', 'b', 'B'),
        { ...entry('B 侧归并节点', 'b', 'both', true), color: c.merged },
      ]
  return captions.filter((s) => kinds.includes(s.key))
}
export function rasterDimensions(width: number, height: number, format: 'png' | 'print') {
  // A 180 mm wide figure occupies 2126 px at 300 dots per inch.
  const w = format === 'print' ? Math.round((180 * 300) / 25.4) : Math.round(width * 2)
  const h = Math.round((w * height) / width)
  if (!Number.isFinite(h) || w <= 0 || h <= 0 || w > 16384 || h > 16384 || w * h > 40000000)
    throw Error('图谱过大，请缩小子图范围或导出 SVG')
  return { width: w, height: h }
}
function pngCrc(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const b of bytes) {
    crc ^= b
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}
// PNG pHYs stores pixels per metre. Replace the browser's default chunk,
// before the first IDAT, without re-encoding or resampling any image pixels.
export function printPng(input: Uint8Array) {
  const bad = () => Error('PNG 数据不完整')
  if (input.length < 33 || ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => input[i] === v)) throw bad()
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const chunk = new Uint8Array(21)
  const p = new DataView(chunk.buffer)
  p.setUint32(0, 9)
  chunk.set([112, 72, 89, 115], 4)
  const ppm = Math.round(300 / 0.0254)
  p.setUint32(8, ppm)
  p.setUint32(12, ppm)
  chunk[16] = 1
  p.setUint32(17, pngCrc(chunk.subarray(4, 17)))
  const out = new Uint8Array(input.length + chunk.length)
  out.set(input.subarray(0, 8))
  let pos = 8,
    offset = 8,
    hasData = false
  while (pos + 12 <= input.length) {
    const end = pos + view.getUint32(pos) + 12
    const type = String.fromCharCode(...input.subarray(pos + 4, pos + 8))
    if (end > input.length || (pos === 8 && (type !== 'IHDR' || end !== 33))) throw bad()
    if (type !== 'pHYs') {
      out.set(input.subarray(pos, end), offset)
      offset += end - pos
    }
    if (type === 'IHDR') {
      out.set(chunk, offset)
      offset += chunk.length
    }
    if (type === 'IDAT') hasData = true
    if (type === 'IEND' && hasData && end === input.length) return out.slice(0, offset)
    pos = end
  }
  throw bad()
}
