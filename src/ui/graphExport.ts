import { legend, palette, printPng, rasterDimensions, type ImageFormat, type Theme } from '../core/print'
import { fitCaption } from '../core/diagramGeometry'
export function saveDownload(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 15000)
}

const ns = 'http://www.w3.org/2000/svg'
const font = 'Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif'
const el = (tag: string, props: Record<string, number | string>) => {
  const v = document.createElementNS(ns, tag)
  for (const [key, value] of Object.entries(props)) v.setAttribute(key, String(value))
  return v
}
// Use the reviewed node coordinates, but frame all visible content rather
// than cropping to a transient screen zoom. Only SVG primitives are cloned.
export function prepareFigure(container: HTMLElement, theme: Theme, before: boolean, title: string) {
  const diagrams = [...container.querySelectorAll<SVGSVGElement>('svg.network')]
  if (diagrams.length !== 2) throw Error('请等待两侧图谱加载')
  const color = palette[theme]
  const width = 1600,
    margin = 32,
    top = 117,
    gap = 32
  const panelWidth = (width - 2 * margin - gap) / 2
  const boxes = diagrams.map((svg) => svg.querySelector<SVGGElement>('[data-camera]')!.getBBox())
  const w = Math.max(362, ...boxes.map((b) => b.width)) + 50
  const h = Math.max(185, ...boxes.map((b) => b.height)) + 48
  const panelHeight = Math.ceil((h * panelWidth) / w)
  const height = top + panelHeight + 82
  const root = el('svg', {
    width,
    height,
    viewBox: '0 0 ' + width + ' ' + height,
    'font-family': font,
    'data-theme': theme,
    'text-rendering': 'geometricPrecision',
  })
  root.append(el('rect', { width, height, fill: color.background }))
  const text = (value: string, x: number, y: number, size: number, fill: string, bold = false) => {
    const label = el('text', { x, y, fill, 'font-size': size, 'font-weight': bold ? 600 : 400 })
    label.textContent = value
    root.append(label)
  }
  text(fitCaption(title, 25, width - 2 * margin).caption, margin, 43, 25, color.ink, true)
  root.append(
    el('line', { x1: margin, x2: width - margin, y1: 63, y2: 63, stroke: color.border, 'stroke-width': 1.4 }),
  )
  diagrams.forEach((svg, i) => {
    const box = boxes[i],
      x = margin + i * (panelWidth + gap)
    const copy = svg.cloneNode(true) as SVGSVGElement
    copy.querySelector('[data-camera]')!.removeAttribute('transform')
    copy.querySelectorAll('[tabindex],[role]').forEach((node) => {
      node.removeAttribute('tabindex')
      node.removeAttribute('role')
      node.removeAttribute('aria-label')
    })
    copy.setAttribute('x', String(x))
    copy.setAttribute('y', String(top))
    copy.setAttribute('width', String(panelWidth))
    copy.setAttribute('height', String(panelHeight))
    copy.setAttribute('viewBox', [box.x + (box.width - w) / 2, box.y + (box.height - h) / 2, w, h].join(' '))
    const caption = svg.closest('article')!.querySelector('h3')!.textContent!
    text(
      fitCaption((i ? '(b)   ' : '(a)   ') + caption, 21, panelWidth - 14).caption,
      x,
      101,
      21,
      color.ink,
      true,
    )
    root.append(copy)
  })
  root.append(
    el('line', { x1: width / 2, x2: width / 2, y1: 78, y2: top + panelHeight, stroke: color.border }),
  )
  root.append(
    el('line', { x1: margin, x2: width - margin, y1: height - 70, y2: height - 70, stroke: color.border }),
  )
  const symbols = legend(
    theme,
    before,
    [...container.querySelectorAll('[data-legend]')].map((n) => n.getAttribute('data-legend')!),
  )
  symbols.forEach(({ label, color: ink, node, dash }, i) => {
    const step = Math.min(264, (width - 2 * margin) / symbols.length)
    const x = (width - step * symbols.length) / 2 + i * step + 12,
      y = height - 35
    if (node) {
      for (const inset of [0, 4])
        root.append(
          el('rect', {
            x: x + inset,
            y: y - 11 + inset,
            width: 41 - 2 * inset,
            height: 22 - 2 * inset,
            rx: 3,
            stroke: ink,
            'stroke-width': 1.7,
            fill: 'none',
          }),
        )
    } else {
      root.append(
        el('line', {
          x1: x,
          x2: x + 38,
          y1: y,
          y2: y,
          stroke: ink,
          'stroke-width': 3,
          'stroke-dasharray': dash ?? 'none',
        }),
      )
      root.append(el('path', { d: 'M ' + (x + 36) + ' ' + (y - 6) + ' l 11 6 l -11 6 Z', fill: ink }))
    }
    text(label, x + 57, y + 7, 18, color.ink)
  })
  const markup = new XMLSerializer().serializeToString(root)
  if (new DOMParser().parseFromString(markup, 'image/svg+xml').querySelector('parsererror'))
    throw Error('SVG 导出失败')
  return { svg: new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), width, height }
}
export async function exportDiagram(
  container: HTMLElement,
  theme: Theme,
  before: boolean,
  title: string,
  format: ImageFormat,
) {
  const { svg, width, height } = prepareFigure(container, theme, before, title)
  if (format === 'svg') return saveDownload(svg, '图谱对照.svg')
  const img = new Image()
  const url = URL.createObjectURL(svg)
  try {
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    Object.assign(canvas, rasterDimensions(width, height, format))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法创建本地画布，请改用 SVG')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    if (!blob) throw Error('PNG 生成失败')
    if (format === 'print') {
      const pixels = printPng(new Uint8Array(await blob.arrayBuffer()))
      saveDownload(new Blob([pixels], { type: 'image/png' }), '图谱对照-300dpi.png')
    } else saveDownload(blob, '图谱对照.png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
