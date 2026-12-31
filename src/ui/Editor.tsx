import { useRef, useState } from 'react'
import { Check, Plus, Redo2, Undo2, Trash2, PenLine, RotateCcw } from 'lucide-react'
import { segment } from '../core/align'
import { basis, revise, type Draft } from '../core/resolve'
import { type Version, type Review, type Sample, type Pair, selected } from '../core/types'
import { color, ink } from './common'

type RangePos = { start: number; end: number }
function offset(root: HTMLElement, node: Node, at: number) {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, at)
  return Array.from(range.toString()).length
}
function fromSelection(root: HTMLElement): RangePos | undefined {
  const sel = window.getSelection()
  if (!sel?.rangeCount || sel.isCollapsed) return
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return
  const start = offset(root, range.startContainer, range.startOffset),
    end = offset(root, range.endContainer, range.endOffset)
  return start < end ? { start, end } : undefined
}
function point(root: HTMLElement, x: number, y: number) {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const caret = doc.caretPositionFromPoint?.(x, y)
  if (caret && root.contains(caret.offsetNode)) return offset(root, caret.offsetNode, caret.offset)
  const range = document.caretRangeFromPoint?.(x, y)
  if (range && root.contains(range.startContainer))
    return offset(root, range.startContainer, range.startOffset)
}
const empty: Draft = { start: 0, end: 0, label: '', kb_id: '', kb_name: '' }
export function Editor({
  row,
  pair,
  review,
  labels,
  save,
}: {
  row: Sample
  pair: Pair
  review: Review
  labels: string[]
  save: (next?: Version) => void
}) {
  const { text } = row
  const chars = Array.from(text)
  const [version, setVersion] = useState(() => basis(row, pair, review))
  const [index, setIndex] = useState(-1)
  const [draft, setDraft] = useState<Draft>(empty)
  const [error, setError] = useState('')
  const undo = useRef<Version[]>([]),
    redo = useRef<Version[]>([])
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<{ edge: 'start' | 'end'; start: number; end: number } | null>(null)
  const drew = useRef(false)
  const known = row.versions.flatMap((v) => v?.entities ?? []).concat(version.entities)
  const allTypes = [...new Set([...labels, ...known.map((e) => e.label)])]
  const allIds = [
    ...new Set([...known.map((e) => e.kb_id), ...(row.candidates ?? [])].filter((s): s is string => !!s)),
  ]
  const selectedText = chars.slice(draft.start, draft.end).join('')
  const old = version.entities[index]
  function choose(i: number, v = version) {
    setIndex(i)
    const active = v.entities[i]
    setDraft(active ? { ...active } : empty)
    if (active)
      requestAnimationFrame(() => {
        const mark = root.current?.querySelector('.editing')
        if (mark && root.current) {
          const box = mark.getBoundingClientRect(),
            area = root.current.getBoundingClientRect()
          if (box.bottom > area.bottom || box.top < area.top)
            root.current.scrollTop += box.top - area.top - area.height / 2
        }
      })
    setError('')
  }
  function write(next: Version, j: number) {
    setVersion(next)
    choose(j, next)
    save(next)
  }
  function commit(value: Draft | undefined) {
    try {
      const next = revise(text, version, index, value)
      undo.current = [...undo.current.slice(-39), version]
      redo.current = []
      write(next, value ? (index < 0 ? next.entities.length - 1 : index) : -1)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function history(back: boolean) {
    const next = (back ? undo : redo).current.pop()
    if (!next) return
    ;(back ? redo : undo).current.push(version)
    write(next, -1)
  }
  function reset() {
    undo.current.push(version)
    redo.current = []
    const v = selected(row, pair, review.originalDecision ?? review.decision) ?? {
      entities: [],
      relations: [],
    }
    setVersion(v)
    choose(-1, v)
    save(undefined)
  }
  function capture() {
    if (!root.current) return
    const pos = fromSelection(root.current)
    if (!pos) return
    drew.current = true
    setDraft((d) => ({ ...d, ...pos }))
    setError('')
    window.getSelection()?.removeAllRanges()
  }
  function handle(edge: 'start' | 'end') {
    return (
      <span
        className={'grip ' + edge}
        data-edge={edge}
        aria-label={edge === 'start' ? '拖动起点' : '拖动终点'}
        onPointerDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
          root.current!.setPointerCapture(e.pointerId)
          drag.current = { edge, start: draft.start, end: draft.end }
          drew.current = true
        }}
      />
    )
  }
  function updateGrip(e: React.PointerEvent<HTMLDivElement>, finish: boolean) {
    const move = drag.current
    if (!move) return
    const at = point(e.currentTarget, e.clientX, e.clientY)
    if (at !== undefined) {
      if (move.edge === 'start') move.start = Math.max(0, Math.min(at, move.end - 1))
      else move.end = Math.min(chars.length, Math.max(at, move.start + 1))
    }
    const next = { ...draft, start: move.start, end: move.end }
    setDraft(next)
    if (finish) {
      drag.current = null
      if (old && (old.start !== next.start || old.end !== next.end)) commit(next)
    }
  }
  const shown = old ? version.entities.filter((_, i) => i !== index) : version.entities.slice()
  const preview = { ...draft, label: draft.label || '新实体', mention: selectedText }
  if (draft.end > draft.start) shown.push(preview)
  return (
    <section className="edit-panel panel">
      <div className="edit-head">
        <PenLine size={16} />
        <b>Resolved Gold</b>
        <span className="muted">{version.entities.length} 个实体</span>
        <div className="flex items-center ml-auto">
          <button
            className="icon"
            disabled={!undo.current.length}
            onClick={() => history(true)}
            title="撤销修改"
            aria-label="撤销修改"
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon"
            disabled={!redo.current.length}
            onClick={() => history(false)}
            title="重做修改"
            aria-label="重做修改"
          >
            <Redo2 size={16} />
          </button>
          <button
            className="reset-version"
            disabled={!review.resolved}
            onClick={reset}
            title="移除精修版，恢复原始标注"
          >
            <RotateCcw size={13} />
            还原原版
          </button>
        </div>
      </div>
      <div
        className="editor-text passage"
        dir="auto"
        ref={root}
        onPointerDown={() => {
          drew.current = false
        }}
        onPointerMove={(e) => updateGrip(e, false)}
        onPointerCancel={() => {
          drag.current = null
        }}
        onPointerUp={(e) => {
          if (drag.current) updateGrip(e, true)
          else capture()
        }}
        onKeyUp={capture}
        onClick={(e) => {
          if (!drew.current && e.target === root.current) choose(-1)
        }}
      >
        {segment(text, shown).map(({ start, end, text: part, active }) => {
          if (!active.length) return part
          const hot = active.includes(preview)
          const front = hot ? preview : active[active.length - 1]
          return (
            <mark
              key={start}
              data-start={start}
              className={hot ? 'editing' : ''}
              style={ink(hot ? '#5ce3bf' : color(front.label))}
              onClick={() => {
                if (!drew.current && !hot) choose(version.entities.indexOf(front))
              }}
            >
              {hot && start === draft.start && handle('start')}
              {part}
              {hot && end === draft.end && handle('end')}
            </mark>
          )
        })}
      </div>
      <div className="editor-chips">
        <button className={index === -1 ? 'new active' : 'new'} onClick={() => choose(-1)}>
          <Plus size={13} />
          新增实体
        </button>
        {version.entities.map((e, i) => (
          <button
            key={i}
            className={index === i ? 'active' : ''}
            onClick={() => choose(i)}
            title={e.label + ' · ' + (e.kb_id ?? '无 ID') + ' · [' + e.start + ', ' + e.end + ')'}
          >
            <i style={{ background: color(e.label) }} />
            {e.mention}
          </button>
        ))}
      </div>
      <div className="edit-form">
        <div className="selection-line">
          <b>{old ? '重划边界' : '划选新增'}</b>
          {selectedText ? (
            <>
              <strong className="truncate">{selectedText}</strong>
              <span className="mono">
                [{draft.start}, {draft.end})
              </span>
            </>
          ) : (
            <span>拖选原文，或点击已有实体进行修正</span>
          )}
          {old && <span className="drag-tip">拖动端点自动保存，重新划选后点击应用</span>}
        </div>
        {row.candidates && row.candidates.length > 0 && (
          <details className="candidates">
            <summary>候选实体 · {row.candidates.length} 个　选择候选填入 KB ID</summary>
            <div>
              {row.candidates.map((id, i) => (
                <button
                  key={i}
                  className={draft.kb_id === id ? 'active' : ''}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      kb_id: id,
                      kb_name: known.find((e) => e.kb_id === id)?.kb_name ?? '',
                    })
                  }
                >
                  <span>#{i + 1}</span>
                  {id}
                </button>
              ))}
            </div>
          </details>
        )}
        <div className="field-row">
          <label>
            实体类型
            <input
              aria-label="修正实体类型"
              placeholder="选择或输入类型"
              list="resolved-labels"
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
          </label>
          <datalist id="resolved-labels">
            {allTypes.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <label>
            KB ID
            <input
              aria-label="修正 KB ID"
              placeholder="选择或输入 ID"
              list="resolved-ids"
              value={draft.kb_id ?? ''}
              onChange={(e) => {
                const kb_id = e.target.value
                setDraft({ ...draft, kb_id, kb_name: known.find((s) => s.kb_id === kb_id)?.kb_name ?? '' })
              }}
            />
          </label>
          <datalist id="resolved-ids">
            {allIds.map((id) => (
              <option value={id} key={id}>
                {known.find((e) => e.kb_id === id)?.kb_name}
              </option>
            ))}
          </datalist>
          <label>
            标准名称
            <input
              aria-label="修正标准名称"
              placeholder="可选"
              value={draft.kb_name ?? ''}
              onChange={(e) => setDraft({ ...draft, kb_name: e.target.value })}
            />
          </label>
          <button className="btn primary" disabled={!selectedText} onClick={() => commit(draft)}>
            <Check size={15} />
            {old ? '应用修改' : '添加实体'}
          </button>
          {old && (
            <button
              className="btn delete-entity"
              aria-label="删除实体"
              title="删除实体及仅由它支撑的关系"
              onClick={() => commit(undefined)}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  )
}
