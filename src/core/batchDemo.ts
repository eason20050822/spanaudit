import { groupDemo } from './groupDemo'
import { resolveGroup, type GroupEdit } from './groupEdit'
import { topology, type GroupSource } from './groups'
import type { Dataset, Sample } from './types'

export const demoSplit: GroupEdit = {
  kind: 'split',
  source: 'N01',
  members: ['m4'],
  name: '编剧',
  reason: 'IDENTITY_CONFLICT',
  confirm: {},
}
export const demoMerge: GroupEdit = { kind: 'merge', ids: ['N02', 'N06'] }
// A synthetic exercise bank made from the same public three-document scenario.
// All substitutions preserve the source code-point offsets.
export function scenario(i: number): GroupSource {
  const id = 'LAB-' + String(i + 1).padStart(3, '0')
  const name =
    ['林', '唐', '罗', '叶', '周', '孟', '江', '冯', '高', '黎'][i % 10] +
    ['舟', '青', '野', '岚', '岳', '宁'][Math.floor(i / 10) % 6]
  const institute = ['云川', '岚山', '合源', '北杉', '安泽'][i % 5]
  const pair = JSON.parse(
    JSON.stringify(groupDemo().rows[0].group)
      .replaceAll('DEMO-01', id)
      .replaceAll('林舟', name)
      .replaceAll('云川', institute)
      .replaceAll('云研院', institute[0] + '研院'),
  ) as GroupSource
  return pair
}
export function batchDemo(count = 60): Dataset {
  const rows: Sample[] = Array.from({ length: count }, (_, i) => {
    const g = scenario(i)
    const original = resolveGroup(g.original, [
      ...((i % 4) & 1 ? [demoSplit] : []),
      ...((i % 4) & 2 ? [demoMerge] : []),
    ])
    if (i % 6 === 4) topology(original).edges[0].tail = 'N03'
    return { id: String(original.sample_id), text: '', versions: [], group: { ...g, original } }
  })
  return { demo: true, name: '海岸观测 · 批量演练', names: ['参照图', '待修图'], rows }
}
