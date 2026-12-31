import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { preview, readDataset } from '../src/core/import'
import { groupReview } from '../src/core/groupReview'
import { emptyHistory } from '../src/core/groupEdit'

const manual = (p: string) => readFileSync(p, 'utf8')
function snippets(path: string) {
  return [...manual(path).matchAll(/```json\s+([\s\S]+?)```/g)].map(
    ([, s], i) => new File([s], 'snippet' + i + '.json'),
  )
}
async function read(files: File[]) {
  const maps = await Promise.all(files.map(async (f) => (await preview(f)).map))
  return (await readDataset(files, maps)).rows[0]
}
describe('公开文档与导入器一致', () => {
  it('Group 示例重现误合并，释义和端点指标均可复现', async () => {
    const group = (await read(snippets('docs/groups.md').reverse())).group!
    const before = groupReview(group, emptyHistory())
    expect(before.metrics?.overPairs).toBe(1)
    expect(before.metrics?.b3?.f1).toBeCloseTo(0.8)
    expect(before.metrics?.relations.accuracy).toBe(0)
    const result = groupReview(group, {
      future: [],
      past: [
        {
          kind: 'split',
          source: 'N1',
          members: ['m2'],
          reason: 'IDENTITY_CONFLICT',
          confirm: {},
          name: '方澄 · 导演',
        },
      ],
    })
    expect(result.moved).toEqual(['r1'])
    expect(result.metrics).toMatchObject({ pairwise: { f1: 1 }, b3: { f1: 1 }, relations: { accuracy: 1 } })
  })
  it('单文档样例包含两个链接版本', async () => {
    const row = await read(snippets('docs/single.md'))
    expect(row.versions.map((v) => v?.entities[0].kb_id)).toEqual(['G1', 'G2'])
  })
  it.each(['README.md', 'docs/groups.md', 'docs/single.md'])(
    '%s 引用的项目文件、截图和锚点均存在',
    (path) => {
      const links = manual(path).matchAll(/\]\(([^)]+)\)/g)
      for (const [, target] of links) {
        if (target.startsWith('https://')) continue
        const [file, fragment] = target.split('#')
        const href = resolve(dirname(path), file)
        expect(existsSync(href), target).toBe(true)
        if (fragment) expect(manual(href)).toContain('## ' + fragment)
      }
    },
  )
})
