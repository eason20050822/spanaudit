import { test as base, expect, type Page } from '@playwright/test'
import { groupDemo } from '../src/core/groupDemo'
import { topology, record } from '../src/core/groups'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const offline = pathToFileURL('standalone/SpanAudit.html').href
const test = base.extend<{ guard: void }>({
  guard: [
    async ({ context, page, baseURL }, use) => {
      const errors: string[] = [],
        external: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (e) => {
        if (e.type() === 'error') errors.push(e.text())
      })
      context.on('request', (r) => {
        const url = r.url()
        if (/^(https?|wss?):/.test(url) && (!url.startsWith(baseURL!) || page.url().startsWith('file:')))
          external.push(url)
      })
      await use()
      expect(errors, 'Console / 脚本异常').toEqual([])
      expect(external, '外部网络请求').toEqual([])
    },
    { auto: true },
  ],
})
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const go = async (page: Page, path = '/') => {
  await page.goto(path)
  await expect(page.locator('h1')).toHaveText('PET-001')
  await expect(page.locator('.sample')).toHaveCount(40)
}
async function download(page: Page, format: string) {
  await button(page, '导出').click()
  const ready = page.waitForEvent('download')
  await page.locator('.export-card').filter({ hasText: format }).click()
  const file = await ready
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') }
}
async function load(page: Page, files: { name: string; data: string }[]) {
  await button(page, '导入数据').click()
  await page
    .locator('input[type=file]')
    .setInputFiles(files.map((f) => ({ name: f.name, mimeType: 'text/plain', buffer: Buffer.from(f.data) })))
  await expect(button(page, '开始审校')).toBeVisible()
}
test('40 条示例、嵌套、不重排原文、悬浮与版本进度隔离', async ({ page }) => {
  await go(page)
  const panels = page.locator('.passage')
  expect(await panels.first().textContent()).toEqual(await panels.last().textContent())
  await panels.first().locator('mark').first().hover()
  await expect(page.getByRole('tooltip')).toContainText('KG-10001')
  await page.mouse.move(0, 0)
  await page.getByText('仅看差异').click()
  await expect(page.locator('.diff-table tbody tr')).toHaveCount(2)
  await page.getByText('仅看差异').click()
  await page.keyboard.press('j')
  await expect(page.locator('h1')).toHaveText('PET-002')
  await panels.first().locator('mark').filter({ hasText: '碳酸盐岩' }).hover()
  await expect(page.locator('[role=tooltip] .tip-item')).toHaveCount(2)
  await page.mouse.move(0, 0)
  await page.keyboard.press('k')
  await page.keyboard.press('a')
  await expect(page.locator('.review-state')).toHaveText('采纳左侧')
  await page.getByLabel('右侧版本').selectOption({ label: 'Model B' })
  await expect(page.locator('.review-state')).toHaveText('未审核')
  await page.getByLabel('右侧版本').selectOption({ label: 'Model A' })
  await expect(page.locator('.review-state')).toHaveText('采纳左侧')
})
for (const mode of ['网页', '断网单文件']) {
  test(mode + ' · 键盘流、IndexedDB 恢复、报告与清洗结果', async ({ page, context }) => {
    if (mode === '断网单文件') await context.setOffline(true)
    await go(page, mode === '网页' ? '/' : offline)
    await page.keyboard.press('b')
    await page.keyboard.press('n')
    await expect(page.locator('#note')).toBeFocused()
    await page.keyboard.insertText('消歧复核 | 链接到油田')
    await page.keyboard.press('Escape')
    await page.keyboard.press('j')
    await expect(page.locator('h1')).toHaveText('PET-002')
    await page.keyboard.press('x')
    await expect(page.locator('.review-state')).toHaveText('存疑')
    await page.keyboard.press('j')
    await page.keyboard.press('a')
    await expect(page.locator('.review-state')).toHaveText('采纳左侧')
    await expect(page.locator('.progress-text strong')).toHaveText('3')
    await page.reload()
    await expect(page.locator('h1')).toHaveText('PET-003')
    await page.keyboard.press('k')
    await expect(page.locator('.review-state')).toHaveText('存疑')
    await page.keyboard.press('k')
    await expect(page.locator('#note')).toHaveValue('消歧复核 | 链接到油田')
    await expect(page.locator('.review-state')).toHaveText('采纳右侧')
    const md = await download(page, '.md')
    expect(md.name).toBe('实体标注审核意见汇总.md')
    expect(md.text).toContain('消歧复核 \\| 链接到油田')
    expect(md.text).toContain('PET-002')
    expect(md.text).toContain('84.3%')
    const clean = await download(page, '.jsonl')
    const rows = clean.text
      .trim()
      .split('\n')
      .map((r) => JSON.parse(r))
    expect(rows).toHaveLength(40)
    expect(rows[0].entities[0].kb_name).toBe('塔里木油田')
    expect(rows[0].relations[0].head).toBe('KG-10006')
    expect(rows[1].entities[1].mention).toBe('碳酸盐岩储层')
    expect(rows[2].entities[2].label).toBe('技术')
  })
}
test('混淆矩阵、零单元格与差异柱子逐一定位到样本', async ({ page }) => {
  await go(page)
  const metrics = page.getByRole('link', { name: '评测看板' })
  await metrics.click()
  await expect(page.locator('.score strong')).toHaveText(['84.3%', '90.1%', '78.6%', '0.7315'])
  await button(page, '技术 → 设备 · 2').click()
  await expect(page.locator('.sample')).toHaveCount(2)
  await expect(page.locator('h1')).toHaveText('PET-003')
  await expect(page.locator('.reset-filter')).toContainText('技术 → 设备')
  await metrics.click()
  await button(page, '技术 → 资源 · 0').click()
  await expect(page.locator('.no-match')).toContainText('没有符合条件')
  await metrics.click()
  const bars = page.locator('.recharts-bar-rectangle path')
  await expect(bars).toHaveCount(6)
  await bars.nth(3).click()
  await expect(page.locator('.reset-filter')).toContainText('链接错误')
  await expect(page.locator('.sample')).toHaveCount(9)
})
test('审核筛选、搜索和阈值组合', async ({ page }) => {
  await go(page)
  await page.locator('.queue-tabs button').nth(1).click()
  await expect(page.locator('.sample')).toHaveCount(33)
  await button(page, '高级筛选').click()
  await page.getByLabel('差异类型', { exact: true }).selectOption('LINK_ERROR')
  await page.getByLabel('实体类别').selectOption('地区')
  await page.getByLabel('置信度', { exact: true }).fill('41')
  await expect(page.locator('.sample')).toHaveCount(0)
  await page.getByLabel('置信度', { exact: true }).fill('42')
  await page.getByLabel('搜索样本').fill('KG-10006')
  await expect(page.locator('.sample')).toHaveCount(1)
  await page.locator('.queue-tabs button').nth(0).click()
  await page.locator('.queue-tabs button').nth(2).click()
  await page.keyboard.press('x')
  await expect(page.locator('h1')).toHaveText('PET-002')
  await expect(page.locator('.sample')).toHaveCount(39)
})
test('双文件拖入、乱序对齐、清洗、切换示例与恢复', async ({ page }) => {
  await go(page)
  await page.evaluate(() => {
    const transfer = new DataTransfer()
    const row = (id: string) => ({
      id,
      text: '致密砂岩',
      spans: [{ start: 0, end: 4, type: '地质体', entity_id: id }],
      triples: [{ id }],
    })
    transfer.items.add(new File([[row('t1'), row('t2')].map((x) => JSON.stringify(x)).join('\n')], 'a.jsonl'))
    transfer.items.add(new File([JSON.stringify([row('t2'), row('t3')])], 'b.json'))
    document
      .querySelector('.app')!
      .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }))
  })
  await button(page, '开始审校').click()
  await expect(page.locator('h1')).toHaveText('t1')
  await expect(page.locator('.sample')).toHaveCount(3)
  await expect(page.locator('.diff-table')).toContainText('漏标')
  await page.keyboard.press('j')
  await expect(page.locator('.diff-table')).toContainText('完全一致')
  await page.keyboard.press('x')
  await expect(page.locator('.review-state')).toHaveText('存疑')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('t2')
  await button(page, '导入数据').click()
  await page.locator('.project-link').first().click()
  await expect(page.locator('h1')).toHaveText('PET-001')
  await button(page, '导入数据').click()
  await page.locator('.project-link').last().click()
  await expect(page.locator('h1')).toHaveText('t2')
  await expect(page.locator('.review-state')).toHaveText('存疑')
  const result = await download(page, '.jsonl')
  expect(JSON.parse(result.text.trim().split('\n')[2]).relations).toEqual([{ id: 't3' }])
})
test('手动映射、CSV 单文件、离线内嵌 Gold / Pred、错误不破坏进度', async ({ page, context }) => {
  await context.setOffline(true)
  await go(page, offline)
  await load(page, [{ name: 'a.csv', data: 'id,body,start,end,label\nz,石油,0,2,资源' }])
  await page.getByLabel('原文', { exact: true }).fill('body')
  await button(page, '开始审校').click()
  await expect(page.locator('h1')).toHaveText('z')
  await expect(page.locator('.version')).toHaveCount(1)
  await expect(page.locator('.diff-table')).toContainText('资源')
  await page.keyboard.press('a')
  await expect(page.locator('.review-state')).toHaveText('采纳左侧')
  await load(page, [{ name: 'bad.json', data: '[{"text":"x","entities":[{"start":2,"end":4}]}]' }])
  await button(page, '开始审校').click()
  await expect(page.getByRole('alert')).toContainText('偏移无效')
  await button(page, '关闭').click()
  await expect(page.locator('h1')).toHaveText('z')
  await load(page, [
    {
      name: 'b.jsonl',
      data: '{"id":"z2","text":"油田","gold":[{"start":0,"end":2,"label":"位置"}],"pred":[]}',
    },
  ])
  await button(page, '开始审校').click()
  await expect(page.locator('h1')).toHaveText('z2')
  await expect(page.locator('.diff-table')).toContainText('漏标')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('z2')
})
test('两万条离线 JSONL 跨页搜索、IDB 分块恢复与保存', async ({ page, context }) => {
  test.setTimeout(60000)
  await context.setOffline(true)
  await go(page, offline)
  await page.evaluate(() => {
    const x = new DataTransfer()
    const text = '油气藏'.repeat(96)
    const span = { start: 0, end: 3, type: '地质体', entity_id: 'G-001' }
    const data = Array.from({ length: 20000 }, (_, i) =>
      JSON.stringify({ id: 'R-' + i, text, gold: [span], pred: i === 19999 ? [] : [span] }),
    ).join('\n')
    x.items.add(new File([data], 'batch.jsonl'))
    document.querySelector('.app')!.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: x }))
  })
  await button(page, '开始审校').click()
  await expect(page.locator('.progress-text')).toContainText('20000', { timeout: 20000 })
  await expect(page.locator('.sample')).toHaveCount(60)
  await page.locator('.paging button').last().click()
  await expect(page.locator('h1')).toHaveText('R-60')
  await page.locator('.queue-tabs button').nth(1).click()
  await expect(page.locator('h1')).toHaveText('R-19999')
  await page.keyboard.press('x')
  await expect(page.locator('.review-state')).toHaveText('存疑')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('R-19999', { timeout: 15000 })
  await expect(page.locator('.review-state')).toHaveText('存疑')
  await page.getByLabel('搜索样本').fill('R-12345')
  await expect(page.locator('h1')).toHaveText('R-12345')
})
test('375px 手机审校、列表切换、看板和导出弹窗无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await go(page)
  const fits = async () =>
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('main,.topbar,.actionbar,dialog')].every(
            (el) => el.scrollWidth <= el.clientWidth,
          ),
      ),
    ).toBe(true)
  await fits()
  await button(page, '样本列表').click()
  await page.locator('.sample').nth(2).click()
  await expect(page.locator('h1')).toHaveText('PET-003')
  await page.locator('.flag').click()
  await expect(page.locator('.review-state')).toHaveText('存疑')
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.matrix')).toBeVisible()
  await fits()
  await button(page, '导出').click()
  await fits()
})
test('高清审校截图', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 930 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
  })
  await go(page, 'http://127.0.0.1:4187/')
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'docs/assets/review.png' })
  await page.close()
})

