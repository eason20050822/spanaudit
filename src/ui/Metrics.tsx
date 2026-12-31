import { useState } from 'react'
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { ArrowLeft, ChartNoAxesColumn, Grid2X2, Info as InfoIcon } from 'lucide-react'
import { initialFilter, EMPTY, definitions, scores, kinds, titles, percent } from '../core/types'
import type { Info } from '../rpc'
import type { Change } from './Queue'
import { colors } from './common'

export function Metrics({ info, change }: { info: Info; change: Change }) {
  const { metrics: m, names, pair } = info
  const [r, setR] = useState(0),
    [c, setC] = useState(0)
  const labels = [...m.labels, EMPTY]
  const limit = 24
  let max = 1
  m.matrix.forEach((row) =>
    row.forEach((n) => {
      max = Math.max(max, n)
    }),
  )
  const dist = kinds.map((k) => ({ type: k, label: titles[k], count: m.counts[k] }))
  const pager = (start: number, set: (n: number) => void, name: string) => (
    <div className="paging">
      <button disabled={!start} onClick={() => set(start - limit)}>
        上一组{name}
      </button>
      {start + 1}–{Math.min(start + limit, labels.length)} / {labels.length}
      <button disabled={start + limit >= labels.length} onClick={() => set(start + limit)}>
        下一组{name}
      </button>
    </div>
  )
  return (
    <main className="metrics scroll">
      <div className="container-inner">
        <div className="metrics-heading flex items-center gap-3">
          <h1>评测看板</h1>
          <span className="muted truncate">
            {info.name} · {info.count} 条样本
          </span>
          <a className="btn ml-auto" href="#/review">
            <ArrowLeft size={15} />
            返回审校
          </a>
        </div>
        {names.length < 2 ? (
          <div className="no-match">
            <InfoIcon />
            当前为单文件质检，请导入对照版本后查看评测。
          </div>
        ) : (
          <>
            <div className="metric-pair">
              <span className="a-text">A · {names[pair[0]]}</span>　{m.scores[0].gold} 个实体　 /　
              <span className="b-text">B · {names[pair[1]]}</span>　{m.scores[0].pred} 个实体
            </div>
            <div className="score-grid">
              {m.scores.map((s, i) => (
                <div key={i} className="score panel">
                  <h3>{scores[i]}</h3>
                  <div className="flex items-baseline gap-2">
                    <strong>{percent(s.micro)}</strong>
                    <span>Micro-F1</span>
                  </div>
                  <dl>
                    {(['Precision', 'Recall', 'Macro-F1'] as const).map((k, j) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{percent([s.precision, s.recall, s.macro][j])}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
              <div className="score panel">
                <h3>Cohen’s Kappa</h3>
                <div className="flex items-baseline gap-2">
                  <strong>{m.kappa?.toFixed(4) ?? '—'}</strong>
                  <span>κ</span>
                </div>
                <p>
                  {m.units} 个区间
                  <br />
                  按精确边界与实体类型统计一致性
                </p>
              </div>
            </div>
            <div className="lab-grid">
              <section className="panel chart">
                <h2>
                  <ChartNoAxesColumn size={18} />
                  差异分布
                </h2>
                <p>共 {m.total} 个对齐项，点击柱形查看样本</p>
                <div className="plot">
                  <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
                    <BarChart layout="vertical" data={dist} margin={{ left: 2, right: 38 }}>
                      <XAxis type="number" hide domain={[0, 'dataMax']} />
                      <YAxis
                        type="category"
                        width={68}
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 13, fill: '#b7bfcb' }}
                      />
                      <Bar
                        dataKey="count"
                        barSize={19}
                        radius={[0, 4, 4, 0]}
                        minPointSize={3}
                        isAnimationActive={false}
                        style={{ cursor: 'pointer' }}
                        onClick={(_, i) => change({ ...initialFilter, kind: kinds[i] })}
                      >
                        {dist.map((d) => (
                          <Cell key={d.type} fill={colors[d.type]} />
                        ))}
                        <LabelList dataKey="count" position="right" fill="#dde3ed" fontSize={13} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
              <section className="panel matrix">
                <h2>
                  <Grid2X2 size={17} />
                  实体类型混淆矩阵
                </h2>
                <p>行 A × 列 B，∅ 表示该区间无实体。点击任意单元格筛选。</p>
                {labels.length > limit && (
                  <>
                    {pager(r, setR, '行')}
                    {pager(c, setC, '列')}
                  </>
                )}
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>A ＼ B</th>
                        {labels.slice(c, c + limit).map((b) => (
                          <th key={b} title={b}>
                            {b}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {labels.slice(r, r + limit).map((a) => (
                        <tr key={a}>
                          <th title={a}>{a}</th>
                          {labels.slice(c, c + limit).map((b) => {
                            const n = m.matrix.get(a)?.get(b) ?? 0
                            return (
                              <td key={b}>
                                <button
                                  aria-label={a + ' → ' + b + ' · ' + n}
                                  title={a + ' → ' + b + ' · ' + n}
                                  className={n ? 'filled' : ''}
                                  style={
                                    n
                                      ? {
                                          background:
                                            'rgba(' +
                                            (a === b ? '50,189,152' : '231,113,93') +
                                            ',' +
                                            (0.22 + 0.56 * Math.sqrt(n / max)) +
                                            ')',
                                        }
                                      : {}
                                  }
                                  onClick={() => change({ ...initialFilter, cell: [a, b] })}
                                >
                                  {n}
                                </button>
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <details className="panel explain">
              <summary>计算口径与缺失值处理</summary>
              {definitions.map((v, i) => (
                <p key={i}>
                  {scores[i]} · {v}。命中 {m.scores[i].tp} 项。
                </p>
              ))}
              <p>
                同一样本内一对一匹配。Macro-F1 为两侧类别并集的算术平均，精确率、召回率和 F1 的零分母记为
                0。两侧都没有链接 ID 时，边界、类型相同可判一致，但不计为链接命中。
              </p>
              <p>
                矩阵和 κ 使用区间并集，边界偏移各记一次缺失。不枚举双方都没有标记的区间。κ 的分母为零时显示
                —。所有评测使用完整原始版本。
              </p>
            </details>
          </>
        )}
      </div>
    </main>
  )
}
