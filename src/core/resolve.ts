import { EMPTY, type Entity, type Version, type Review, type Pair, type Sample, selected } from './types'
import { repairRelations } from './relations'

export type Draft = Pick<Entity, 'start' | 'end' | 'label' | 'kb_id' | 'kb_name'>
export function basis(row: Sample, pair: Pair, review: Review): Version {
  return review.resolved ?? selected(row, pair, review.decision) ?? { entities: [], relations: [] }
}
export function revise(text: string, version: Version, index: number, draft?: Draft): Version {
  const old = version.entities[index]
  if (!old && index !== -1) throw Error('选中的实体已不存在')
  const entities = version.entities.slice()
  if (!draft) {
    if (!old) throw Error('请先选择待删除的实体')
    entities.splice(index, 1)
    return { entities, relations: repairRelations(version, old) }
  }
  const { start, end } = draft,
    label = draft.label.trim()
  const chars = Array.from(text)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > chars.length)
    throw Error('请在原文中划选有效区间')
  if (!label || label === EMPTY) throw Error('请填写有效的实体类型')
  const mention = chars.slice(start, end).join('')
  if (!mention.trim()) throw Error('实体不可全为空白')
  const e: Entity = { start, end, mention, label }
  if (old?.mention_id) e.mention_id = old.mention_id
  if (draft.kb_id?.trim()) e.kb_id = draft.kb_id.trim()
  if (draft.kb_name?.trim()) e.kb_name = draft.kb_name.trim()
  if (
    version.entities.some(
      (s, i) => i !== index && s.start === start && s.end === end && s.label === label && s.kb_id === e.kb_id,
    )
  )
    throw Error('该区间已存在相同标注')
  if (old) entities[index] = e
  else entities.push(e)
  return { entities, relations: old ? repairRelations(version, old, e) : version.relations }
}
export function resolve(review: Review, version: Version | undefined): Review {
  if (version)
    return {
      ...review,
      originalDecision: review.originalDecision ?? review.decision,
      resolved: version,
      decision: review.decision === 'X' ? 'X' : 'R',
    }
  const { resolved, originalDecision, ...rest } = review
  return { ...rest, decision: originalDecision ?? (review.decision === 'R' ? '' : review.decision) }
}
