import { expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { batchDemo, scenario } from '../src/core/batchDemo'
import { button, enter, exportData, input, test } from './workbench'

test('批审 · 60 文件拖入、按筛选批量标记、意见与断点恢复、ZIP', async ({ page }) => {
  await enter(page, true)
  const groups = batchDemo().rows.map((r) => r.group!.original)
  await page.evaluate((items) => {
    const dt = new DataTransfer()
    items.forEach((item, i) =>
      dt.items.add(new File([JSON.stringify(item)], i + '.json', { type: 'application/json' })),
    )
    document.querySelector('.app')!.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }))
  }, groups)
  await expect(page.locator('.batch-import')).toContainText('60 个文件')
  await button(page, '开始审校').click()
  await expect(page.locator('.batch-row')).toHaveCount(60)
  await page.getByLabel('搜索组 ID 或意见').fill('LAB-01')
  await expect(page.locator('.batch-row')).toHaveCount(10)
  await page.getByLabel('全选筛选结果').check()
  await button(page, '批量通过').click()
  await expect(page.locator('.batch-progress')).toContainText('已审 10')
  const search = page.getByLabel('搜索组 ID 或意见')
  await search.clear()
  await page.keyboard.press('x')
  await expect(search).toHaveValue('x')
  await expect(page.locator('.batch-progress')).toContainText('存疑 0')
  await search.clear()
  await search.blur()
  await page.getByLabel('组队列筛选').selectOption('pending')
  await expect(page.locator('.batch-row')).toHaveCount(50)
  await page.getByLabel('组队列排序').selectOption('risk')
  await expect(page.locator('.g-commands')).toContainText('已存本机')
  await page.keyboard.press('x')
  await expect(page.locator('.batch-row')).toHaveCount(49)
  await expect(page.locator('.g-commands')).toContainText('已存本机')
  const next = await page.locator('.batch-row.selected + .batch-row strong').innerText()
  await page.keyboard.press('j')
  await expect(page.locator('.batch-row.selected')).toContainText(next)
  const id = await page.getByLabel('样本组', { exact: true }).inputValue()
  await page.keyboard.press('n')
  const note = page.getByLabel('组审核意见')
  await expect(note).toBeFocused()
  await note.fill('jkxsgm[] | 需要复核')
  await page.getByLabel('组级冲突原因').selectOption('SOURCE_INCONSISTENCY')
  await button(page, '保存意见').click()
  await expect(page.locator('.review-caption')).toContainText('需要复核')
  await page.reload()
  await expect(page.getByLabel('样本组', { exact: true })).toHaveValue(id)
  await expect(page.getByLabel('组队列筛选')).toHaveValue('pending')
  await expect(page.getByLabel('组队列排序')).toHaveValue('risk')
  await expect(page.locator('.batch-progress')).toContainText('存疑 1')
  const pkg = await exportData(page, '整批汇总包')
  expect(pkg.name).toMatch(/\.zip$/)
  const files = unzipSync(pkg.bytes)
  const json = JSON.parse(strFromU8(files['review.json']))
  expect(json.groups).toHaveLength(60)
  expect(json.reviews.filter((r: { status: string }) => r.status === 'approved')).toHaveLength(10)
  expect(json.reviews.find((r: { id: string }) => r.id === id)).toMatchObject({
    reason: 'SOURCE_INCONSISTENCY',
    note: 'jkxsgm[] | 需要复核',
  })
  expect(strFromU8(files['summary.md'])).toContain('已通过 10，待审 49，存疑 1')
  expect(strFromU8(files['summary.tex'])).toContain('\\toprule')
})
test('批审 · 组合键与筛选、连续切组、历史撤回和保留批次', async ({ page }) => {
  await enter(page)
  await button(page, '导入数据').click()
  await page.locator('.batch-entry').click()
  await expect(page.locator('.batch-row')).toHaveCount(60)
  await page.keyboard.press(']')
  await expect(page.locator('.doc-tabs button.on')).toHaveText('D01')
  await page.keyboard.press(']')
  await expect(page.locator('.doc-tabs button.on')).toHaveText('D02')
  await page.keyboard.press('[')
  await expect(page.locator('.doc-tabs button.on')).toHaveText('D01')
  await page.keyboard.press('a')
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  await page.getByLabel('拆分提及 m4').check()
  await page.keyboard.press('s')
  await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
  await expect(page.locator('.status-badge')).toHaveText('待审')
  await page.getByLabel('合并簇 N02').check()
  await page.getByLabel('合并簇 N06').check()
  await page.keyboard.press('m')
  await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
  await page.keyboard.press('Control+y')
  await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
  await page.keyboard.press('g')
  await expect(page.locator('.dual-network .graph-edge[data-event=moved]')).toHaveCount(8)
  await page.keyboard.press('g')
  await expect(page.locator('.cluster-layout')).toBeVisible()
  await page.getByLabel('组队列筛选').selectOption('edited')
  await expect(page.locator('.batch-row')).toHaveCount(1)
  await page.getByLabel('组队列筛选').selectOption('all')
  for (const key of 'jjjjjkk') await page.keyboard.press(key)
  await expect(page.getByLabel('样本组', { exact: true })).toHaveValue('LAB-004')
  await button(page, '导入数据').click()
  const f = scenario(0).original
  await page.locator('input[type=file]').setInputFiles([input(f), input(f, 'b.json'), input(f, 'c.json')])
  await button(page, '开始审校').click()
  await expect(page.getByRole('alert')).toContainText('重复样本组')
  await button(page, '关闭').click()
  await expect(page.getByLabel('样本组', { exact: true })).toHaveValue('LAB-004')
  await expect(page.locator('.batch-row')).toHaveCount(60)
})
test('批审 · 真实文件夹选择乱序对照，切换四种排序', async ({ page }, testInfo) => {
  const paths = [testInfo.outputPath('reference'), testInfo.outputPath('G0')]
  for (const dir of paths) await mkdir(dir, { recursive: true })
  const rows = batchDemo().rows
  for (const [i, r] of rows.entries()) {
    await writeFile(join(paths[0], i + '.json'), JSON.stringify(r.group!.reference))
    await writeFile(join(paths[1], 200 - i + '.json'), JSON.stringify(r.group!.original))
  }
  await enter(page)
  await button(page, '导入数据').click()
  await button(page, '批量文件与文件夹').click()
  await button(page, '双批对照').click()
  for (const [i, path] of paths.entries()) {
    const chooser = page.waitForEvent('filechooser')
    await button(page, '选择文件夹').nth(i).click()
    await (await chooser).setFiles(path)
    await expect(page.locator('.batch-import section').nth(i)).toContainText('60 个文件')
  }
  await button(page, '开始审校').click()
  await expect(page.locator('.batch-row')).toHaveCount(60)
  for (const sort of ['over', 'under', 'edges', 'risk']) {
    await page.getByLabel('组队列排序').selectOption(sort)
    await expect(page.locator('.batch-row').first()).toContainText('LAB-00')
  }
  await page.getByLabel('组队列筛选').selectOption('issues')
  await expect(page.locator('.batch-row')).toHaveCount(45)
  await page.locator('.batch-row button').first().click()
  await expect(page.getByLabel('样本组', { exact: true })).toHaveValue('LAB-005')
})
test('批审 · 300 组离线恢复与 375px 队列开合', async ({ page }) => {
  await enter(page, true)
  await button(page, '导入数据').click()
  await page
    .locator('input[type=file]')
    .setInputFiles(
      input(
        Array.from({ length: 300 }, (_, i) => JSON.stringify(scenario(i).original)).join('\n'),
        '300.jsonl',
      ),
    )
  await button(page, '开始审校').click()
  await expect(page.locator('.batch-row')).toHaveCount(300)
  await page.getByLabel('样本组', { exact: true }).selectOption('LAB-300')
  await expect(page.locator('.batch-row.selected')).toContainText('LAB-300')
  await page.keyboard.press('x')
  await expect(page.locator('.status-badge')).toHaveText('存疑')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.reload()
  await expect(page.locator('.status-badge')).toHaveText('存疑')
  await button(page, '组队列').click()
  await page.getByLabel('组队列筛选').selectOption('flagged')
  await expect(page.locator('.batch-row')).toHaveCount(1)
  await page.locator('.batch-row button').click()
  await expect(page.locator('.batch-queue')).toHaveCount(0)
  expect(await page.locator('body').evaluate((n) => n.scrollWidth)).toBeLessThanOrEqual(375)
})

test('批审 · 同一事件循环连续切组和交错标记，无漏写或串组', async ({ page }) => {
  await enter(page, true)
  await button(page, '导入数据').click()
  await page.locator('.batch-entry').click()
  await expect(page.locator('.batch-row')).toHaveCount(60)
  await page.evaluate(() => {
    for (const key of 'ajxj'.repeat(10))
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
  await expect(page.getByLabel('样本组', { exact: true })).toHaveValue('LAB-021')
  await expect(page.locator('.batch-progress')).toContainText('已审 10')
  await expect(page.locator('.batch-progress')).toContainText('存疑 10')
  await page.reload()
  const json = JSON.parse((await exportData(page, 'review.json')).bytes.toString())
  expect(json.reviews.slice(0, 21).map((r: { status: string }) => r.status)).toEqual([
    ...Array(10).fill(['approved', 'flagged']).flat(),
    'pending',
  ])
})
