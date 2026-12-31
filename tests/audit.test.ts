import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import {
  defaults,
  validate,
  target,
  requestRisk,
  parseRisk,
  auditBatch,
  type Progress,
} from '../src/core/audit'
import { demo } from '../src/core/demo'

const calls: { path?: string; body: any; headers: IncomingHttpHeaders }[] = []
const scores = { boundary: 42, link: 96, type: 30, reason: '知识库链接疑似指向同名对象' }
const samples = demo()
  .rows.slice(0, 3)
  .map((row) => ({ row, diff: [] }))
const mock = createServer(async (req, res) => {
  let data = ''
  for await (const chunk of req) data += chunk
  const body = JSON.parse(data)
  calls.push({ body, path: req.url, headers: req.headers })
  if (req.url === '/slow') return
  if (req.url === '/redirect') {
    res.writeHead(302, { Location: '/trap' })
    res.end()
    return
  }
  if (req.url === '/broken') {
    res.end('invalid')
    return
  }
  if (req.url === '/deny' || (req.url === '/partial' && calls.length === 2)) {
    res.writeHead(req.url === '/deny' ? 401 : 503)
    res.end('internal server content')
    return
  }
  const message = { content: JSON.stringify(scores) }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(req.url === '/api/chat' ? { message } : { choices: [{ message }] }))
})
let address = ''
const config = (path = '') => ({
  ...defaults,
  enabled: true,
  endpoint: address + path,
  apiKey: 'sample-secret',
})
const signal = () => new AbortController().signal
beforeAll(async () => {
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  address = 'http://127.0.0.1:' + (mock.address() as AddressInfo).port
})
beforeEach(() => {
  calls.length = 0
})
afterAll(() => {
  mock.closeAllConnections()
  mock.close()
})
describe('显式启用、授权边界及数据最小化', () => {
  it('默认关闭，对 Mock 服务也不发请求', async () => {
    await expect(requestRisk(samples[0], [0, 1], { ...config(), enabled: false }, signal())).rejects.toThrow(
      '未启用',
    )
    expect(calls).toHaveLength(0)
  })
  it.each([
    'http://example.org',
    'https://bad@example.org',
    'javascript:foo',
    'http://localhost.evil.test',
    'https://example.org/v1?key=x',
    'https://example.org/#/auth',
  ])('拒绝非法接口 %s', (url) => {
    expect(() => target(url, 'compatible')).toThrow()
  })
  it('外部 HTTPS 需要单独同意，本机提供商禁止外部主机', () => {
    const c = { ...config(), endpoint: 'https://example.org/v1', allowRemote: true }
    expect(() => validate(c)).toThrow('本机')
    expect(() => validate({ ...c, provider: 'compatible', allowRemote: false })).toThrow('发送')
    expect(validate({ ...c, provider: 'compatible' }).url).toBe('https://example.org/v1/chat/completions')
    expect(() => validate({ ...config(), model: '' })).toThrow('模型名称')
  })
  it('llama-server 的兼容请求只带原文与 A/B 实体字段', async () => {
    const result = await requestRisk(samples[0], [0, 1], config(), signal())
    expect(result).toEqual({ ...scores, score: 96 })
    expect(calls).toHaveLength(1)
    const [{ headers, path, body }] = calls
    expect(path).toBe('/v1/chat/completions')
    expect(headers.authorization).toBe('Bearer sample-secret')
    expect(body.model).toBe('local')
    const content = JSON.parse(body.messages[1].content)
    expect(Object.keys(content)).toEqual(['text', 'annotations'])
    expect(content.annotations).toHaveLength(2)
    expect(content.annotations[1][0].kb_id).toBe('KG-10006')
    expect(JSON.stringify(body)).not.toMatch(/PET-001|sample-secret|relations|Model B/)
  })
  it('Ollama 原生 API 请求非流式 JSON，单文件不填充不存在的版本', async () => {
    const risk = await requestRisk(
      samples[0],
      [0, -1],
      { ...config(), provider: 'ollama', apiKey: '' },
      signal(),
    )
    expect(risk.score).toBe(96)
    expect(calls[0].headers.authorization).toBeUndefined()
    expect(calls[0].path).toBe('/api/chat')
    expect(calls[0].body).toMatchObject({ format: 'json', stream: false, options: { temperature: 0 } })
    expect(JSON.parse(calls[0].body.messages[1].content).annotations).toHaveLength(1)
  })
  it('拒绝跳转到未经配置的端点', async () => {
    await expect(requestRisk(samples[0], [0, 1], config('/redirect'), signal())).rejects.toThrow()
    expect(calls.map((c) => c.path)).toEqual(['/redirect'])
  })
})
describe('风险校验与批处理', () => {
  it('支持 Markdown 围栏、嵌套分数、截短过长理由', () => {
    const s = JSON.stringify({ scores, reason: '字'.repeat(999) })
    const r = parseRisk(
      String.fromCharCode(96).repeat(3) + 'json\n' + s + '\n' + String.fromCharCode(96).repeat(3),
    )
    expect(r.score).toBe(96)
    expect(r.reason).toHaveLength(240)
  })
  it.each([null, NaN, 101, -1, '90', {}, true])('拒绝错误的风险值 %j', (link) => {
    expect(() => parseRisk({ ...scores, link })).toThrow()
  })
  it('拒绝无理由和不可解析的模型回复', async () => {
    expect(() => parseRisk({ ...scores, reason: ' ' })).toThrow()
    expect(() => parseRisk('???')).toThrow()
    await expect(requestRisk(samples[0], [0, 1], config('/broken'), signal())).rejects.toThrow(/JSON/)
  })
  it('部分失败保留其余结果与进度', async () => {
    const ids: string[] = [],
      updates: Progress[] = []
    await auditBatch(
      samples,
      [0, 1],
      config('/partial'),
      signal(),
      async (id) => {
        ids.push(id)
      },
      (p) => updates.push(p),
    )
    expect(ids).toEqual(['PET-001', 'PET-003'])
    expect(updates.at(-1)).toMatchObject({
      completed: 2,
      total: 3,
      failed: 1,
      running: false,
      message: '模型接口返回 HTTP 503',
    })
  })
  it('认证失败停止队列，防止重复提交', async () => {
    const updates: Progress[] = []
    await auditBatch(
      samples,
      [0, 1],
      config('/deny'),
      signal(),
      async () => {},
      (p) => updates.push(p),
    )
    expect(calls.length).toBe(1)
    expect(updates.at(-1)?.failed).toBe(1)
  })
  it('超时与主动停止均能中止请求', async () => {
    await expect(requestRisk(samples[0], [0, 1], config('/slow'), signal(), 50)).rejects.toThrow('超时')
    const ctrl = new AbortController()
    const promise = requestRisk(samples[0], [0, 1], config('/slow'), ctrl.signal)
    ctrl.abort()
    await expect(promise).rejects.toThrow('停止')
  })
  it('停止当前批次不会继续读取下一条', async () => {
    const ctrl = new AbortController()
    await auditBatch(
      samples,
      [0, 1],
      config(),
      ctrl.signal,
      async () => ctrl.abort(),
      () => {},
    )
    expect(calls).toHaveLength(1)
  })
})
