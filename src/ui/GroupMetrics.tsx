import { useState } from 'react'
import { ArrowUpRight, GitFork, GitMerge, Network } from 'lucide-react'
import { rpc } from '../client'
import type { GroupStats } from '../rpc'
import { percent } from '../core/types'
import type { GroupReview } from '../core/groupReview'
import type { Inspect } from './GroupWorkspace'

type Props = {
  data: GroupReview
  names: string[]
  jump: (target: Inspect) => void
  project?: string
  locate: (id: string, t: Inspect) => void
}
function GroupTable({
  project,
  baseline,
  locate,
}: {
  project: string
  baseline: boolean
  locate: Props['locate']
}) {
  const [stats, setStats] = useState<GroupStats[]>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  async function show() {
    setLoading(true)
    setError('')
    try {
      const result = await rpc('groupStats', { project, baseline })
      const count = (r: GroupStats) => r.over[0] + r.under[0] + r.edge[0]
      setStats(result.sort((a, b) => count(b) - count(a)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  const pct = (n?: number | null) => (n == null ? '—' : percent(n))
  return (
    <section className="all-groups">
      <button className="btn" disabled={loading} onClick={stats ? () => setStats(undefined) : show}>
        {loading ? '正在计算…' : stats ? '收起各组指标' : '查看各组指标'}
      </button>
      {error && <p role="alert">{error}</p>}
      {stats && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>样本组</th>
                <th>Pairwise F1</th>
                <th>B³ F1</th>
                <th>端点准确率</th>
                <th>误合并对</th>
                <th>漏合并对</th>
                <th>错误关系</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((row) => (
                <tr key={row.id}>
                  <th>{row.id}</th>
                  <td>{pct(row.pairwise)}</td>
                  <td>{pct(row.b3)}</td>
                  <td>{pct(row.accuracy)}</td>
                  {(['over', 'under', 'edge'] as const).map((kind) => {
                    const [count, id] = row[kind]
                    return (
                      <td key={kind}>
                        {id ? (
                          <button className="g-row" onClick={() => locate(row.id, { kind, id, baseline })}>
                            {count}
                            <ArrowUpRight size={14} />
                          </button>
                        ) : (
                          0
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
export function GroupMetrics({ data, names, jump, project, locate }: Props) {
  const [baseline, setBaseline] = useState(false)
  const scores = baseline ? data.baseline : data.metrics
  const g = baseline ? data.original : data.current
  const name = (id: string) => g.clusters.find((c) => c.id === id)?.name
  const edges = scores?.relations
  const over = scores?.over ?? data.alerts.over,
    under = scores?.fragmented ?? data.alerts.under
  const cases = [
    {
      kind: 'over' as const,
      title: '误合并',
      ids: over,
      count: scores?.overPairs,
      num: over.length,
      icon: GitFork,
      unit: baseline ? '同名簇 · B' : '同名簇 · 精修版',
    },
    {
      kind: 'under' as const,
      title: '漏合并',
      ids: under,
      count: scores?.underPairs,
      num: scores?.under.length,
      icon: GitMerge,
      unit: '别名簇 · A',
    },
  ]
  return (
    <section className="group-report scroll">
      <div className="report-inner">
        <div className="g-row report-top">
          <div>
            <div className="g-kicker">
              {g.id}　/　{g.docs.length} 篇文档
            </div>
            <h1>{scores ? '实体聚类与关系端点' : '单图风险提示'}</h1>
          </div>
          {scores && (
            <div className="g-row group-tabs">
              <button className={baseline ? 'on' : ''} onClick={() => setBaseline(true)}>
                A / B 原图
              </button>
              <button className={!baseline ? 'on' : ''} onClick={() => setBaseline(false)}>
                A / Resolved Gold
              </button>
            </div>
          )}
        </div>
        {scores && edges ? (
          <>
            <p>
              参照图 A · {names[0]}　/　{baseline ? 'B · ' + names[1] : 'Resolved Gold'}　　对齐{' '}
              {scores.shared} 个提及，A 独有 {scores.onlyA}，待评侧独有 {scores.onlyB}
            </p>
            <div className="g-scores">
              {(
                [
                  ['Pairwise', scores.pairwise],
                  ['B³', scores.b3],
                ] as const
              ).map(([name, s]) => (
                <article key={name}>
                  <h2>{name} F1</h2>
                  <strong>{s ? percent(s.f1) : '—'}</strong>
                  <p>
                    Precision　{s ? percent(s.precision) : '—'}　 ·　Recall　{s ? percent(s.recall) : '—'}
                  </p>
                </article>
              ))}
              <article>
                <h2>关系端点准确率</h2>
                <strong>{edges.accuracy === null ? '—' : percent(edges.accuracy)}</strong>
                <p>
                  双端正确 {edges.aligned.length - edges.errors.length} / {edges.aligned.length}　 ·　缺失{' '}
                  {edges.missing.length}　新增 {edges.extra.length}
                </p>
              </article>
            </div>
          </>
        ) : (
          <p>
            当前只导入一份图谱。提示来自跨文档邻域、类型与名称相似度。导入两份同组图谱后可计算 Pairwise、B³
            和端点准确率。
          </p>
        )}
        {project && scores && (
          <GroupTable key={String(baseline)} project={project} baseline={baseline} locate={locate} />
        )}
        <div className="g-cases">
          {cases.map(({ kind, title, ids, count, num, icon: Icon, unit }) => (
            <section key={kind}>
              <h2 className="g-row">
                <Icon size={17} />
                {scores ? '' : '疑似'}
                {title}
              </h2>
              <p>{scores ? count + ' 对 · 涉及 ' + num + ' 个' + unit : ids.length + ' 个待核簇'}</p>
              <div className="g-row">
                {ids.map((id) => (
                  <button key={id} className="btn" onClick={() => jump({ kind, id, baseline })}>
                    {id} · {name(id)}
                    <ArrowUpRight size={15} />
                  </button>
                ))}
                {!ids.length && <small>没有待核簇</small>}
              </div>
            </section>
          ))}
        </div>
        {edges && (
          <div className="endpoint-cases">
            <h2 className="g-row">
              <Network size={18} />
              端点归属错误<span className="g-count">{edges.errors.length}</span>
            </h2>
            {edges.errors.map((e) => {
              const row = g.edges.find((r) => r.id === e.b)!
              return (
                <button
                  className="endpoint-row"
                  key={e.b}
                  onClick={() => jump({ kind: 'edge', id: e.b, baseline })}
                >
                  <span className="mono">
                    {e.a} / {e.b}
                  </span>
                  <span>
                    {name(row.head)}　<b>{row.predicate}</b>　{name(row.tail)}
                  </span>
                  <strong>{e.head && e.tail ? '两端' : e.head ? '头端' : '尾端'}归属错误</strong>
                  <ArrowUpRight size={16} />
                </button>
              )
            })}
            {!edges.errors.length && (
              <p>{edges.aligned.length ? '对齐关系的两端归属均一致。' : '没有可对齐的关系。'}</p>
            )}
            <p>
              聚类只统计对齐提及。端点按整个实体簇的成员集合核验，关系两端均正确才计入分子。未对齐关系单列。
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
