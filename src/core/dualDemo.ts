import { asDual } from './adjudication'
import { reviewer } from './agreement'
import { demoMerge, demoSplit, scenario } from './batchDemo'
import { resolveGroup } from './groupEdit'
import { topology } from './groups'
import type { Dataset, Sample } from './types'

// Two independent revisions of the public fictional case, including one
// endpoint-only dispute and one disagreement about the cause alone.
export function dualDemo(): Dataset {
  const rows: Sample[] = Array.from({ length: 6 }, (_, i) => {
    const { original, reference } = scenario(i)
    const both = resolveGroup(original, [demoSplit, demoMerge])
    const a = [original, both, both, both, resolveGroup(original, [demoSplit]), both][i]
    const b = [reference!, structuredClone(both), reference!, both, original, reference!][i]
    if (i === 1) topology(b).edges[0].tail = 'N03'
    const labels = [
      'UNKNOWN',
      'EXTRACTION_ERROR',
      'IDENTITY_CONFLICT',
      'IDENTITY_CONFLICT',
      'IDENTITY_CONFLICT',
      'TEMPORAL_CHANGE',
    ]
    const reasons = ['IDENTITY_CONFLICT', 'RELATION_DIRECTION_ERROR', 'UNKNOWN', ...labels.slice(3)]
    const first = reviewer(a, {
      status: 'approved',
      reason: labels[i],
      note: ['同名，先保留原分组。', '任职对象是研究院。', '两篇中职业与合作对象都不同。'][i] ?? '',
    })
    const second = reviewer(b, {
      status: 'approved',
      reason: reasons[i],
      note:
        ['研究员和编剧应拆开，简称并回全称。', '需要再核对任职关系的尾端。', '同意拆分，冲突来源未确认。'][
          i
        ] ?? '',
    })
    return {
      id: String(original.sample_id),
      text: '',
      versions: [],
      group: asDual(original, { a, b, first, second }),
    }
  })
  return { demo: true, name: '海岸观测 · 双审裁决', names: ['原图 G0', '标注员 A', '标注员 B'], rows }
}
