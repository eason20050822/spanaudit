import { ArrowUpRight } from 'lucide-react'
import { useState } from 'react'
import type { Agreement } from '../core/agreement'
import { progress, type BatchSnapshot } from '../core/batch'
import { percent } from '../core/types'

const fmt = (n?: number | null) => (n == null ? '—' : percent(n))
export const kText = (n: number | null) => (n == null ? '—' : n.toFixed(3))
export function Scores({ result: r }: { result: Agreement }) {
  return (
    <div className="agreement-scores">
      {(
        [
          ['Pairwise F1', r.pairwise],
          ['B³ F1', r.b3],
        ] as const
      ).map(([title, score]) => (
        <div key={title}>
          <span>{title}</span>
          <b>{fmt(score?.f1)}</b>
          <small>
            P {fmt(score?.precision)}　R {fmt(score?.recall)}
          </small>
        </div>
      ))}
      <div>
        <span>关系端点一致率</span>
        <b>{fmt(r.accuracy)}</b>
        <small>
          双端一致 {r.correct} / {r.aligned}
        </small>
      </div>
      <div>
        <span>冲突标签 κ</span>
        <b>{kText(r.reasons.value)}</b>
        <small>
          同标签 {r.reasons.same} / {r.reasons.n}　单侧缺 {r.reasons.missing}
        </small>
      </div>
    </div>
  )
}

export function AgreementDashboard({
  snapshot,
  select,
  id,
}: {
  snapshot: BatchSnapshot
  select: (id: string) => void
  id: string
}) {
  const { rows, agreement: r } = snapshot
  const [disputes, setDisputes] = useState(false)
  if (!r) return null
  const totals = progress(rows)
  return (
    <div className="scroll dual-scroll">
      <section className="agreement-report">
        <div className="g-kicker">INTER-ANNOTATOR AGREEMENT</div>
        <h2>双审一致性</h2>
        <p>
          原始 A × B　·　共 {rows.length} 组　·　{totals.disputed} 组争议，{totals.unresolved} 组待裁决
        </p>
        <Scores result={r} />
        <div className="agreement-basis">
          <p>按 A 为参照侧计算。组内同簇对合计后计算 Pairwise，B³ 按对齐提及加权。裁决不改变原始分数。</p>
          <p>
            对齐提及 {r.shared}，A / B 独有 {r.onlyA} / {r.onlyB}。仅比较已对齐的关系，A / B 独有 {r.missing}{' '}
            / {r.extra}。
          </p>
          <p>
            组级 κ {kText(r.groupReasons.value)}（{r.groupReasons.n} 对），簇级 κ{' '}
            {kText(r.clusterReasons.value)}（{r.clusterReasons.n} 对）。未填不计，UNKNOWN
            单列。少于两对或期望一致率为 1 时显示「—」。
          </p>
        </div>
        <header className="g-row">
          <h3>逐组对照</h3>
          <label className="g-row">
            <input type="checkbox" checked={disputes} onChange={(e) => setDisputes(e.target.checked)} />
            只看争议
          </label>
        </header>
        <div className="scroll agreement-table">
          <table>
            <thead>
              <tr>
                {['样本组', 'Pairwise F1', 'B³ F1', '端点一致率', '标签 κ', '标签对', '裁决状态', ''].map(
                  (t) => (
                    <th key={t}>{t}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((t) => !disputes || t.dual?.disputed)
                .map((row) => {
                  const d = row.dual!,
                    s = d.local
                  return (
                    <tr key={row.id} className={row.id === id ? 'active' : ''} onClick={() => select(row.id)}>
                      <td className="mono">
                        <button className="accent" aria-label={'查看裁决 ' + row.id}>
                          {row.id}
                        </button>
                      </td>
                      <td>{fmt(row.pairwise)}</td>
                      <td>{fmt(row.b3)}</td>
                      <td>{fmt(row.accuracy)}</td>
                      <td>{kText(s.reasons.value)}</td>
                      <td>
                        {s.reasons.same} / {s.reasons.n}
                      </td>
                      <td className={row.mark.status !== 'approved' ? 'warn' : ''}>
                        {row.mark.status === 'flagged'
                          ? '存疑'
                          : row.mark.status === 'pending'
                            ? '待裁决'
                            : d.disputed
                              ? '已裁决'
                              : '共识'}
                      </td>
                      <td>
                        <ArrowUpRight size={15} />
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
