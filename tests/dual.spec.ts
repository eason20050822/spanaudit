import { expect, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { test, enter, button, input, exportData } from './workbench'
import { scenario } from '../src/core/batchDemo'
import { indexGroup } from '../src/core/groups'

async function openDual(page: Page, offline = false) {
  await enter(page, offline)
  await button(page, '导入数据').click()
  await page.locator('.dual-entry').click()
  await expect(page.getByTestId('decision-unit')).toHaveCount(2)
}
const decideButton = (page: Page) => page.locator('.group-actions .primary')
test('双审 · 离线逐簇采纳与回退、意见和全局 IAA 下钻', async ({ page }) => {
  await openDual(page, true)
  await expect(page.locator('.batch-row')).toHaveCount(4)
  await expect(page.getByLabel('组队列筛选')).toHaveValue('disputed')
  await expect(page.locator('.decision-columns').first().locator('.decision-col')).toHaveCount(3)
  await expect(page.locator('.agreement-scores b')).toHaveText(['57.1%', '87.0%', '14.3%', '—'])
  await page.locator('.decision-unit summary').first().click()
  await expect(page.locator('.decision-quote mark').first()).toHaveText('林舟')
  await expect(button(page, '确认自定义方案')).toBeDisabled()
  await button(page, '采纳 B 簇').first().click()
  await expect(decideButton(page)).toBeDisabled()
  await button(page, '采纳 A 簇').last().click()
  await expect(decideButton(page)).toBeEnabled()
  await page.keyboard.press('Control+z')
  await expect(decideButton(page)).toBeDisabled()
  await page.keyboard.press('Control+y')
  await expect(decideButton(page)).toBeEnabled()
  await page.keyboard.press('n')
  await page.getByLabel('组审核意见').fill('D02 为编剧，机构简称待查。')
  await page.getByLabel('组级冲突原因').selectOption('IDENTITY_CONFLICT')
  await button(page, '保存意见').click()
  await expect(page.locator('.review-caption')).toContainText('编剧')
  await page.keyboard.press('a')
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  await page.reload()
  await expect(page.locator('.decision-unit header').first()).toContainText('已采纳 B')
  await expect(page.locator('.review-caption')).toContainText('编剧')
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.agreement-scores b')).toHaveText(['90.9%', '96.9%', '73.8%', '0.280'])
  await expect(page.locator('.agreement-table tbody tr')).toHaveCount(6)
  await page.getByLabel('只看争议').check()
  await expect(page.locator('.agreement-table tbody tr')).toHaveCount(4)
  await button(page, '查看裁决 LAB-002').click()
  await expect(page.locator('.decision-unit h3')).toHaveText(['端点分歧'])
  await expect(page.locator('.agreement-scores b')).toHaveText(['100.0%', '100.0%', '85.7%', '—'])
  await button(page, '导出').click()
  await expect(page.locator('.export-card').filter({ hasText: '最终交付包' })).toBeDisabled()
  await expect(page.locator('.export-card').filter({ hasText: 'Adjudicated Gold' })).toBeDisabled()
  await button(page, '关闭').click()
  const zip = unzipSync((await exportData(page, '双审一致性报告')).bytes)
  expect(strFromU8(zip['agreement.md'])).toContain('机构简称待查')
  expect(strFromU8(zip['agreement.tex'])).toContain('\\bottomrule')
  expect(JSON.parse(strFromU8(zip['decisions.json'])).decisions[0].comparison.strategy).toBe('MIXED')
})
test('双审 · 独立 60 组盲审 JSON 与 ZIP 交接，三方错序导入、人工裁决与最终金标', async ({ page }) => {
  await enter(page)
  const raw = Array.from({ length: 60 }, (_, i) => scenario(i).original)
  raw[0].conflict_labels = { N02: 'UNKNOWN' }
  let left: Buffer, right: Buffer
  for (const i of [0, 1]) {
    await button(page, '导入数据').click()
    await page
      .locator('input[type=file]')
      .setInputFiles(input(i ? raw.slice().reverse() : raw, 'batch' + i + '.json'))
    await button(page, '开始审校').click()
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(page.locator('.group-name h1')).toContainText('batch' + i + '.json')
    await expect(page.locator('.batch-row')).toHaveCount(60)
    if (i) {
      await page.getByLabel('样本组', { exact: true }).selectOption('LAB-001')
      await expect(page.locator('.batch-row.selected')).toContainText('LAB-001')
      await page.getByLabel('拆分提及 m4').check()
      await page.keyboard.press('s')
      await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
    }
    await page.getByLabel('全选筛选结果').check()
    await button(page, '批量通过').click()
    await expect(page.locator('.batch-progress')).toContainText('已审 60')
    const file = await exportData(page, i ? '整批汇总包' : '盲审修订')
    if (!i) left = file.bytes
    else right = file.bytes
  }

  await button(page, '导入数据').click()
  await button(page, '批量文件与文件夹').click()
  await button(page, '双人裁决').click()
  const files = [
    input(raw, 'G0.json'),
    { name: 'review-A.json', mimeType: 'application/json', buffer: left! },
    { name: 'review-B.zip', mimeType: 'application/zip', buffer: right! },
  ]
  for (const [i, f] of files.entries()) {
    const chooser = page.waitForEvent('filechooser')
    await button(page, '选择文件').nth(i).click()
    await (await chooser).setFiles(f)
  }
  await button(page, '开始审校').click()
  await expect(page.locator('.batch-row')).toHaveCount(1)
  await expect(page.locator('.batch-progress')).toContainText('已审 59')
  await expect(page.locator('.batch-row')).toContainText('LAB-001')
  await button(page, '采纳 B 簇').click()
  await expect(decideButton(page)).toBeEnabled()
  await button(page, '自定义最终裁决').click()
  await page.getByLabel('合并簇 N02').check()
  await page.getByLabel('合并簇 N06').check()
  await page.keyboard.press('m')
  await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
  await button(page, '回到裁决确认方案').click()
  await expect(decideButton(page)).toBeDisabled()
  await button(page, '确认自定义方案').click()
  await expect(decideButton(page)).toBeEnabled()
  await decideButton(page).click()
  await expect(page.locator('.batch-progress')).toContainText('已审 60')
  await page.reload()
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  const gold = await exportData(page, 'Adjudicated Gold')
  expect(gold.name).toBe('Adjudicated Gold.json')
  const groups = JSON.parse(gold.bytes.toString())
  expect(groups).toHaveLength(60)
  expect(groups.slice(1)).toEqual(raw.slice(1))
  const pack = unzipSync((await exportData(page, '最终交付包')).bytes)
  expect(strFromU8(pack['Adjudicated Gold.json'])).toBe(gold.bytes.toString())
  expect(strFromU8(pack['agreement.md'])).toContain('已通过 60 组')
  expect(strFromU8(pack['agreement.tex'])).toContain('booktabs')
  expect(JSON.parse(strFromU8(pack['decisions.json'])).agreement.reasons.n).toBe(0)
  expect(JSON.parse(strFromU8(pack['decisions.json'])).decisions[0].units[0]).toMatchObject({
    id: 'u1',
    base: ['N01'],
  })
  const g = indexGroup(groups[0])
  expect(g.edges[0].head).not.toBe(g.edges[2].head)
  expect(g.edges[0].tail).toBe(g.edges[5].head)
})
test('双审 · 375px 离线端点改判，重新修改会取消通过', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openDual(page, true)
  await page.keyboard.press('j')
  await expect(page.locator('.decision-unit h3')).toHaveText(['端点分歧'])
  await button(page, '采纳 B 簇').click()
  await expect(decideButton(page)).toBeEnabled()
  await page.locator('.retarget summary').click()
  await page.getByLabel('关系端点', { exact: true }).selectOption('tail')
  await page.getByLabel('新支撑提及').selectOption('m2')
  await button(page, '更新端点').click()
  await expect(decideButton(page)).toBeDisabled()
  await button(page, '确认自定义方案').click()
  await decideButton(page).click()
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.status-badge')).toHaveText('待审')
  await expect(decideButton(page)).toBeDisabled()
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.agreement-table')).toBeVisible()
  expect(await page.locator('body').evaluate((n) => n.scrollWidth)).toBeLessThanOrEqual(375)
})
test('双审 · 单侧缺边强制整图对照，原因分歧可独立处理', async ({ page }) => {
  await enter(page)
  const { original, reference } = scenario(0)
  const b = structuredClone(original)
  ;(b.graph as { triples: unknown[] }).triples.pop()
  await button(page, '导入数据').click()
  await page
    .locator('input[type=file]')
    .setInputFiles([input(original, 'G0.json'), input(reference, 'A.json'), input(b, 'B.json')])
  await button(page, '双人裁决').click()
  await expect(page.locator('.batch-import section p')).toHaveText(['G0.json', 'A.json', 'B.json'])
  await button(page, '交换 A / B').click()
  await expect(page.locator('.batch-import section p')).toHaveText(['G0.json', 'B.json', 'A.json'])
  await button(page, '开始审校').click()
  await expect(page.locator('.decision-unit h3')).toHaveText('整图差异')
  await button(page, '采纳 B 整图').click()
  await decideButton(page).click()
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  expect(JSON.parse((await exportData(page, 'Adjudicated Gold')).bytes.toString())).toEqual([reference])
})

