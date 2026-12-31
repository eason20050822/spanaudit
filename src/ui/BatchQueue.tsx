import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Flag, Search, X } from 'lucide-react'
import {
  causes,
  filters,
  progress,
  sorts,
  statusText,
  type BatchRow,
  type BatchSnapshot,
  type Cause,
  type Mark,
  type MarkPatch,
  type QueueFilter,
  type Status,
} from '../core/batch'
import { Dialog, Select } from './common'

type QueueProps = {
  snapshot: BatchSnapshot
  visible: BatchRow[]
  current: string
  busy: boolean
  filter: (v: QueueFilter) => void
  pick: (id: string) => void
  change: (ids: string[], patch: MarkPatch) => void
  close: () => void
}
export function BatchQueue({ snapshot, visible, current, busy, filter, pick, change, close }: QueueProps) {
  const { rows, filter: f } = snapshot
  const [checked, setChecked] = useState(new Set<string>())
  const selected = visible.filter((row) => checked.has(row.id)).map((r) => r.id)
  const t = progress(rows),
    total = rows.length
  const list = useRef<HTMLDivElement>(null)
  const focused = useRef<HTMLButtonElement>(null)
  const index = visible.findIndex((r) => r.id === current)
  useEffect(() => {
    const wrap = list.current,
      el = focused.current
    if (!el || !wrap) return
    const b = wrap.getBoundingClientRect(),
      a = el.getBoundingClientRect()
    if (a.top < b.top || a.bottom > b.bottom) wrap.scrollTop += a.top - b.top - (b.height - a.height) / 2
  }, [current, index])
  useEffect(() => setChecked(new Set()), [f.tab, f.query])
  function status(state: Status) {
    if (!selected.length) return
    change(selected, { status: state })
    setChecked(new Set())
  }
  return (
    <aside className="batch-queue" aria-label="批量组队列">
      <header>
        <div className="g-row">
          <h2>{snapshot.agreement ? '争议裁决' : '组队列'}</h2>
          <span className="g-count">{total}</span>
          <button className="icon" aria-label="收起队列" onClick={close}>
            <X size={16} />
          </button>
        </div>
        <div
          className="batch-meter"
          role="progressbar"
          aria-label="审核进度"
          aria-valuenow={t.approved}
          aria-valuemin={0}
          aria-valuemax={total}
        >
          <i style={{ width: (t.approved * 100) / total + '%' }} />
          <i style={{ width: (t.flagged * 100) / total + '%' }} />
        </div>
        <div className="g-row batch-progress">
          <span className="accent">已审 {t.approved}</span>
          <span>待审 {t.pending}</span>
          <span className="warn">存疑 {t.flagged}</span>
        </div>
        <label className="g-search">
          <Search size={14} />
          <input
            type="search"
            aria-label="搜索组 ID 或意见"
            placeholder="组 ID 或意见"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            }}
            value={f.query}
            onChange={(e) => filter({ ...f, query: e.target.value })}
          />
        </label>
        <div className="g-row batch-filters">
          <Select
            aria-label="组队列筛选"
            value={f.tab}
            onChange={(e) => {
              filter({ ...f, tab: e.target.value as QueueFilter['tab'] })
              e.target.blur()
            }}
          >
            {Object.entries(filters)
              .filter(([k]) => snapshot.agreement || !['disputed', 'unresolved'].includes(k))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · {k === 'all' ? total : t[k as keyof typeof t]}
                </option>
              ))}
          </Select>
          <Select
            aria-label="组队列排序"
            value={f.sort}
            onChange={(e) => {
              filter({ ...f, sort: e.target.value as QueueFilter['sort'] })
              e.target.blur()
            }}
          >
            {Object.entries(sorts).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
                {k === 'order' ? '' : ' ↓'}
              </option>
            ))}
          </Select>
        </div>
      </header>
      <div className="g-row batch-select">
        <label>
          <input
            type="checkbox"
            aria-label="全选筛选结果"
            checked={!!visible.length && selected.length === visible.length}
            disabled={!visible.length || busy}
            ref={(input) => {
              if (input) input.indeterminate = !!selected.length && selected.length !== visible.length
            }}
            onChange={(e) => setChecked(new Set(e.target.checked ? visible.map((v) => v.id) : []))}
          />
          全选 {visible.length}
        </label>
        <span title="本地计数估算，分数越高越优先">风险分</span>
      </div>
      <div className="scroll batch-list" ref={list}>
        {visible.map((r) => (
          <div className={'g-row batch-row ' + (r.id === current ? 'selected' : '')} key={r.id}>
            <input
              type="checkbox"
              aria-label={'选择组 ' + r.id}
              disabled={busy}
              checked={checked.has(r.id)}
              onChange={(e) => {
                const next = new Set(checked)
                if (e.target.checked) next.add(r.id)
                else next.delete(r.id)
                setChecked(next)
              }}
            />
            <button
              ref={r.id === current ? focused : null}
              onClick={() => pick(r.id)}
              aria-current={r.id === current ? 'true' : undefined}
              title={r.id + ' · ' + statusText[r.mark.status] + (r.mark.note ? ' · ' + r.mark.note : '')}
            >
              <div className="g-row">
                <span className={'stage ' + r.mark.status}>
                  {r.mark.status === 'approved' ? (
                    <Check size={12} />
                  ) : r.mark.status === 'flagged' ? (
                    <Flag size={12} />
                  ) : null}
                </span>
                <strong className="mono truncate">{r.id}</strong>
                {r.dual ? (
                  <small className={r.dual.open ? 'warn' : 'accent'}>
                    {r.dual.open
                      ? '待判 ' + r.dual.open
                      : r.dual.disputed
                        ? r.mark.status === 'approved'
                          ? '已裁决'
                          : '待确认'
                        : '共识'}
                  </small>
                ) : (
                  !!r.edits && <small className="accent">精修</small>
                )}
                <b className={r.risk >= 50 ? 'high' : r.risk ? 'medium' : ''}>{r.risk}</b>
              </div>
              <small>
                误 {r.over}　漏 {r.under}　{r.paired ? '错边 ' + r.edges : '待核端 ' + r.unbound}
              </small>
            </button>
          </div>
        ))}
        {!visible.length && <div className="batch-empty">没有匹配的组</div>}
      </div>
      {!!selected.length && (
        <div className="batch-bulk">
          <div className="g-row">
            <span>选中 {selected.length} 组</span>
            <button className="accent" onClick={() => setChecked(new Set())}>
              取消选择
            </button>
          </div>
          <div className="g-row">
            <button
              disabled={busy || visible.some((r) => checked.has(r.id) && !!r.dual?.open)}
              onClick={() => status('approved')}
              className="btn"
              aria-label="批量通过"
            >
              通过
            </button>
            <button disabled={busy} onClick={() => status('flagged')} className="btn" aria-label="批量存疑">
              存疑
            </button>
            <button disabled={busy} onClick={() => status('pending')} className="btn" aria-label="批量待审">
              待审
            </button>
          </div>
        </div>
      )}
      <footer>
        {snapshot.agreement
          ? 'A 为参照 · ' + t.disputed + ' 组争议 · ' + t.unresolved + ' 组待裁决'
          : rows[0].paired
            ? '误 / 漏按提及对计，错边按关系计'
            : '误 / 漏为疑似簇数，需人工核对'}
      </footer>
    </aside>
  )
}

