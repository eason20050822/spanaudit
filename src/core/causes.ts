export const causes = {
  IDENTITY_CONFLICT: '身份冲突',
  TEMPORAL_CHANGE: '时间变化',
  SOURCE_INCONSISTENCY: '来源不一致',
  EXTRACTION_ERROR: '抽取错误',
  RELATION_DIRECTION_ERROR: '关系方向错误',
  UNKNOWN: '原因不明',
} as const
export type Cause = keyof typeof causes