test('双审 · 300 组离线 JSONL 三方对照，批审进度与连续撤销重做', async ({ page }) => {
  await enter(page, true)
  const rows = Array.from({ length: 300 }, (_, i) => scenario(i))
  const side = (data: unknown[], name: string) =>
    input(data.map((v) => JSON.stringify(v)).join('\n'), name + '.jsonl')
  await button(page, '导入数据').click()
  await page.locator('input[type=file]').setInputFiles([
    side(
      rows.map((v) => v.original),
      'base',
    ),
    side(rows.map((v) => v.original).reverse(), 'review-A'),
    side(
      rows.map((v, i) => (i % 3 ? v.original : v.reference)),
      'review-B',
    ),
  ])
  await button(page, '双人裁决').click()
  await button(page, '开始审校').click()
  await expect(page.locator('.batch-progress')).toContainText('已审 200', { timeout: 12000 })
  await expect(page.locator('.batch-row')).toHaveCount(100)
  await button(page, '整组采纳 B').click()
  await expect(decideButton(page)).toBeEnabled()
  await page.evaluate(() => {
    for (const key of 'zyzyzyzyzy') window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }))
  })
  await expect(decideButton(page)).toBeEnabled()
  await expect(page.locator('.decision-unit header').first()).toContainText('已采纳 B')
  await decideButton(page).click()
  await expect(page.locator('.batch-progress')).toContainText('已审 201')
  await page.getByLabel('组队列筛选').selectOption('unresolved')
  await expect(page.locator('.batch-row')).toHaveCount(99)
  await page.reload()
  await expect(page.locator('.batch-row')).toHaveCount(99, { timeout: 12000 })
  await expect(page.locator('.batch-row.selected')).toContainText('LAB-004')
})

