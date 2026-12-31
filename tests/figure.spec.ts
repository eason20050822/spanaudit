import { expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { button, enter, input, test } from './workbench'
import { scenario } from '../src/core/batchDemo'
import { topology } from '../src/core/groups'

async function download(page: Page, cmd: string) {
  const ready = page.waitForEvent('download')
  await button(page, cmd).click()
  const file = await ready
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
async function prepare(page: Page, both = true) {
  await enter(page, true)
  await button(page, '导入数据').click()
  await page.locator('.group-entry').click()
  await page.getByLabel('拆分提及 m4').check()
  await page.getByPlaceholder('默认使用选中提及').fill('林舟 · 编剧')
  await page.getByLabel('冲突溯因').selectOption('IDENTITY_CONFLICT')
  await button(page, '拆分实体 · 1').click()
  await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
  if (both) {
    await page.getByLabel('合并簇 N02').check()
    await page.getByLabel('合并簇 N06').check()
    await button(page, '合并实体 · 2').click()
    await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
  }
  await button(page, '关系').click()
  await expect(page.locator('.dual-network .graph-edge')).toHaveCount(14)
}
async function verifyLabels(page: Page) {
  const collisions = await page.locator('.dual-network svg.network').evaluateAll((figures) =>
    figures.flatMap((svg) => {
      const boxes = Array.from(
        svg.querySelectorAll('.graph-edge rect, .graph-node rect:first-of-type'),
        (n) => n.getBoundingClientRect(),
      )
      const problems: string[] = []
      boxes.forEach((box, i) => {
        if (
          boxes
            .slice(0, i)
            .some(
              (b) =>
                Math.min(box.right, b.right) > Math.max(box.left, b.left) + 1 &&
                Math.min(box.bottom, b.bottom) > Math.max(box.top, b.top) + 1,
            )
        )
          problems.push('overlap ' + i)
      })
      for (const t of svg.querySelectorAll('.graph-node text,.graph-edge text')) {
        const r = t.parentElement!.querySelector('rect')!.getBoundingClientRect(),
          b = t.getBoundingClientRect()
        if (b.left < r.left - 1 || b.right > r.right + 1) problems.push('outside ' + t.textContent)
      }
      return problems
    }),
  )
  expect(collisions).toEqual([])
}
test.describe('论文图和双审交付素材', () => {
  test.use({ deviceScaleFactor: 2 })
  test('离线 · 真实 SVG、2× PNG、180 mm 300 DPI 与共享比例尺', async ({ page }) => {
    await prepare(page)
    await verifyLabels(page)
    const legends = page.locator('.figure-legend')
    await expect(legends).toContainText('原错误跨身份边')
    await expect(legends).toContainText('别名归并前的边')
    await expect(legends).not.toContainText('新增边')
    await expect(page.locator('.graph-node[data-change=merged]')).toHaveCount(1)
    const screen = (await download(page, '导出 SVG')).bytes.toString()
    expect(screen).toContain('data-theme="dark"')
    expect(screen).toContain('DEMO-01')
    const png = (await download(page, '导出 PNG')).bytes
    expect(png.readUInt32BE(16)).toBe(3200)
    const { name, bytes } = await download(page, '导出 300 DPI PNG')
    expect(name).toBe('图谱对照-300dpi.png')
    expect(bytes.readUInt32BE(16)).toBe(2126)
    const chunk = bytes.indexOf('pHYs')
    expect(chunk).toBeGreaterThan(0)
    expect(bytes.indexOf('pHYs', chunk + 1)).toBe(-1)
    expect(bytes.readUInt32BE(chunk + 4)).toBe(11811)
    expect(bytes.readUInt32BE(chunk + 8)).toBe(11811)
    expect(bytes[chunk + 12]).toBe(1)
    expect(bytes.readUInt32BE(chunk + 13)).toBe(crc32(bytes.subarray(chunk, chunk + 13)))
    await expect(button(page, '浅色论文')).toHaveAttribute('aria-pressed', 'true')
    await verifyLabels(page)
    const paper = (await download(page, '导出 SVG')).bytes.toString()
    expect(paper).toContain('data-theme="paper"')
    expect(paper).toContain('#ffffff')
    expect(paper).not.toMatch(/DEMO-01|<script|foreignObject|href=|外部|.jsonl/)
    expect(paper).toContain('原错误跨身份边')
    expect(paper).toContain('重分配后的边')
    expect(paper).toContain('合并归并节点')
    const result = await page.evaluate(
      async ({ paper, png }) => {
        const doc = new DOMParser().parseFromString(paper, 'image/svg+xml')
        const boxes = Array.from(doc.querySelectorAll('svg.network'), (s) =>
          s.getAttribute('viewBox')!.split(' ').slice(2),
        )
        const image = new Image()
        image.src = 'data:image/png;base64,' + png
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let blue = 0,
          red = 0
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] - pixels[i + 2] > 68) red++
          if (pixels[i + 2] - pixels[i] > 94) blue++
        }
        return { boxes, error: !!doc.querySelector('parsererror'), bg: [...pixels.slice(0, 4)], red, blue }
      },
      { paper, png: bytes.toString('base64') },
    )
    expect(result.error).toBe(false)
    expect(result.boxes).toHaveLength(2)
    expect(result.boxes[0]).toEqual(result.boxes[1])
    expect(result.bg).toEqual([255, 255, 255, 255])
    expect(result.red).toBeGreaterThan(500)
    expect(result.blue).toBeGreaterThan(500)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/paper.png', animations: 'disabled' })
    await writeFile('docs/assets/case-study.png', bytes)
  })
  test('深色审校台 · 批审、双审裁决与全批指标截图', async ({ page }) => {
    await enter(page)
    await button(page, '导入数据').click()
    await page.locator('.batch-entry').click()
    await expect(page.locator('.batch-row')).toHaveCount(60)
    await page.getByLabel('拆分提及 m4').check()
    await page.getByPlaceholder('默认使用选中提及').fill('林舟 · 编剧')
    await page.getByLabel('冲突溯因').selectOption('IDENTITY_CONFLICT')
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/batch.png', animations: 'disabled' })
    await button(page, '导入数据').click()
    await page.locator('.dual-entry').click()
    await expect(page.getByTestId('decision-unit')).toHaveCount(2)
    await button(page, '采纳 B 簇').first().click()
    await expect(page.locator('.dual-title')).toContainText('尚余 1 项')
    await page.locator('.decision-unit summary').first().click()
    await expect(page.locator('.decision-quote').first()).toBeVisible()
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/adjudication.png', animations: 'disabled' })
    await page.getByRole('link', { name: '评测看板' }).click()
    await expect(page.locator('.agreement-table tbody tr')).toHaveCount(6)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/agreement.png', animations: 'disabled' })
  })
})
test('一跳与两跳、手动隐藏、点击证据、拖拽和缩放后的 SVG', async ({ page }) => {
  await prepare(page, false)
  await button(page, '浅色论文').click()
  await page.getByLabel('核心子图范围').selectOption('1')
  await expect(page.locator('.graph-node')).toHaveCount(11)
  const one = (await download(page, '导出 SVG')).bytes.toString()
  expect(one).toContain('1 跳子图')
  expect(one).not.toContain('云研院')
  await page.getByLabel('核心子图范围').selectOption('2')
  await expect(page.locator('.graph-node')).toHaveCount(13)
  await button(page, '隐藏节点').click()
  await page.getByLabel('查找图谱节点').fill('白帆')
  await page.getByLabel('隐藏左侧节点 N04').check()
  await page.getByLabel('隐藏右侧节点 N04').check()
  await button(page, '应用筛选').click()
  await expect(page.locator('.graph-node')).toHaveCount(11)
  await expect(page.locator('.graph-edge')).toHaveCount(10)
  await expect(page.locator('.figure-sheet')).not.toContainText('白帆')
  await page
    .locator('.dual-network article')
    .last()
    .locator('.graph-edge')
    .filter({ hasText: '标定' })
    .locator('rect')
    .click()
  await expect(page.locator('.g-evidence mark')).toContainText('近岸')
  const node = page.locator('.graph-node').first()
  const box = (await node.boundingBox())!,
    before = await node.getAttribute('transform')
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 15, y + 15, { steps: 5 })
  await page.mouse.up()
  await expect(node).not.toHaveAttribute('transform', before!)
  const moved = await node.getAttribute('transform')
  await button(page, '放大图谱').first().click()
  const two = (await download(page, '导出 SVG')).bytes.toString()
  expect(two).not.toContain('白帆剧团')
  expect(two).toContain('云研院')
  expect(two).toContain(moved!)
  expect(two).not.toContain('scale(1.2)')
  await button(page, '重置图谱').first().click()
  await expect(node).toHaveAttribute('transform', before!)
  await button(page, '恢复全图').click()
  await expect(page.locator('.graph-node')).toHaveCount(13)
  await expect(page.locator('.graph-edge')).toHaveCount(14)
})
test('双人裁决图 · 三个视角联动，ID 全换名仍按提及追踪', async ({ page }) => {
  await enter(page)
  await button(page, '导入数据').click()
  await page.locator('.dual-entry').click()
  await button(page, '整组采纳 B').click()
  await expect(page.locator('.group-actions .primary')).toBeEnabled()
  await button(page, '关系').click()
  await expect(page.locator('.dual-network h3')).toHaveText(['原图 G0', '裁决方案'])
  await expect(page.locator('.dual-network .graph-edge[data-event=moved]')).toHaveCount(6)
  await button(page, '当前图 · A / B').click()
  await expect(page.locator('.dual-network h3')).toHaveText(['标注员 A', '标注员 B'])
  await expect(page.locator('.dual-network .graph-edge[data-event=bad]')).toHaveCount(12)
  await button(page, 'A / 裁决方案').click()
  await expect(page.locator('.dual-network h3')).toHaveText(['标注员 A', '裁决方案'])
  await verifyLabels(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await button(page, '浅色论文').click()
  await button(page, '隐藏节点').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await button(page, '应用筛选').click()
  expect(await page.locator('.graph-review').evaluate((n) => n.scrollWidth)).toBeLessThanOrEqual(375)
  await expect(page.locator('svg.network')).toHaveCount(2)
})
test('导出图不带文件名、语料段落和可执行标签，多语种长名称保留安全的原文提示', async ({ page }) => {
  const raw = scenario(0).original
  const t = topology(raw)
  t.nodes[0].label = 'Other & 中文 <script>window.out=true</script> / عربي 🚢'
  t.edges[0].relation = 'Research & <review> 2026 across groups'
  await enter(page)
  await button(page, '导入数据').click()
  await page.locator('input[type=file]').setInputFiles(input(raw, 'sensitive-source.json'))
  await button(page, '开始审校').click()
  await button(page, '关系').click()
  await expect(page.locator('.graph-node')).toHaveCount(12)
  await button(page, '浅色论文').click()
  await verifyLabels(page)
  const svg = (await download(page, '导出 SVG')).bytes.toString()
  expect(svg).toContain('&lt;script&gt;')
  expect(svg).not.toMatch(/<script|sensitive-source|LAB-001|首轮试验|onload=/)
  await page.getByLabel('核心子图范围').selectOption('1')
  await expect(page.locator('.graph-review')).toContainText('未检测到拆合')
  await expect(button(page, '导出 SVG')).toBeDisabled()
})
