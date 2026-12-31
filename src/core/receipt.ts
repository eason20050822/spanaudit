import { causes, statusText, type Mark } from './batch'
import { reasons, type GroupEdit } from './groupEdit'
import type { Raw } from './groups'
import { object } from './stream'

export interface Receipt {
  mark: Mark
  edits: GroupEdit[]
}

function list(value: unknown, min: number): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.every((id) => typeof id === 'string' && !!id) &&
    new Set(value).size === value.length
  )
}
function archivedEdit(edit: unknown): GroupEdit {
  if (object(edit)) {
    const { kind, reason } = edit
    if (
      kind === 'merge' &&
      list(edit.ids, 2) &&
      (reason === undefined || (typeof reason === 'string' && Object.hasOwn(causes, reason)))
    ) {
      return { kind, ids: edit.ids, ...(reason ? { reason: reason as keyof typeof causes } : {}) }
    }
    if (
      kind === 'split' &&
      typeof edit.source === 'string' &&
      edit.source &&
      list(edit.members, 1) &&
      typeof edit.name === 'string' &&
      typeof reason === 'string' &&
      (!reason || Object.hasOwn(reasons, reason)) &&
      object(edit.confirm) &&
      Object.values(edit.confirm).every((pin) => typeof pin === 'string')
    ) {
      return {
        kind,
        source: edit.source,
        members: edit.members,
        name: edit.name,
        reason: reason as keyof typeof reasons | '',
        confirm: edit.confirm as Record<string, string>,
      }
    }
  }
  throw Error('修订包中的拆合记录无效')
}
// A handoff contains already-resolved graphs. Its audit trail is read-only.
// Never execute imported commands against these graphs or a different baseline.
export function readReceipt(data: Raw): Receipt {
  const { status, note, reason, edits } = data
  if (
    typeof status !== 'string' ||
    !Object.hasOwn(statusText, status) ||
    typeof note !== 'string' ||
    typeof reason !== 'string' ||
    (reason && !Object.hasOwn(causes, reason)) ||
    !Array.isArray(edits)
  )
    throw Error('修订包中的审核状态、意见或原因无效')
  return {
    mark: { status: status as Mark['status'], reason: reason as Mark['reason'], note },
    edits: edits.map(archivedEdit),
  }
}