async function dragText(page: Page, text: string) {
  const box = await page.locator('.editor-text').evaluate((el, query) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    while (walker.nextNode()) {
      const node = walker.currentNode
      const start = node.textContent!.indexOf(query)
      if (start === -1) continue
      range.setStart(node, start)
      range.setEnd(node, start + query.length)
      const rect = range.getBoundingClientRect()
      return { left: rect.left + 2, right: rect.right - 2, y: rect.top + rect.height / 2 }
    }
    throw Error('没有找到测试选区')
  }, text)
  await page.mouse.move(box.left, box.y)
  await page.mouse.down()
  await page.mouse.move(box.right, box.y, { steps: 10 })
  await page.mouse.up()
}
test('离线拖选新增、重划、修改 KB、删除、刷新与精修导出优先', async ({ page, context }) => {
  await context.setOffline(true)
  await go(page, offline)
  await page.keyboard.press('e')
  await dragText(page, '渗透率')
  await expect(page.locator('.selection-line strong')).toHaveText('渗透率')
  await page.getByLabel('修正实体类型').fill('参数')
  await page.getByLabel('修正 KB ID').fill('KG-NEW')
  await button(page, '添加实体').click()
  await expect(page.locator('.review-state')).toHaveText('已精修')
  await page.locator('.editor-chips button').filter({ hasText: '塔里木盆地' }).click()
  await page.getByLabel('修正 KB ID').fill('KG-FIX')
  await page.getByLabel('修正实体类型').fill('盆地')
  await button(page, '应用修改').click()
  await page.locator('.editor-text mark').filter({ hasText: '水力压裂技术' }).click()
  await dragText(page, '水力压裂')
  await expect(page.locator('.selection-line strong')).toHaveText('水力压裂')
  await button(page, '应用修改').click()
  await page.locator('.editor-chips button').filter({ hasText: '微地震监测' }).click()
  await button(page, '删除实体').click()
  await expect(page.locator('.editor-chips button')).toHaveCount(6)
  await button(page, '撤销修改').click()
  await expect(page.locator('.editor-chips button')).toHaveCount(7)
  await button(page, '重做修改').click()
  await button(page, '完成精修').click()
  await expect(page.locator('.resolved-preview mark')).toHaveCount(5)
  await page.keyboard.press('b')
  await page.keyboard.press('n')
  await page.keyboard.insertText('修正后请复查')
  await page.keyboard.press('Escape')
  await expect(page.locator('.save-state')).toContainText('已自动保存')
  await page.reload()
  await expect(page.locator('.review-state')).toHaveText('已精修')
  await expect(page.locator('.resolved-preview mark')).toHaveCount(5)
  await expect(page.locator('#note')).toHaveValue('修正后请复查')
  const clean = JSON.parse((await download(page, '.jsonl')).text.split('\n')[0])
  expect(clean.entities.map((x: { mention: string }) => x.mention)).toEqual([
    '塔里木盆地',
    '储层',
    '水力压裂',
    '页岩气',
    '渗透率',
  ])
  expect(clean.entities[0]).toMatchObject({ kb_id: 'KG-FIX', label: '盆地' })
  expect(clean.relations[0].head).toBe('KG-FIX')
  expect(clean.entities.at(-1).kb_id).toBe('KG-NEW')
  expect((await download(page, '.md')).text).toContain('Resolved Gold')
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.score strong')).toHaveText(['84.3%', '90.1%', '78.6%', '0.7315'])
})
test('端点拖动自动保存，版本组合隔离，还原原版', async ({ page }) => {
  await go(page)
  await button(page, '编辑修正').click()
  await page.locator('.editor-text mark').nth(2).click()
  const grip = (await page.locator('.grip.end').boundingBox())!
  const mark = (await page.locator('.editor-text mark.editing').boundingBox())!
  await page.mouse.move(grip.x, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(mark.x + (mark.width * 2) / 3, mark.y + mark.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.review-state')).toHaveText('已精修')
  await expect(page.locator('.selection-line strong')).toHaveText('水力压裂')
  await page.keyboard.press('e')
  await page.getByLabel('右侧版本').selectOption({ label: 'Model B' })
  await expect(page.locator('.resolved-preview')).toHaveCount(0)
  await page.getByLabel('右侧版本').selectOption({ label: 'Model A' })
  await expect(page.locator('.resolved-preview')).toHaveCount(1)
  await button(page, '编辑修正').click()
  await button(page, '还原原版').click()
  await expect(page.locator('.review-state')).toHaveText('未审核')
})
test('三元组单样本与跨样本、拖拽缩放、原文证据与来源跳转', async ({ page }) => {
  await go(page)
  await page.locator('.tablebar button').nth(1).click()
  const nodes = page.locator('.graph-node'),
    edges = page.locator('.graph-edge')
  await expect(edges).toHaveCount(5)
  await expect(nodes).toHaveCount(6)
  await expect(page.locator('.graph-node[data-error]')).toHaveCount(2)
  for (const side of ['A', 'B', 'both'])
    await expect(page.locator('.graph-edge[data-side="' + side + '"]').first()).toBeVisible()
  await edges.first().locator('rect').click()
  await expect(page.locator('.support-text')).toContainText('塔里木盆地')
  await expect(page.locator('.sentence-hit').first()).toBeVisible()
  const before = await nodes.first().getAttribute('transform')
  const b = (await nodes.first().boundingBox())!
  await page.mouse.move(b.x + 18, b.y + 15)
  await page.mouse.down()
  await page.mouse.move(b.x + 65, b.y + 46, { steps: 4 })
  await page.mouse.up()
  expect(await nodes.first().getAttribute('transform')).not.toBe(before)
  const zoom = page.locator('.graph-zoom span')
  const z = await zoom.innerText()
  await button(page, '放大图谱').click()
  await expect(zoom).not.toHaveText(z)
  await button(page, '重置图谱').click()
  await button(page, '跨样本').click()
  await expect(page.locator('.graph-controls small')).not.toContainText('1 条样本')
  const linked = page.locator('.graph-edge[aria-label*="开采"]').first()
  await linked.locator('rect').click()
  await expect(page.locator('.origin-id')).toHaveText('PET-017')
  await page.locator('.origin-id').click()
  await expect(page.locator('h1')).toHaveText('PET-017')
})
test('科研预设识别、候选 ID、三元组证据与窄屏编辑器', async ({ page }) => {
  await go(page)
  const input = {
    sample_id: 'Z1',
    mention: { text: 'New York', start: 1, end: 2 },
    context: { full: '🚆 New York', left: '🚆', right: '' },
    gold_entity_id: 'g',
    candidates: [
      { entity_id: 'b', retrieval_rank: 2 },
      { entity_id: 'a', retrieval_rank: 1 },
    ],
  }
  await load(page, [{ name: 'z.jsonl', data: JSON.stringify(input) }])
  await expect(page.getByLabel('导入预设')).toHaveValue('zeshel')
  await button(page, '开始审校').click()
  await expect(page.locator('h1')).toHaveText('Z1')
  await expect(page.locator('.tag').last()).toHaveText('链接错误')
  await page.keyboard.press('e')
  await expect(page.locator('#resolved-ids option[value="b"]')).toHaveCount(1)
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.locator('.edit-panel')).toBeVisible()
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await load(page, [
    {
      name: 'kg.jsonl',
      data: JSON.stringify({ id: 'doc', text: '测试。甲在乙。', triples: [['甲', '位于', '乙']] }),
    },
  ])
  await expect(page.getByLabel('导入预设')).toHaveValue('kg')
  await button(page, '开始审校').click()
  await expect(page.locator('h1')).toHaveText('doc')
  await page.locator('.tablebar button').nth(1).click()
  await page.locator('.graph-edge rect').first().click()
  await expect(page.locator('.support-text')).toHaveText('甲在乙。')
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})
test('v2 关系与编辑截图', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1050 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
  })
  await go(page, 'http://127.0.0.1:4187/')
  await page.locator('.tablebar button').nth(1).click()
  await page.locator('.graph-edge rect').first().click()
  await page.mouse.move(0, 0)
  await expect(page.locator('.support-text')).toBeVisible()
  await page.screenshot({ path: 'docs/assets/graph.png' })
  await page.locator('.tablebar button').nth(0).click()
  await page.keyboard.press('e')
  await page.locator('.editor-text mark').nth(2).click()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: 'docs/assets/editor.png' })
  await page.close()
})

