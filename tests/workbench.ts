import { test as base, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const offline = pathToFileURL('standalone/SpanAudit.html').href
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ context, page, baseURL }, use) => {
      const errors: string[] = [],
        external: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      context.on('request', (r) => {
        const u = r.url()
        if (/^(https?|wss?):/.test(u) && (!u.startsWith(baseURL!) || page.url().startsWith('file:')))
          external.push(u)
      })
      await use()
      expect(errors, 'Console / 脚本异常').toEqual([])
      expect(external, '外部请求').toEqual([])
    },
    { auto: true },
  ],
})
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export function input(data: unknown, name = 'input.json') {
  return {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)),
  }
}
export async function enter(page: Page, fromFile = false) {
  if (fromFile) await page.context().setOffline(true)
  await page.goto(fromFile ? offline : '/')
  await expect(page.locator('.sample')).toHaveCount(40)
}
export async function exportData(page: Page, label: string) {
  await button(page, '导出').click()
  const ready = page.waitForEvent('download')
  await page.locator('.export-card').filter({ hasText: label }).click()
  const file = await ready
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
