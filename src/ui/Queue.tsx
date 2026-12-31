import { useEffect, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  CircleHelp,
  Database,
  FilterX,
  MessageSquare,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { type Filter, type Kind, initialFilter, kinds, titles } from '../core/types'
import type { Info, View } from '../rpc'
import { severity } from './Audit'
import { Select, Tag } from './common'
export type Change = (next: Filter) => void
export function Queue({
  info,
  view,
  filter,
  change,
  go,
  close,
  open,
  load,
}: {
  info: Info
  view: View
  filter: Filter
  change: Change
  go: (index: number) => void
  close: () => void
  open: boolean
  load: () => void
}) {
  const [advanced, setAdvanced] = useState(false)
  const current = useRef<HTMLButtonElement>(null)
  const { size, index, start, reviewed, flagged } = view
  const single = info.names.length === 1
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [index, start, open, view.current?.row.id])
  const set = (value: Partial<Filter>) => change({ ...filter, ...value })
  const tabs: [Filter['tab'], string, number][] = [['all', '全部', info.count]]
  if (!single) tabs.push(['issues', '分歧', info.issues])
  tabs.push(['pending', '未审', info.count - reviewed])
  const extra = !!(
    filter.label ||
    filter.kind ||
    filter.cell ||
    filter.confidence !== null ||
    ['flagged', 'done'].includes(filter.tab)
  )
  return (
    <>
      {open && <button className="shade mobile" onClick={close} aria-label="收起样本列表" />}
      <aside className={'queue ' + (open ? 'open' : '')} aria-label="样本列表">
        <section className="dataset">
          <div className="flex items-center gap-2.5">
            <Database size={17} className="muted shrink-0" />
            <button className="dataset-name truncate" onClick={load} title={info.name}>
              {info.name}
            </button>
            {info.demo && <span className="example shrink-0">示例</span>}
            <button className="icon mobile ml-auto" onClick={close} aria-label="关闭列表">
              <X size={16} />
            </button>
          </div>
          <div className="progress-text">
            <span>审核进度</span>
            <span className="mono">
              <strong>{reviewed}</strong> / {info.count}
            </span>
          </div>
          <div className="track">
            <i style={{ width: (reviewed / info.count) * 100 + '%' }} />
          </div>
        </section>
        <section className="filters">
          <div className="flex gap-2">
            <label className="search">
              <Search size={16} />
              <input
                value={filter.query}
                onChange={(e) => set({ query: e.target.value })}
                placeholder="搜索原文、ID 或评语"
                aria-label="搜索样本"
              />
              {filter.query && (
                <button aria-label="清除搜索" onClick={() => set({ query: '' })}>
                  <X size={14} />
                </button>
              )}
            </label>
            <button
              className={'btn square ' + (extra || advanced ? 'lit' : '')}
              aria-label="高级筛选"
              title="高级筛选"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              <SlidersHorizontal size={16} />
            </button>
          </div>
          {!!view.riskCount && (
            <button
              className={'risk-sort ' + (filter.byRisk ? 'active' : '')}
              aria-pressed={!!filter.byRisk}
              onClick={() => set({ byRisk: !filter.byRisk })}
            >
              <ArrowDownWideNarrow size={15} /> {filter.byRisk ? '风险从高到低' : '按风险分排序'}{' '}
              <span className="ml-auto">已预审 {view.riskCount}</span>
            </button>
          )}
          {advanced && (
            <div className="advanced grid grid-cols-2 gap-2">
              {!single && (
                <Select
                  aria-label="差异类型"
                  value={filter.kind}
                  onChange={(e) => set({ kind: e.target.value as Kind | '' })}
                >
                  <option value="">全部差异</option>
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {titles[k]}
                    </option>
                  ))}
                </Select>
              )}
              <Select
                aria-label="实体类别"
                value={filter.label}
                onChange={(e) => set({ label: e.target.value })}
              >
                <option value="">全部类型</option>
                {info.metrics.labels.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </Select>
              <Select
                aria-label="审核状态"
                value={filter.tab}
                onChange={(e) => set({ tab: e.target.value as Filter['tab'] })}
              >
                {tabs.map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
                <option value="flagged">存疑 ({flagged})</option>
                <option value="done">已审 ({reviewed})</option>
              </Select>
              <label className="conf-filter">
                置信度 ≤{' '}
                <input
                  aria-label="置信度"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="不限"
                  value={filter.confidence === null ? '' : Number((100 * filter.confidence).toFixed(3))}
                  onChange={(e) =>
                    set({
                      confidence:
                        e.target.value === '' ? null : Math.max(0, Math.min(100, +e.target.value)) / 100,
                    })
                  }
                />
                %
              </label>
            </div>
          )}
          {extra && (
            <button className="reset-filter" title="清空筛选" onClick={() => change({ ...initialFilter })}>
              <span className="truncate">
                {[
                  filter.cell?.join(' → '),
                  filter.kind && titles[filter.kind],
                  filter.label,
                  filter.confidence !== null ? '≤ ' + Math.round(filter.confidence * 100) + '%' : '',
                  filter.tab === 'flagged' ? '存疑' : filter.tab === 'done' ? '已审' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                　{size} 条
              </span>
              <X size={13} />
            </button>
          )}
          <div className="queue-tabs">
            {tabs.map(([key, label, count]) => (
              <button
                key={key}
                onClick={() => (key === 'all' ? change({ ...initialFilter }) : set({ tab: key }))}
                className={filter.tab === key ? 'active' : ''}
              >
                {label} <span>{count}</span>
              </button>
            ))}
          </div>
        </section>
        <div className="samples scroll">
          {view.list.map((s, i) => {
            const active = start + i === index
            const Icon = s.decision === 'X' ? CircleHelp : s.decision ? CheckCircle2 : Circle
            return (
              <button
                key={s.id}
                ref={active ? current : null}
                onClick={() => {
                  go(start + i)
                  close()
                }}
                className={'sample ' + (active ? 'active' : '')}
                aria-current={active ? 'true' : undefined}
              >
                <span className="flex items-center gap-2">
                  <Icon
                    className={s.decision === 'X' ? 'warn' : s.decision ? 'accent' : 'empty-dot'}
                    size={14}
                  />
                  <strong className="mono truncate">{s.id}</strong>
                  {s.risk !== undefined && <span className={'risk-score ' + severity(s.risk)}>{s.risk}</span>}
                  {s.note && <MessageSquare size={13} className="muted shrink-0" />}
                  {!single && (
                    <span className="ml-auto flex items-center gap-1">
                      <Tag kind={s.errors[0] ?? 'EXACT'} compact />
                      {s.errors.length > 1 && <small>+{s.errors.length - 1}</small>}
                    </span>
                  )}
                </span>
                <span className="snippet">{s.text}</span>
              </button>
            )
          })}
          {!size && (
            <button className="empty mx-auto" onClick={() => change(initialFilter)}>
              <FilterX size={17} />
              清空筛选
            </button>
          )}
        </div>
        {size > 60 && (
          <div className="paging">
            <button disabled={!start} onClick={() => go(start - 1)}>
              <ArrowLeft size={15} />
            </button>
            {start + 1}–{start + view.list.length} / {size}
            <button disabled={start + 60 >= size} onClick={() => go(start + 60)}>
              <ArrowRight size={15} />
            </button>
          </div>
        )}
      </aside>
    </>
  )
}
