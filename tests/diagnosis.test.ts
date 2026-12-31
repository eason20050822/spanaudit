import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { causes } from '../src/core/causes'
import { scenario, demoMerge, demoSplit } from '../src/core/batchDemo'
import { dualDemo } from '../src/core/dualDemo'
import { emptyHistory } from '../src/core/groupEdit'
import { groupReview } from '../src/core/groupReview'
import { diagnosticCases, makeContext, riskTargets } from '../src/core/diagnosticContext'
import {
  prefill,
  requestDiagnosis,
  schema,
  parseSuggestion,
  localAddress,
  type LocalModel,
  type Suggestion,
} from '../src/core/diagnosis'
import { defaults } from '../src/core/audit'

const view = () => groupReview(scenario(0), emptyHistory())
const [split, merge] = diagnosticCases(view()).map((t) => t.context!)
const proposal: Suggestion = {
  cause: 'IDENTITY_CONFLICT',
  action: 'SPLIT',
  reason: '场景与合作对象均不同。',
  groups: [['M1'], ['M2']],
  merge_ids: [],
  evidence: ['S1', 'S2'],
}
const alias: Suggestion = {
  cause: 'SOURCE_INCONSISTENCY',
  action: 'MERGE',
  reason: '上下文指向同一机构。',
  groups: [],
  merge_ids: ['C2', 'C1'],
  evidence: ['S1', 'S3'],
}
const keep: Suggestion = { ...proposal, action: 'KEEP', groups: [] }
describe('按风险簇提取最小上下文', () => {
  it('单簇与跨文档别名候选分开，文档、提及、实体均用请求内临时编号', () => {
    expect(split.ids).toEqual(['N01'])
    expect(merge.ids).toEqual(['N02', 'N06'])
    expect(split.payload.sentences.map((s) => s.doc)).toEqual(['D1', 'D2'])
    expect(split.payload.triples).toHaveLength(4)
    expect(merge.payload.triples).toHaveLength(3)
    expect(merge.payload.sentences.map((s) => s.text)).toContain('该院将于下月开放数据。')
    expect(JSON.stringify(split.payload)).not.toMatch(/LAB-|D0|N0|m4|开放数据|设备简讯|上演|公布结果|E0/)
    const solved = groupReview(scenario(0), { past: [demoSplit, demoMerge], future: [] })
    expect(riskTargets(solved)).toEqual([])
    const d = groupReview(dualDemo().rows[0].group!, emptyHistory())
    expect(riskTargets(d).map((t) => t.focus)).toContain('N01')
    expect(JSON.stringify(diagnosticCases(d).map((c) => c.context?.payload))).not.toMatch(
      /先保留|简称并回全称|am1|N01/,
    )
  })
  it('码点偏移、同句复用、过长样本限制与噪音句隔离', () => {
    const g = structuredClone(view().current)
    g.docs[0].text = '前文机密。🐳林舟在测试！后文机密。'
    g.mentions[0] = { ...g.mentions[0], start: 6, end: 8 }
    g.mentions.push({ ...g.mentions[0], id: 'other' })
    g.edges = Array.from({ length: 35 }, (_, i) => ({ ...g.edges[0], id: 'r' + i }))
    const packet = makeContext(g, split.target)
    expect(packet.payload.sentences[0].text).toEqual('🐳林舟在测试！')
    expect(packet.payload.sentences).toHaveLength(2)
    expect(packet.payload.mentions.at(-1)?.sentence).toBe('S1')
    expect(packet.omitted).toBe(3)
    expect(() => makeContext(g, { focus: 'N02', related: [], risk: 'over' })).toThrow('跨文档')
    g.mentions[0].surface = '文'.repeat(121)
    expect(() => makeContext(g, split.target)).toThrow('范围过大')
  })
  it('同一篇文档内的碎片不发送，无参照时按同名候选收集跨文档提及', () => {
    const v = view()
    v.reference = undefined
    v.alerts = { over: ['N04'], under: ['N02', 'N06'] }
    v.current.clusters[5].aliases.push('云川研究院')
    expect(riskTargets(v)).toEqual([{ focus: 'N02', risk: 'under', related: ['N06'] }])
    for (const m of v.current.mentions) m.doc = 'D01'
    expect(riskTargets(v)).toEqual([])
  })
})
describe('模型返回必须符合结构与当前候选范围', () => {
  it('六类原因、四种动作，提及映射保持真实 ID，未知建议无编辑入口', () => {
    expect(Object.keys(causes)).toHaveLength(6)
    for (const cause of Object.keys(causes))
      expect(parseSuggestion(JSON.stringify({ ...keep, cause }), split).cause).toBe(cause)
    const unresolved = parseSuggestion({ ...keep, action: 'UNRESOLVED' }, split)
    expect(() => prefill(split, unresolved)).toThrow('无法预填')
    expect(() => prefill(split, keep)).toThrow('无法预填')
    expect(prefill(split, proposal)).toEqual({
      kind: 'split',
      reason: proposal.cause,
      source: 'N01',
      members: ['m4'],
    })
    expect(prefill(split, proposal, 0).kind).toBe('split')
    expect(prefill(merge, alias)).toEqual({ kind: 'merge', reason: alias.cause, ids: ['N02', 'N06'] })
    expect(schema(merge).properties.groups.items.items.enum).toEqual(['M1'])
  })
  it.each([
    null,
    'no-json',
    '[]',
    '{"extra":1}',
    { ...proposal, extra: true },
    { ...proposal, cause: 'TEMPORAL_CONFLICT' },
    { ...proposal, cause: '__proto__' },
    { ...proposal, action: 'DELETE' },
    { ...proposal, action: 'KEEP' },
    { ...proposal, reason: '  ' },
    { ...proposal, reason: '🙃'.repeat(241) },
    { ...proposal, groups: [['M1']] },
    { ...proposal, groups: [['M1'], ['M1', 'M2']] },
    { ...proposal, groups: [['M1'], ['M3']] },
    { ...proposal, groups: [[], ['M1', 'M2']] },
    { ...proposal, merge_ids: ['C1'] },
    { ...proposal, merge_ids: ['C1', 'C2'] },
    { ...proposal, evidence: [] },
    { ...proposal, evidence: ['S3'] },
    { ...proposal, evidence: ['S1', 'S1'] },
    { ...proposal, groups: 'M1' },
    { ...keep, action: 'MERGE', merge_ids: ['C1'] },
  ])('无效字段、空组、幻觉引用和冲突指令被拒绝 · %#', (val) =>
    expect(() => parseSuggestion(val, split)).toThrow(),
  )
})
const calls: { body: any; headers: IncomingHttpHeaders; url?: string }[] = []
let origin = ''
const mock = createServer(async (req, res) => {
  let raw = ''
  for await (const c of req) raw += c
  calls.push({ body: JSON.parse(raw), headers: req.headers, url: req.url })
  if (req.url === '/hang') return
  if (req.url === '/redirect') {
    res.writeHead(307, { location: '/forbidden' })
    res.end()
    return
  }
  if (req.url === '/deny') {
    res.writeHead(403)
    res.end('private message')
    return
  }
  if (req.url === '/invalid') {
    res.end('text')
    return
  }
  if (req.url === '/no-body') {
    res.writeHead(204)
    res.end()
    return
  }
  if (req.url === '/chunked') {
    res.write('字'.repeat(50000))
    res.end('符'.repeat(50000))
    return
  }
  if (req.url === '/large') {
    res.end('x'.repeat(270000))
    return
  }
  const native = req.url === '/api/chat'
  const message = {
    content: JSON.stringify(
      req.url === '/invent' ? { ...proposal, evidence: ['S77'] } : native ? alias : proposal,
    ),
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(native ? { message } : { choices: [{ message }] }))
})
beforeAll(async () => {
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  origin = 'http://127.0.0.1:' + (mock.address() as AddressInfo).port
})
afterAll(() => {
  mock.closeAllConnections()
  mock.close()
})
beforeEach(() => {
  calls.length = 0
})
const config = (path = ''): LocalModel => ({
  ...defaults,
  enabled: true,
  model: 'test-7B',
  endpoint: origin + path,
  apiKey: 'test-only',
})
const signal = () => new AbortController().signal
describe('回环 HTTP 服务与结构化输出协议', () => {
  it('未启用、伪本机地址、凭据、空模型和远程兼容 API 全部零请求', async () => {
    await expect(requestDiagnosis(split, defaults, signal())).rejects.toThrow('未启用')
    for (const endpoint of [
      'https://outside.test/v1',
      'http://localhost.example.com',
      'http://foo@localhost',
      'http://127.0.0.1?token=a',
      'http://127.0.0.1#x',
      'file:///tmp/model',
      'http://[::2]',
    ]) {
      const c = { ...config(), provider: 'compatible' as const, allowRemote: true, endpoint }
      await expect(requestDiagnosis(split, c, signal())).rejects.toThrow()
    }
    expect(() => localAddress({ ...config(), model: ' ' })).toThrow('模型')
    expect(localAddress({ ...config(), endpoint: 'http://[::1]:8080/v1' }).local).toBe(true)
    await expect(
      requestDiagnosis(split, { ...config(), endpoint: 'http://[::1]:8080/v1' }, signal()),
    ).rejects.toThrow('localhost')
    expect(calls).toHaveLength(0)
  })
  it.each(['llama', 'compatible'] as const)(
    '%s 发送 strict JSON Schema、无 Cookie 与来源、无语料标识',
    async (provider) => {
      const suggestion = await requestDiagnosis(split, { ...config('/v1'), provider }, signal())
      expect(suggestion).toEqual(proposal)
      expect(calls).toHaveLength(1)
      const [{ body, headers, url }] = calls
      expect(url).toBe('/v1/chat/completions')
      expect(headers.authorization).toBe('Bearer test-only')
      expect(headers.cookie).toBeUndefined()
      expect(headers.referer).toBeUndefined()
      expect(body).toMatchObject({
        model: 'test-7B',
        temperature: 0,
        stream: false,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'cluster_diagnosis', strict: true, schema: schema(split) },
        },
      })
      expect(JSON.parse(body.messages[1].content)).toEqual(split.payload)
      expect(JSON.stringify(body)).not.toMatch(/LAB-001|N01|D01|test-only|review_note|开放数据/)
    },
  )
  it('Ollama 原生 format 具有相同的强约束，合并候选可反向排列', async () => {
    const answer = await requestDiagnosis(
      merge,
      { ...config('/api'), provider: 'ollama', apiKey: '' },
      signal(),
    )
    expect(answer).toEqual(alias)
    expect(calls[0].headers.authorization).toBeUndefined()
    expect(calls[0].url).toBe('/api/chat')
    expect(calls[0].body).toMatchObject({ stream: false, format: schema(merge), options: { temperature: 0 } })
    expect(calls[0].body.response_format).toBeUndefined()
  })
  it('拒绝重定向、超限、无效 JSON、异常状态、幻觉证据，且不回显服务端正文', async () => {
    for (const [url, msg] of [
      ['/redirect', '无法连接'],
      ['/large', '过大'],
      ['/chunked', '过大'],
      ['/no-body', 'JSON'],
      ['/invalid', 'JSON'],
      ['/deny', 'HTTP 403'],
      ['/invent', '证据句'],
    ]) {
      await expect(requestDiagnosis(split, config(url), signal())).rejects.toThrow(msg)
    }
    expect(calls.some((r) => r.url === '/forbidden')).toBe(false)
  })
  it('超时和主动中止均不生成建议', async () => {
    await expect(requestDiagnosis(split, config('/hang'), signal(), 25)).rejects.toThrow('超时')
    const stop = new AbortController()
    const job = requestDiagnosis(split, config('/hang'), stop.signal)
    stop.abort()
    await expect(job).rejects.toThrow('停止')
    await expect(requestDiagnosis(split, config(), stop.signal)).rejects.toThrow()
  })
})

it('句号与小数、无提及簇、端点解绑、复合风险与单候选超限独立处理', () => {
  const v = view(),
    g = v.current
  v.reference = undefined
  v.alerts = { over: ['N01'], under: ['N01', 'N02'] }
  g.clusters[1].aliases.push('林舟')
  g.clusters.push({ id: 'empty', members: [], name: '空', aliases: [], degree: 0, type: '' })
  expect(riskTargets(v)[0].risk).toBe('both')
  v.alerts.under.push('N06')
  g.clusters[5].aliases.push('林舟')
  expect(riskTargets(v)[0].related).toEqual(['N02', 'N06'])
  g.docs[0].text = '林舟测得 3.14 米. Confined.'
  g.edges[0].headPin = ''
  g.clusters[1].aliases = []
  const body = makeContext(g, split.target).payload
  expect(body.sentences[0].text).toBe('林舟测得 3.14 米.')
  expect(body.triples[0]).toMatchObject({ head: { mention: '' }, tail: { surface: '关联实体' } })
  g.mentions[0].surface = 'x'.repeat(121)
  expect(diagnosticCases(v)[0]).toMatchObject({
    context: undefined,
    error: expect.stringContaining('范围过大'),
  })
})
