import { expect, test as base, type Page } from '@playwright/test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { button, exportData, offline } from './workbench'
import { indexGroup } from '../src/core/groups'

type Mock = { url: string; calls: { body: any; path?: string }[] }
const test = base.extend<{ local: Mock }>({
  local: async ({ context, page, baseURL }, use) => {
    const calls: Mock['calls'] = [],
      unexpected: string[] = [],
      errors: string[] = []
    const server = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,cache-control,pragma')
      res.setHeader('Access-Control-Allow-Private-Network', 'true')
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      let data = ''
      for await (const c of req) data += c
      const body = JSON.parse(data)
      calls.push({ body, path: req.url })
      if (body.model === 'wait') return
      if (body.model === 'oversize') {
        res.write('字'.repeat(49000))
        res.end('字'.repeat(49000))
        return
      }
      const payload = JSON.parse(body.messages[1].content)
      const isMerge = payload.mentions.some((m: { cluster: string }) => m.cluster === 'C2')
      const draft = isMerge
        ? {
            cause: 'SOURCE_INCONSISTENCY',
            action: 'MERGE',
            reason: '机构别名可合并',
            groups: [],
            merge_ids: ['C1', 'C2'],
            evidence: ['S1', 'S2'],
          }
        : {
            cause: 'IDENTITY_CONFLICT',
            action: 'SPLIT',
            reason: '研究员与编剧分属两个身份',
            groups: [['M1'], ['M2']],
            merge_ids: [],
            evidence: ['S1', 'S2'],
          }
      if (body.model === 'invalid') draft.evidence = ['S99']
      if (body.model === 'keep') Object.assign(draft, { action: 'KEEP', groups: [], merge_ids: [] })
      const message = { content: JSON.stringify(draft) }
      res.setHeader('Content-type', 'application/json')
      res.end(JSON.stringify(req.url === '/api/chat' ? { message } : { choices: [{ message }] }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    context.on('request', (r) => {
      if (
        /^https?:/.test(r.url()) &&
        !r.url().startsWith(baseURL!) &&
        !r.url().startsWith(url + '/') &&
        !r.url().startsWith(url.replace('127.0.0.1', 'localhost') + '/')
      )
        unexpected.push(r.url())
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    try {
      await use({ url, calls })
      expect(errors).toEqual([])
      expect(unexpected).toEqual([])
    } finally {
      server.closeAllConnections()
      server.close()
    }
  },
})
async function open(page: Page, standalone = false) {
  await page.goto(standalone ? offline : '/')
  await button(page, '导入数据').click()
  await page.locator('.group-entry').click()
  await expect(page.locator('.cluster-item')).toHaveCount(6)
  await button(page, '本机冲突诊断').click()
  await expect(page.getByLabel('启用本机模型')).not.toBeChecked()
  await page.getByLabel('启用本机模型').check()
  await expect(page.locator('.diagnosis-scope')).toContainText('高风险候选 2')
}
for (const standalone of [false, true]) {
  test(
    (standalone ? '单文件 Ollama' : '网页 llama-server') +
      ' · 预览、严格结构化返回、提及与关系经人工确认才变更',
    async ({ page, local }) => {
      await open(page, standalone)
      if (standalone) await page.getByLabel('本机服务').selectOption('ollama')
      await page.getByLabel('接口地址').fill(local.url)
      await page.getByLabel('模型名称').fill('mock-7B')
      await page.getByLabel('API Key').fill('mock-token')
      await page.locator('.diagnosis summary').click()
      const scope = await page.locator('.diagnosis pre').innerText()
      expect(scope).toContain('舞台剧')
      expect(scope).not.toMatch(/N01|D01|m4|DEMO-01|设备简讯|开放数据/)
      expect(local.calls).toHaveLength(0)
      await button(page, '诊断本组 · 2').click()
      await expect(page.locator('.diagnosis [role=status]')).toHaveText('完成 2 / 2')
      expect(local.calls).toHaveLength(2)
      const req = local.calls[0]
      expect(req.path).toBe(standalone ? '/api/chat' : '/v1/chat/completions')
      expect(JSON.parse(req.body.messages[1].content)).toEqual(JSON.parse(scope))
      const schema = standalone ? req.body.format : req.body.response_format.json_schema.schema
      expect(schema.additionalProperties).toBe(false)
      expect(schema.properties.cause.enum).toHaveLength(6)
      expect(JSON.stringify(req.body)).not.toMatch(/DEMO-01|mock-token|N01|D01|开放数据/)
      await expect(page.locator('.ai-draft blockquote')).toHaveCount(2)
      await expect(page.locator('.ai-draft')).toContainText('研究员与编剧')
      await page.getByLabel('诊断候选簇').selectOption('1')
      await expect(page.locator('.ai-draft')).toContainText('建议合并')
      await page.getByLabel('诊断候选簇').selectOption('0')
      await button(page, '按建议预填拆分').click()
      await expect(page.getByLabel('拆分提及 m4')).toBeChecked()
      await expect(page.getByLabel('冲突溯因')).toHaveValue('IDENTITY_CONFLICT')
      await expect(button(page, '撤销')).toBeDisabled()
      const before = indexGroup(JSON.parse((await exportData(page, '清洗后图谱')).bytes.toString()))
      expect(before.edges[0].head).toBe(before.edges[2].head)
      await page.keyboard.press('s')
      await expect(page.getByRole('dialog')).toContainText('确认人工修订')
      await button(page, '返回核对').click()
      await expect(button(page, '撤销')).toBeDisabled()
      await page.locator('.split-form .primary').click()
      await button(page, '确认提交修订').click()
      await expect(page.locator('.group-docs footer')).toContainText('2 条边已重分配')
      await expect(page.locator('.draft-warning')).toHaveCount(0)
      await button(page, '本机冲突诊断').click()
      await expect(page.locator('.diagnosis-scope')).toContainText('高风险候选 1')
      await button(page, '诊断当前候选').click()
      await button(page, '按建议预填合并').click()
      await expect(page.getByLabel('合并簇 N02')).toBeChecked()
      await expect(page.getByLabel('合并簇 N06')).toBeChecked()
      await page.keyboard.press('m')
      await expect(page.getByLabel('合并溯因')).toHaveValue('SOURCE_INCONSISTENCY')
      await page.getByLabel('合并溯因').selectOption('UNKNOWN')
      await button(page, '确认提交修订').click()
      await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
      await button(page, '本机冲突诊断').click()
      await expect(page.locator('.diagnosis-scope')).toContainText('没有需要诊断')
      await expect(button(page, '诊断当前候选')).toBeDisabled()
      await page.reload()
      await expect(page.locator('.group-docs footer')).toContainText('4 条边已重分配')
      await button(page, '本机冲突诊断').click()
      await expect(page.getByLabel('启用本机模型')).not.toBeChecked()
      await page.getByLabel('启用本机模型').check()
      await expect(page.getByLabel('API Key')).toHaveValue('')
      expect(local.calls).toHaveLength(3)
    },
  )
}
test('冲突诊断 · 远程拒绝、幻觉拦截、中止、保留建议均不产生修订', async ({ page, local }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await open(page, true)
  await page.getByLabel('本机服务').selectOption('compatible')
  await page.getByLabel('接口地址').fill('https://example.invalid/v1')
  await page.getByLabel('模型名称').fill('invalid')
  await button(page, '诊断当前候选').click()
  await expect(page.getByRole('alert')).toContainText('本机')
  expect(local.calls).toHaveLength(0)
  await page.getByLabel('接口地址').fill(local.url)
  await button(page, '诊断当前候选').click()
  await expect(page.getByRole('alert')).toContainText('证据句')
  await expect(page.locator('.ai-draft')).toHaveCount(0)
  await page.getByLabel('模型名称').fill('wait')
  await button(page, '诊断当前候选').click()
  await expect.poll(() => local.calls.length).toBe(2)
  await button(page, '停止诊断').click()
  await expect(page.locator('.diagnosis [role=status]')).toContainText('已停止')
  await page.getByLabel('模型名称').fill('keep')
  await button(page, '诊断当前候选').click()
  await expect(page.locator('.ai-draft')).toContainText('建议保留')
  await expect(page.locator('.ai-draft button')).toHaveCount(0)
  expect(await page.locator('dialog').evaluate((n) => n.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByLabel('模型名称').fill('wait')
  await button(page, '诊断当前候选').click()
  await expect.poll(() => local.calls.length).toBe(4)
  await button(page, '关闭').click()
  await expect(button(page, '撤销')).toBeDisabled()
  await button(page, '关系').click()
  await expect(page.locator('.dual-network')).toBeVisible()
  await button(page, '本机冲突诊断').click()
  await expect(page.locator('.ai-draft')).toHaveCount(0)
  await page.getByLabel('启用本机模型').uncheck()
  await expect(page.getByLabel('接口地址')).toHaveCount(0)
})

test('离线诊断 · 本机地址提示、分块响应上限与重试', async ({ page, local }) => {
  await open(page, true)
  await page.getByLabel('接口地址').fill(local.url.replace('127.0.0.1', '[::1]'))
  await page.getByLabel('模型名称').fill('oversize')
  await button(page, '诊断当前候选').click()
  await expect(page.getByRole('alert')).toContainText('localhost')
  expect(local.calls).toHaveLength(0)
  await page.getByLabel('接口地址').fill(local.url.replace('127.0.0.1', 'localhost'))
  await button(page, '诊断当前候选').click()
  await expect(page.getByRole('alert')).toContainText('响应过大')
  await expect(page.locator('.ai-draft')).toHaveCount(0)
  await page.getByLabel('模型名称').fill('keep')
  await button(page, '诊断当前候选').click()
  await expect(page.locator('.ai-draft')).toContainText('建议保留')
  expect(local.calls).toHaveLength(2)
})