export function MarkDialog({
  id,
  mark,
  save,
  close,
  title = '本组审核意见',
  allowApprove = true,
}: {
  id: string
  mark: Mark
  save: (v: Mark) => void
  close: () => void
  title?: string
  allowApprove?: boolean
}) {
  const [form, setForm] = useState(mark)
  const note = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    note.current?.focus()
  }, [])
  return (
    <Dialog title={title} onClose={close}>
      <form
        className="dialog-body batch-form"
        onSubmit={(e) => {
          e.preventDefault()
          save(form)
        }}
      >
        <div className="g-kicker">{id}</div>
        <label>
          审核结论
          <Select
            aria-label="审核结论"
            value={form.status}
            onChange={(e) => setForm({ ...form, status: e.target.value as Status })}
          >
            {Object.entries(statusText).map(([k, v]) => (
              <option key={k} value={k} disabled={k === 'approved' && !allowApprove}>
                {v}
              </option>
            ))}
          </Select>
        </label>
        <label>
          组级冲突原因
          <Select
            aria-label="组级冲突原因"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value as Cause | '' })}
          >
            <option value="">未标注</option>
            {Object.entries(causes).map(([k, v]) => (
              <option key={k} value={k}>
                {v} · {k}
              </option>
            ))}
          </Select>
        </label>
        <label>
          审核意见
          <textarea
            rows={4}
            ref={note}
            aria-label="组审核意见"
            placeholder="记录判断依据与需复查的提及"
            value={form.note}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit()
            }}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </label>
        <div className="dialog-actions">
          <button className="btn" type="button" onClick={close}>
            取消
          </button>
          <button className="btn primary">
            保存意见
            <ChevronRight size={14} />
          </button>
        </div>
      </form>
    </Dialog>
  )
}
