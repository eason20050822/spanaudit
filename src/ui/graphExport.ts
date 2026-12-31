export function saveDownload(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 15000)
}

// Serialize only SVG primitives and local marker references. Labels are always text nodes.
export async function exportDiagram(
  container: HTMLElement,
  title: string,
  legend: string,
  format: 'svg' | 'png',
) {
  const ns = 'http://www.w3.org/2000/svg'
  const root = document.createElementNS(ns, 'svg')
  root.setAttribute('font-family', 'Segoe UI, Microsoft YaHei, sans-serif')
  function text(value: string, x: number, y: number, color: string, size: number) {
    const el = document.createElementNS(ns, 'text')
    el.setAttribute('x', String(x))
    el.setAttribute('y', String(y))
    el.setAttribute('fill', color)
    el.setAttribute('font-size', String(size))
    el.textContent = value
    root.append(el)
  }
  const background = document.createElementNS(ns, 'rect')
  background.setAttribute('width', '100%')
  background.setAttribute('height', '100%')
  background.setAttribute('fill', '#10141b')
  root.append(background)
  text(title, 28, 36, '#eaf0fa', 20)
  text(legend, 28, 65, '#aab9d2', 14)
  const diagrams = Array.from(container.querySelectorAll<SVGSVGElement>('svg.network'))
  const w = Math.max(750, ...diagrams.map((el) => el.clientWidth))
  const h = Math.max(400, ...diagrams.map((el) => el.clientHeight))
  const width = w * diagrams.length,
    height = h + 128
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  root.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
  diagrams.forEach((el, i) => {
    const copy = el.cloneNode(true) as SVGSVGElement
    copy.setAttribute('x', String(w * i))
    copy.setAttribute('y', '113')
    copy.setAttribute('width', String(w))
    copy.setAttribute('height', String(h))
    copy.setAttribute('viewBox', '0 0 ' + el.clientWidth + ' ' + el.clientHeight)
    text(el.closest('article')!.querySelector('h3')!.textContent!, w * i + 28, 100, '#60e3bd', 16)
    root.append(copy)
  })
  const svg = new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml;charset=utf-8' })
  if (format === 'svg') return saveDownload(svg, '图谱对照.svg')
  const img = new Image()
  const url = URL.createObjectURL(svg)
  try {
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = width * 2
    canvas.height = height * 2
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    if (!blob) throw Error('PNG 生成失败')
    saveDownload(blob, '图谱对照.png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
