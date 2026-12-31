import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleHelp,
  Columns2,
  Database,
  GitCompareArrows,
  List,
  MessageSquareText,
  Network,
  RotateCcw,
  PenLine,
  X,
} from 'lucide-react'
import { RiskCard } from './Audit'
import { GraphPanel } from './Graph'
import type { Evidence } from '../core/relations'
import { Editor } from './Editor'
import { segment } from '../core/align'
import { type Decision, type Entity, type Pair, type Version, type Diff, decisionText } from '../core/types'
import type { Info, View } from '../rpc'
import { color, ink, Label, Select, Tag, Tip } from './common'

function Passage({
  text,
  entities,
  hover,
  support,
}: {
  text: string
  entities: Entity[]
  hover?: Diff
  support?: Evidence
}) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = body.current,
      hit = el?.querySelector('.sentence-hit')
    if (el)
      el.scrollTop = hit
        ? el.scrollTop +
          hit.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          el.clientHeight * 0.4
        : 0
  }, [support, text])
  return (
    <div className="passage" dir="auto" ref={body}>
      {segment(text, entities).map(({ start, end, text, active }) => {
        let output: React.ReactNode = text
        if (support?.located && support.start < end && support.end > start) {
          const chars = Array.from(text),
            a = Math.max(0, support.start - start),
            b = Math.min(end, support.end) - start
          output = (
            <span key={'sup' + start}>
              {chars.slice(0, a).join('')}
              <span className="sentence-hit">{chars.slice(a, b).join('')}</span>
              {chars.slice(b).join('')}
            </span>
          )
        }
        if (!active.length) return output
        const front = active[active.length - 1]
        const hot = active.some((e) => e === hover?.a || e === hover?.b)
        return (
          <Tip key={start} entities={active}>
            <mark
              className={hot ? 'hot' : ''}
              style={{
                ...ink(color(front.label)),
                whiteSpace:
                  end - start < 9 && front.label.length < 8 && !text.includes('\n') ? 'nowrap' : 'pre-wrap',
                boxShadow:
                  active.length > 1
                    ? active
                        .slice(0, -1)
                        .map((e, i) => '0 ' + (3 + i * 3) + 'px 0 ' + color(e.label))
                        .reverse()
                        .join(',')
                    : undefined,
              }}
            >
              {output}
              {active
                .filter((e) => e.end === end)
                .reverse()
                .map((e, j) => (
                  <span
                    className="mark-label"
                    key={j}
                    data-label={e.label}
                    style={{ color: color(e.label) }}
                  />
                ))}
            </mark>
          </Tip>
        )
      })}
    </div>
  )
}
function Card({
  i,
  info,
  version,
  text,
  swap,
  hover,
  support,
}: {
  i: number
  info: Info
  version: Version | null
  text: string
  swap: (p: Pair) => void
  hover?: Diff
  support?: Evidence
}) {
  const { names, pair } = info
  function change(value: number) {
    const p: Pair = [...pair]
    if (p[1 - i] === value) p[1 - i] = p[i]
    p[i] = value
    swap(p)
  }
  return (
    <article className="version panel">
      <div className="card-title">
        <span className={'side ' + (i ? 'right-side' : '')}>{i ? 'B' : 'A'}</span>
        {names.length > 1 ? (
          <Select
            aria-label={i ? '右侧版本' : '左侧版本'}
            value={pair[i]}
            className="version-select"
            onChange={(e) => change(Number(e.target.value))}
          >
            {names.map((name, j) => (
              <option key={j} value={j}>
                {name}
              </option>
            ))}
          </Select>
        ) : (
          <b>{names[0]}</b>
        )}
        <span className="muted ml-auto shrink-0">
          {version ? version.entities.length + ' 个实体' : '缺少记录'}
        </span>
      </div>
      <Passage text={text} entities={version?.entities ?? []} hover={hover} support={support} />
    </article>
  )
}
function KB({ s }: { s?: Entity }) {
  if (!s) return <span className="muted">—</span>
  return (
    <Tip entities={[s]}>
      <span className="mono kb">{s.kb_id || s.kb_name || '—'}</span>
    </Tip>
  )
}
function Confidence({ score }: { score?: number }) {
  if (score === undefined) return <span className="muted">—</span>
  return (
    <span
      className="confidence mono"
      style={ink(score < 0.6 ? '#ff828f' : score < 0.85 ? '#efb967' : '#58d6b0')}
    >
      <span className="track">
        <i style={{ width: score * 100 + '%' }} />
      </span>
      {Math.round(score * 100)}%
    </span>
  )
}
function DiffRow({ d, single, setHover }: { d: Diff; single: boolean; setHover: (v?: Diff) => void }) {
  const { a, b } = d
  const first = (a || b)!
  return (
    <tr onMouseEnter={() => setHover(d)} onMouseLeave={() => setHover()}>
      {!single && (
        <td>
          <Tag kind={d.kind} />
        </td>
      )}
      <td>
        <Tip entities={[first]}>{first.mention}</Tip>
        {a && b && a.mention !== b.mention && (
          <>
            <span className="arrow">→</span>
            <Tip entities={[b]}>{b.mention}</Tip>
          </>
        )}
      </td>
      <td>
        <Label label={first.label} />
        {a && b && a.label !== b.label && (
          <>
            <span className="arrow">→</span>
            <Label label={b.label} />
          </>
        )}
      </td>
      {single && (
        <td className="mono">
          [{a!.start}, {a!.end})
        </td>
      )}
      <td>
        <KB s={a} />
      </td>
      {single ? (
        <td>{a?.kb_name || '—'}</td>
      ) : (
        <td className={d.kind === 'LINK_ERROR' ? 'link-wrong' : ''}>
          <KB s={b} />
        </td>
      )}
      <td>
        <Confidence score={single ? a?.confidence : b?.confidence} />
      </td>
    </tr>
  )
}
export function Studio({
  info,
  view,
  go,
  decide,
  swap,
  noteRef,
  note,
  edit,
  showList,
  reset,
  saving,
  editing,
  toggleEdit,
  saveGold,
  jump,
}: {
  info: Info
  view: View
  go: (step: number) => void
  decide: (choice: Decision) => void
  swap: (pair: Pair) => void
  noteRef: RefObject<HTMLTextAreaElement | null>
  note: string
  edit: (s: string) => void
  showList: () => void
  reset: () => void
  jump: (id: string) => void
  editing: boolean
  toggleEdit: () => void
  saveGold: (v?: Version) => void
  saving: boolean
}) {
  const [only, setOnly] = useState(false)
  const [support, highlight] = useState<Evidence>()
  const [relations, setRelations] = useState(false)
  const [hover, setHover] = useState<Diff>()
  const scroller = useRef<HTMLElement>(null)
  const { current, review, index, size, persistent } = view
  const { pair, names } = info
  const single = names.length === 1
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
    setHover(undefined)
  }, [current?.row.id])
  useEffect(() => {
    setRelations(false)
    setOnly(false)
  }, [info])
  if (!current)
    return (
      <div className="no-match">
        <List size={28} />
        <h2>没有符合条件的样本</h2>
        <button className="btn" onClick={reset}>
          清空筛选
        </button>
      </div>
    )
  const { row, diff } = current
  const rows: Diff[] = single
    ? row.versions[0]!.entities.map((a) => ({ a, kind: 'EXACT' }))
    : diff.filter((d) => !only || d.kind !== 'EXACT')
  const decision = review.decision
  const shown = single ? [0] : pair
  const goldRank = row.candidates?.indexOf(row.versions[0]?.entities[0]?.kb_id ?? '') ?? -1
  const relationCount = shown.reduce((n, i) => n + (row.versions[i]?.relations.length ?? 0), 0)
  return (
    <div className="studio">
      <main ref={scroller} className="scroll">
        <div className="container-inner">
          <div className="sample-toolbar">
            <button className="mobile icon" aria-label="样本列表" onClick={showList}>
              <List size={19} />
            </button>
            <h1 className="mono truncate" title={row.id}>
              {row.id}
            </h1>
            <span className={'review-state ' + (decision === 'X' ? 'warn' : decision ? 'accent' : '')}>
              <Circle size={7} fill="currentColor" />
              {decisionText[decision]}
            </span>
            <button
              className={'btn toggle-edit ml-auto ' + (editing ? 'lit' : '')}
              aria-label={editing ? '完成精修' : '编辑修正'}
              aria-pressed={editing}
              onClick={toggleEdit}
            >
              {editing ? <X size={15} /> : <PenLine size={15} />}
              <span>{editing ? '完成精修' : '编辑修正'}</span>
              <kbd>E</kbd>
            </button>
            <div className="pager flex items-center">
              <span className="mono">
                <b>{index + 1}</b> / {size}
              </span>
              <button
                className="btn"
                aria-label="上一条"
                title="上一条 (K)"
                disabled={index === 0}
                onClick={() => go(-1)}
              >
                <ChevronLeft size={16} />
                <kbd>K</kbd>
              </button>
              <button
                className="btn"
                aria-label="下一条"
                title="下一条 (J)"
                disabled={index === size - 1}
                onClick={() => go(1)}
              >
                <kbd>J</kbd>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          {row.candidates && !editing && (
            <div className="rank-line">
              <span>候选 {row.candidates.length}</span>
              <span>{goldRank < 0 ? '候选未命中 Gold' : 'Gold 排名 #' + (goldRank + 1)}</span>
              <button onClick={toggleEdit}>编辑候选链接</button>
            </div>
          )}
          {review.risk && <RiskCard risk={review.risk} />}
          {editing ? (
            <Editor
              key={row.id}
              row={row}
              pair={pair}
              review={review}
              labels={info.metrics.labels}
              save={saveGold}
            />
          ) : (
            <>
              <div className={'versions grid gap-4 ' + (single ? '' : 'dual')}>
                {shown.map((v, i) => (
                  <Card
                    key={i}
                    i={i}
                    info={info}
                    version={row.versions[v]}
                    text={row.text}
                    swap={swap}
                    hover={hover}
                    support={support?.rowId === row.id ? support : undefined}
                  />
                ))}
              </div>
              {review.resolved && (
                <div className="resolved-preview panel">
                  <button className="edit-head" onClick={toggleEdit}>
                    <PenLine size={16} />
                    <b>Resolved Gold</b>
                    <span className="muted">{review.resolved.entities.length} 个实体 · 导出优先</span>
                  </button>
                  <Passage text={row.text} entities={review.resolved.entities} />
                </div>
              )}
            </>
          )}
          <section className="panel alignment">
            <div className="tablebar">
              <button className={!relations ? 'selected' : ''} onClick={() => setRelations(false)}>
                <GitCompareArrows size={17} />
                {single ? '实体明细' : '实体对齐'}
                <span className="badge">{rows.length}</span>
              </button>
              <button className={relations ? 'selected' : ''} onClick={() => setRelations(true)}>
                <Network size={16} />
                关系<span className="badge">{relationCount}</span>
              </button>
              {!single && !relations && (
                <label className="toggle ml-auto">
                  <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
                  <i />
                  仅看差异
                </label>
              )}
            </div>
            {relations ? (
              <GraphPanel row={row} pair={pair} highlight={highlight} jump={jump} />
            ) : (
              <div className="table-scroll">
                <table className="diff-table">
                  <thead>
                    <tr>
                      {!single && <th>差异类型</th>}
                      <th>实体提及</th>
                      <th>实体类型</th>
                      {single ? (
                        <>
                          <th>字符区间</th>
                          <th>KB ID</th>
                          <th>标准名称</th>
                        </>
                      ) : (
                        <>
                          <th>
                            <span className="a-text">A</span> · KB ID
                          </th>
                          <th>
                            <span className="b-text">B</span> · KB ID
                          </th>
                        </>
                      )}
                      <th>{!single && 'B · '}置信度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((d, i) => (
                      <DiffRow key={i} d={d} single={single} setHover={setHover} />
                    ))}
                  </tbody>
                </table>
                {!rows.length && <div className="empty">没有{only ? '差异' : '实体'}记录</div>}
              </div>
            )}
          </section>
          <div className="note-area">
            <label htmlFor="note">
              <MessageSquareText size={16} />
              审核意见 <kbd>N</kbd>
            </label>
            <span className="save-state ml-auto">
              {persistent ? (
                <>
                  <CheckCheck size={15} />
                  {saving ? '正在保存' : '已自动保存'}
                </>
              ) : (
                <>
                  <Database size={15} />
                  仅本次会话，请及时导出
                </>
              )}
            </span>
            <textarea
              id="note"
              ref={noteRef}
              rows={2}
              value={note}
              placeholder="添加本条审核意见…"
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)))
                  e.currentTarget.blur()
              }}
            />
          </div>
        </div>
      </main>
      <div className="actionbar">
        <div className="container-inner flex items-center gap-3">
          <button
            className="btn primary"
            disabled={editing || !!review.resolved}
            title={review.resolved ? '请先在编辑器还原原版' : editing ? '完成编辑后可选择版本' : undefined}
            aria-pressed={decision === 'A'}
            onClick={() => decide('A')}
          >
            <Check size={17} />
            {single ? '确认通过' : '采纳左侧'}
            <kbd>A</kbd>
          </button>
          {!single && (
            <button
              className="btn adopt-b"
              disabled={editing || !!review.resolved}
              title={review.resolved ? '请先在编辑器还原原版' : editing ? '完成编辑后可选择版本' : undefined}
              aria-pressed={decision === 'B'}
              onClick={() => decide('B')}
            >
              <Check size={17} />
              采纳右侧<kbd>B</kbd>
            </button>
          )}
          <button className="btn flag" aria-pressed={decision === 'X'} onClick={() => decide('X')}>
            <CircleHelp size={17} />
            存疑<kbd>X</kbd>
          </button>
          {decision === 'R' ? (
            <span className="flow-hint ml-auto accent">精修版优先导出</span>
          ) : decision ? (
            <button
              className="icon ml-auto"
              onClick={() => decide('')}
              aria-label="撤销决策"
              title="撤销决策"
            >
              <RotateCcw size={16} />
            </button>
          ) : (
            <span className="flow-hint ml-auto">
              <Columns2 size={15} />
              <kbd>J</kbd>
              <kbd>K</kbd> 切换样本
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
