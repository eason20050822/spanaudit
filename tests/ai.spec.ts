import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
for (const mode of ['web', 'standalone']) {
  test(
    mode + ' · AI 明确启动、只预审筛选快照、风险降序、刷新保持且密钥清空',
    async ({ page, context, baseURL }) => {
      const calls: string[] = [],
        errors: string[] = [],
        foreign: string[] = []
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
        let body = ''
        for await (const chunk of req) body += chunk
        calls.push(body)
        res.setHeader('Content-Type', 'application/json')
        const risk = { boundary: 15, link: 20, type: calls.length === 2 ? 99 : 42, reason: '复核本条类型' }
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(risk) } }] }))
      })
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const endpoint = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1/chat/completions'
      context.on('request', (r) => {
        if (/^https?:/.test(r.url()) && !r.url().startsWith(baseURL!) && r.url() !== endpoint)
          foreign.push(r.url())
      })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      try {
        await page.goto(mode === 'web' ? '/' : pathToFileURL('standalone/SpanAudit.html').href)
        await page.getByRole('link', { name: '评测看板' }).click()
        await page.getByRole('button', { name: '技术 → 设备 · 2' }).click()
        await expect(page.locator('.sample')).toHaveCount(2)
        const ids = await page.locator('.sample strong').allInnerTexts()
        const audit = page.getByRole('button', { name: 'AI 预审', exact: true })
        await audit.click()
        await expect(page.getByLabel('启用 AI 预审')).not.toBeChecked()
        await page.getByLabel('启用 AI 预审').check()
        await page.getByLabel('接口地址').fill(endpoint)
        await page.getByLabel('API Key').fill('dummy_test_only')
        expect(calls.length).toBe(0)
        await page.getByRole('button', { name: /开始预审/ }).click()
        await expect(page.locator('.audit-status')).toContainText('成功 2 / 2')
        expect(calls).toHaveLength(2)
        expect(calls.some((s) => s.includes('dummy_test_only'))).toBe(false)
        await page.getByRole('button', { name: '按风险排序' }).click()
        await expect(page.locator('h1')).toHaveText(ids[1])
        await expect(page.locator('.risk-card')).toContainText('复核本条类型')
        await expect(page.locator('.sample .risk-score')).toHaveText(['99', '42'])
        await page.keyboard.press('x')
        await expect(page.locator('.review-state')).toHaveText('存疑')
        await page.reload()
        await expect(page.locator('.risk-card')).toContainText('99 分')
        await audit.click()
        await expect(page.getByLabel('启用 AI 预审')).not.toBeChecked()
        await page.getByLabel('启用 AI 预审').check()
        await expect(page.getByLabel('API Key')).toHaveValue('')
        expect(calls.length).toBe(2)
        expect(errors).toEqual([])
        expect(foreign).toEqual([])
      } finally {
        server.closeAllConnections()
        server.close()
      }
    },
  )
}
