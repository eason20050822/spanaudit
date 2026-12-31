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
} from 'lucide-react'
import { segment } from '../core/align'
import { type Decision, type Entity, type Pair, type Version, type Diff, decisionText } from '../core/types'
import type { Info, View } from '../rpc'
import { color, ink, Label, Select, Tag, Tip } from './common'

function Passage({ text, entities, hover }: { text: string; entities: Entity[]; hover?: Diff }) {
  return (
    <div className="passage">
      {segment(text, entities).map(({ start, end, text, active }) => {
        if (!active.length) return text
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
              {text}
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
}: {
  i: number
  info: Info
  version: Version | null
  text: string
  swap: (p: Pair) => void
  hover?: Diff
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
      <Passage text={text} entities={version?.entities ?? []} hover={hover} />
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
  saving: boolean
}) {
  const [only, setOnly] = useState(false)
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
            <div className="pager ml-auto flex items-center">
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
              />
            ))}
          </div>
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
              <div className={'relations grid gap-4 ' + (single ? '' : 'dual')}>
                {shown.map((v, i) => (
                  <div key={v}>
                    <b>
                      {i ? 'B' : 'A'} · {names[v]}
                    </b>
                    {row.versions[v]?.relations.length ? (
                      row.versions[v]!.relations.map((r, j) => (
                        <pre key={j}>{JSON.stringify(r, null, 2)}</pre>
                      ))
                    ) : (
                      <p>暂无关系</p>
                    )}
                  </div>
                ))}
              </div>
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
          <button className="btn primary" aria-pressed={decision === 'A'} onClick={() => decide('A')}>
            <Check size={17} />
            {single ? '确认通过' : '采纳左侧'}
            <kbd>A</kbd>
          </button>
          {!single && (
            <button className="btn adopt-b" aria-pressed={decision === 'B'} onClick={() => decide('B')}>
              <Check size={17} />
              采纳右侧<kbd>B</kbd>
            </button>
          )}
          <button className="btn flag" aria-pressed={decision === 'X'} onClick={() => decide('X')}>
            <CircleHelp size={17} />
            存疑<kbd>X</kbd>
          </button>
          {decision ? (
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