test('双审 · 人工合并原因与组级原因可独立交接，核对 κ 和标签争议', async ({ page }) => {
  await enter(page, true)
  const raw = scenario(0).original
  await button(page, '导入数据').click()
  await page.locator('input[type=file]').setInputFiles(input(raw))
  await button(page, '开始审校').click()
  await page.getByLabel('合并簇 N02').check()
  await page.getByLabel('合并簇 N06').check()
  const cause = page.getByLabel('合并冲突原因')
  await cause.selectOption('UNKNOWN')
  await page.getByLabel('合并簇 N06').uncheck()
  await page.getByLabel('合并簇 N06').check()
  await expect(cause).toHaveValue('')
  await cause.selectOption('SOURCE_INCONSISTENCY')
  await page.keyboard.press('m')
  await expect(page.locator('.group-docs footer')).toContainText('来源不一致')
  await page.keyboard.press('n')
  await page.getByLabel('组级冲突原因').selectOption('IDENTITY_CONFLICT')
  await button(page, '保存意见').click()
  await page.keyboard.press('a')
  await expect(page.locator('.status-badge')).toHaveText('已通过')
  const a = JSON.parse((await exportData(page, 'review.json')).bytes.toString())
  expect(a.reviews[0].edits[0]).toEqual({
    kind: 'merge',
    ids: ['N02', 'N06'],
    reason: 'SOURCE_INCONSISTENCY',
  })
  const b = structuredClone(a)
  b.reviews[0].reason = 'UNKNOWN'
  await button(page, '导入数据').click()
  await page
    .locator('input[type=file]')
    .setInputFiles([input(raw, 'base.json'), input(a, 'a.json'), input(b, 'b.json')])
  await button(page, '双人裁决').click()
  await button(page, '开始审校').click()
  await expect(page.locator('.agreement-scores b')).toHaveText(['100.0%', '100.0%', '100.0%', '0.400'])
  await expect(page.locator('.no-dispute')).toContainText('冲突原因有分歧')
  await button(page, '记录原因').click()
  await page.getByLabel('组审核意见').fill('同意 A 的解释')
  await page.getByLabel('组级冲突原因').selectOption('IDENTITY_CONFLICT')
  await button(page, '保存意见').click()
  await decideButton(page).click()
  const zip = unzipSync((await exportData(page, '最终交付包')).bytes)
  expect(strFromU8(zip['agreement.md'])).toContain('0.4000')
  expect(strFromU8(zip['agreement.tex'])).toContain('0.4000')
  const summary = JSON.parse(strFromU8(zip['decisions.json']))
  expect(summary.agreement.reasons).toEqual({ n: 3, same: 2, missing: 0, value: 0.4 })
  expect(summary.decisions[0].review.note).toEqual('同意 A 的解释')
})