test('首帧可操作，标题出现当帧即可用快捷键', async ({ page, context }) => {
  await context.setOffline(true)
  await page.addInitScript(() => {
    const ready = new MutationObserver(() => {
      if (!document.querySelector('.studio h1')) return
      ready.disconnect()
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }))
    })
    ready.observe(document, { subtree: true, childList: true })
  })
  await page.goto(offline)
  await expect(page.locator('h1')).toHaveText('PET-002')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('PET-003')
})

const exampleGroup = groupDemo().rows[0].group!
async function groupStudio(page: Page) {
  await button(page, '导入数据').click()
  await page.locator('.group-entry').click()
  await expect(page.locator('.group-doc')).toHaveCount(3)
}
async function splitPerson(page: Page) {
  await page.getByLabel('拆分提及 m4').check()
  await page.getByPlaceholder('默认使用选中提及').fill('林舟 · 编剧')
  await page.getByLabel('冲突溯因').selectOption('IDENTITY_CONFLICT')
}
async function exportGraph(page: Page, format: string) {
  const wait = page.waitForEvent('download')
  await button(page, '导出 ' + format).click()
  const d = await wait
  expect(d.suggestedFilename()).toBe('图谱对照.' + format.toLowerCase())
  return readFile(await d.path())
}
test.describe('高清对照', () => {
  test.use({ deviceScaleFactor: 2 })
  test('多文档 · 断网拆分合并、刷新、重做、端点重排与原结构导出', async ({ page, context }) => {
    await context.setOffline(true)
    await go(page, offline)
    await groupStudio(page)
    await expect(page.locator('.cluster-mark.focus')).toHaveCount(2)
    await expect(page.locator('.cluster-item.active')).toContainText('疑似同名误合并')
    await button(page, 'D02').click()
    await expect(page.locator('.group-doc')).toHaveCount(1)
    await button(page, '全部文档').click()
    await splitPerson(page)
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/groups.png', animations: 'disabled' })
    await button(page, '拆分实体 · 1').click()
    await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
    await expect(page.locator('.cluster-item')).toHaveCount(7)
    await page.getByLabel('合并簇 N02').check()
    await page.getByLabel('合并簇 N06').check()
    await button(page, '合并实体 · 2').click()
    await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
    await button(page, '撤销').click()
    await expect(page.locator('.cluster-item')).toHaveCount(7)
    await page.reload()
    await expect(page.locator('.cluster-item')).toHaveCount(7)
    await button(page, '重做').click()
    await expect(page.locator('.cluster-item')).toHaveCount(6)
    await expect(page.locator('.cluster-item .g-alert')).toHaveCount(0)
    await page.getByRole('link', { name: '评测看板' }).click()
    await expect(page.locator('.g-scores strong')).toHaveText(['100.0%', '100.0%', '100.0%'])
    await button(page, 'A / B 原图').click()
    await expect(page.locator('.g-scores strong')).toHaveText(['57.1%', '87.0%', '14.3%'])
    const cleaned = JSON.parse((await download(page, '清洗后图谱.json')).text)
    expect(cleaned.evidence.node_mentions.N02).toEqual(['m2', 'm7', 'm9'])
    expect(cleaned.evidence.node_mentions.R001).toEqual(['m4'])
    expect(cleaned.evidence.node_mentions.N06).toBeUndefined()
    expect(cleaned.graph.triples[2].head).toBe('R001')
    expect(cleaned.graph.triples[5].head).toBe('N02')
    expect(cleaned.evidence.relations).toEqual(record(exampleGroup.original.evidence).relations)
    const log = JSON.parse((await download(page, '拆合记录.json')).text)
    expect(log.edits[0].reason).toBe('IDENTITY_CONFLICT')
    await button(page, '关系').click()
    await expect(page.locator('.dual-network .graph-edge[data-event=moved]')).toHaveCount(8)
    await expect(page.locator('.g-evidence mark')).toContainText('白帆剧团')
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'docs/assets/reassigned.png', animations: 'disabled' })
    const svg = (await exportGraph(page, 'SVG')).toString()
    expect(svg).toContain('Resolved Gold')
    expect(svg).toContain('data-event="moved"')
    expect(svg).toContain('arrow-right-moved')
    expect(svg).not.toContain('<script')
    const png = await exportGraph(page, 'PNG')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(3000)
    expect(png.length).toBeGreaterThan(15000)
    await button(page, '当前图 · A / B').click()
    await expect(page.locator('.dual-network .graph-edge[data-event=bad]')).toHaveCount(12)
  })
})
test('多文档 · 双文件反序导入、Pairwise 与 B³、错簇和端点下钻', async ({ page }) => {
  await go(page)
  await load(page, [
    { name: 'input.json', data: JSON.stringify(exampleGroup.original) },
    { name: 'reference.json', data: JSON.stringify(exampleGroup.reference) },
  ])
  await expect(page.getByLabel('导入预设')).toHaveValue('group')
  await expect(page.locator('.files button').first()).toContainText('reference.json')
  await button(page, '交换 A / B').click()
  await expect(page.locator('.files button').first()).toContainText('input.json')
  await button(page, '交换 A / B').click()
  await button(page, '开始审校').click()
  await expect(page.locator('.cluster-item')).toHaveCount(6)
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.g-scores strong')).toHaveText(['57.1%', '87.0%', '14.3%'])
  await expect(page.locator('.g-cases section').first()).toContainText('1 对')
  await expect(page.locator('.g-cases section').last()).toContainText('2 对')
  await page.locator('.g-cases button').filter({ hasText: 'N06' }).click()
  await expect(page.locator('.cluster-item')).toHaveCount(2)
  await expect(page.locator('.cluster-item.active')).toContainText('云研院')
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.endpoint-row')).toHaveCount(6)
  await page.locator('.endpoint-row').filter({ hasText: '创作' }).click()
  await expect(page.locator('.edge-details')).toContainText('头端错误')
  await expect(page.locator('.g-evidence mark')).toContainText('白帆剧团')
  await page
    .locator('.dual-network article')
    .last()
    .locator('.graph-edge')
    .filter({ hasText: '标定' })
    .locator('rect')
    .click()
  await expect(page.locator('.g-evidence mark')).toContainText('近岸')
})
test('多文档 · 单图缺失绑定不得静默拆分，切换组及导出数组时保存人工依据', async ({ page }) => {
  await go(page)
  const original = structuredClone(exampleGroup.original)
  delete record(topology(original).links.r3).head_mention
  await load(page, [
    { name: 'two.json', data: JSON.stringify([original, { ...exampleGroup.original, sample_id: 'other' }]) },
  ])
  await button(page, '开始审校').click()
  await page.locator('.cluster-item button').filter({ hasText: 'N01' }).click()
  await splitPerson(page)
  await expect(page.locator('.manual-bind')).toContainText('待人工确认')
  await expect(button(page, '拆分实体 · 1')).toBeDisabled()
  await page.getByLabel('确认 r3 head').selectOption('m4')
  await button(page, '拆分实体 · 1').click()
  await expect(page.locator('.cluster-item')).toHaveCount(7)
  await button(page, '下一组').click()
  await expect(page.locator('.cluster-item')).toHaveCount(6)
  await page.reload()
  await expect(page.getByLabel('样本组')).toHaveValue('other')
  await page.keyboard.press('k')
  await expect(page.getByLabel('样本组')).toHaveValue('DEMO-01')
  const both = JSON.parse((await download(page, '全部样本组.json')).text)
  expect(both[0].evidence.relations.r3.head_mention).toBe('m4')
  expect(both[0].graph.triples[2].head).toBe('R001')
  expect(both[1].graph.triples[2].head).toBe('N01')
})
test('多文档 · 375px 断网文档、指标与对比图无横向溢出', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await context.setOffline(true)
  await go(page, offline)
  await groupStudio(page)
  const check = async () =>
    expect(
      await page.evaluate(() =>
        Math.max(
          ...['body', '.group-work', '.cluster-layout', '.graph-review', '.group-report'].flatMap((q) =>
            Array.from(document.querySelectorAll(q), (n) => n.scrollWidth),
          ),
        ),
      ),
    ).toBeLessThanOrEqual(375)
  await check()
  await page.getByRole('link', { name: '评测看板' }).click()
  await expect(page.locator('.g-scores')).toBeVisible()
  await check()
  await button(page, '关系').click()
  await expect(page.locator('.dual-network svg.network')).toHaveCount(2)
  await check()
})

test('多文档 · 多组错序输入下从各组指标定位到指定样本', async ({ page }) => {
  await go(page)
  const { reference, original } = exampleGroup
  await load(page, [
    { name: 'gold.json', data: JSON.stringify([{ ...reference, group_id: 'other' }, reference]) },
    { name: 'pred.json', data: JSON.stringify([original, { ...original, sample_id: 'other' }]) },
  ])
  await button(page, '开始审校').click()
  await expect(page.getByLabel('样本组')).toHaveValue('other')
  await page.getByRole('link', { name: '评测看板' }).click()
  await button(page, '查看各组指标').click()
  const row = page.locator('.all-groups tbody tr').filter({ hasText: 'DEMO-01' })
  await expect(row).toContainText('57.1%')
  await row.locator('button').first().click()
  await expect(page.getByLabel('样本组')).toHaveValue('DEMO-01')
  await expect(page.locator('.cluster-item')).toHaveCount(1)
  await expect(page.locator('.cluster-item.active')).toContainText('疑似同名误合并')
})
