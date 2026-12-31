import { describe, expect, it } from 'vitest'
import { preview, readDataset, type Mapping } from '../src/core/import'
import { csvValues, jsonValues, records } from '../src/core/stream'
const file = (content: string, name = 'test.json') => new File([content], name)
const json = (v: unknown) => file(JSON.stringify(v))
const read = async (...files: File[]) =>
  readDataset(files, await Promise.all(files.map(async (f) => (await preview(f)).map)))
async function* tiny(s: string) {
  yield* s
}
async function all<T>(it: AsyncIterable<T>) {
  const arr: T[] = []
  for await (const v of it) arr.push(v)
  return arr
}
describe('分块解析', () => {
  it('逐字符跨块解析 JSON 中转义引号、反斜杠、逗号和括号', async () => {
    const data = [{ id: '1', s: '\\"[},\n' }, { entities: [{ nested: [1, 2] }] }]
    expect(await all(jsonValues(tiny(JSON.stringify(data))))).toEqual(data)
  })
  it('JSONL 处理 BOM、CRLF、空行和最后一条无换行', async () => {
    const data = await all(records(file('\ufeff{"text":"地"}\r\n\n{"text":"质"}', 'x.JSONL')))
    expect(data).toEqual([{ text: '地' }, { text: '质' }])
  })
  it('CSV 跨行、转义引号及逗号', async () => {
    const csv = 'id,text,entities\r\nabc,"你,好\n""甲""","[]"\r\ne,"中","[]"'
    expect(await all(csvValues(tiny(csv)))).toEqual([
      { id: 'abc', text: '你,好\n"甲"', entities: '[]' },
      { id: 'e', text: '中', entities: '[]' },
    ])
  })
  it.each(['[{},]', '[{}', '[{a:b}]', '[{}]extra'])('拒绝损坏的 JSON %s', async (s) => {
    await expect(all(jsonValues(tiny(s)))).rejects.toThrow()
  })
  it('拒绝缺列或引号损坏的 CSV、标示 JSONL 坏行', async () => {
    await expect(all(csvValues(tiny('a,b\n1')))).rejects.toThrow(/列数/)
    await expect(all(csvValues(tiny('a,b\n1,"2')))).rejects.toThrow(/引号/)
    await expect(all(records(file('{}\nxx', 'a.jsonl')))).rejects.toThrow(/第 2 行/)
  })
  it('大文件逐条解码，预览采样，末尾字节完整', async () => {
    const row = (n: number) => JSON.stringify({ id: n, text: '🚀松辽盆地'.repeat(80), entities: [] })
    const f = file(Array.from({ length: 4500 }, (_, i) => row(i)).join('\n'), '大文件.jsonl')
    const calls: number[] = []
    const data = await readDataset([f], [(await preview(f)).map], (x) => calls.push(x))
    expect(data.rows.length).toBe(4500)
    expect(data.rows.at(-1)?.text).toBe('🚀松辽盆地'.repeat(80))
    expect(calls.at(-1)).toBe(100)
    expect(calls.length).toBeGreaterThan(1)
  })
})
describe('字段与数据规范化', () => {
  const entity = {
    start: 0,
    end: 2,
    mention: '压裂',
    type: '工艺',
    entity_id: 'X1',
    kb_name: '压裂技术',
    score: '91%',
  }
  const obj = { doc_id: 0, sentence: '压裂液', spans: [entity], triples: [['X1', '使用', '材料']] }
  it('识别别名、数字 0、单文件与外层 data', async () => {
    const d = await read(json({ data: [obj] }))
    expect(d.rows[0]).toEqual({
      id: '0',
      text: obj.sentence,
      versions: [
        {
          entities: [
            {
              start: 0,
              end: 2,
              mention: '压裂',
              label: '工艺',
              kb_id: 'X1',
              kb_name: '压裂技术',
              confidence: 0.91,
            },
          ],
          relations: obj.triples,
        },
      ],
    })
    expect(d.names.length).toBe(1)
  })
  it('内嵌 gold / pred 支持混合数组和对象', async () => {
    const d = await read(
      json([
        {
          id: 's',
          text: '压裂液',
          gold: [entity],
          pred: { entities: [{ start: 0, end: 3, label: '材料', kb_id: 'x2' }], relations: [{ a: 1 }] },
        },
      ]),
    )
    expect(d.names).toEqual(['Gold', 'Pred'])
    expect(d.rows[0].versions[1]?.entities[0].mention).toBe('压裂液')
    expect(d.rows[0].versions[1]?.entities[0].label).toBe('材料')
    expect(d.rows[0].versions[1]?.relations).toEqual([{ a: 1 }])
  })
  it('双文件按 ID 外连接，顺序不同、空侧也不丢', async () => {
    const d = await read(
      json([obj, { ...obj, doc_id: 2 }]),
      json([
        { ...obj, doc_id: 2 },
        { ...obj, doc_id: 1 },
      ]),
    )
    expect(d.rows.map((r) => r.id)).toEqual(['0', '2', '1'])
    expect(d.rows[0].versions[1]).toBeNull()
    expect(d.rows[1].versions[1]).toEqual(d.rows[1].versions[0])
    expect(d.rows[2].versions[0]).toBeNull()
  })
  it('双文件 ID 冲突、重复或空 ID 抛出可定位错误', async () => {
    await expect(read(json(obj), json({ ...obj, sentence: '压裂液2' }))).rejects.toThrow(/同 ID 原文不一致/)
    await expect(read(json([obj, obj]))).rejects.toThrow(/重复 ID/)
    await expect(read(json({ ...obj, doc_id: '' }), json(obj))).rejects.toThrow(/ID/)
  })
  it('手动映射点号路径和自定义实体属性，支持 UTF-16 转码', async () => {
    const f = json({ key: 'k', doc: { body: '🚀油田' }, a: [{ x: 2, y: 4, c: '地名', ref: 0 }] })
    const map: Mapping = {
      ...(await preview(f)).map,
      id: 'key',
      text: 'doc.body',
      entities: 'a',
      start: 'x',
      end: 'y',
      label: 'c',
      kb_id: 'ref',
      utf16: true,
    }
    const [row] = (await readDataset([f], [map])).rows
    expect(row.versions[0]?.entities[0]).toEqual({
      start: 1,
      end: 3,
      label: '地名',
      mention: '油田',
      kb_id: '0',
    })
  })
  it('预览行没有实体，后续记录仍能解析', async () => {
    const empty = Array.from({ length: 25 }, (_, i) => ({ id: i, text: '油气', entities: [] }))
    const d = await read(json([...empty, { id: 'last', text: '压裂', entities: [entity] }]))
    expect(d.rows.at(-1)?.versions[0]?.entities[0].kb_id).toBe('X1')
  })
  it('元组、无偏移唯一提及和歧义提及', async () => {
    const d = await read(
      json({ text: '石油勘探', entities: [[0, 2, '资源', 'q1'], { mention: '勘探', type: '工艺' }] }),
    )
    expect(d.rows[0].versions[0]?.entities.map((x) => x.mention)).toEqual(['石油', '勘探'])
    await expect(read(json({ text: '油和油', entities: [{ mention: '油' }] }))).rejects.toThrow(/提及重复/)
  })
  it('CSV 实体数组字符串与同 ID 多行合并', async () => {
    const d = await read(
      file('id,text,entities\n0,压裂液,"[{""start"":0,""end"":2,""type"":""工艺""}]"', 'a.csv'),
    )
    expect(d.rows[0].versions[0]?.entities[0].label).toBe('工艺')
    const flat = await read(
      file('id,text,start,end,label,confidence\n1,石油勘探,0,2,资源,0\n1,石油勘探,2,4,工艺,1', 'b.csv'),
    )
    expect(flat.rows[0].versions[0]?.entities.map((e) => e.confidence)).toEqual([0, 1])
  })
  it('拒绝越界、提及错位与非法分数', async () => {
    for (const e of [
      { ...entity, end: 100 },
      { ...entity, mention: '液' },
      { ...entity, score: 9 },
    ]) {
      await expect(read(json({ ...obj, spans: [e] }))).rejects.toThrow(/记录 1/)
    }
  })
})
