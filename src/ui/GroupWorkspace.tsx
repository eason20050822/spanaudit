import { useLayoutEffect, useState } from 'react'
import {
  ArrowRight,
  Braces,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Database,
  Files,
  List,
  Keyboard,
  CheckCheck,
  Scale,
  Flag,
  MessageSquare,
  Package,
  History,
  Network,
  Redo2,
  Undo2,
} from 'lucide-react'
import { DiagnosisDialog } from './DiagnosisDialog'
import type { LocalModel, Prefill } from '../core/diagnosis'
import { Adjudication } from './Adjudication'
import { AgreementDashboard } from './AgreementDashboard'
import { BatchQueue, MarkDialog } from './BatchQueue'
import { useGroupQueue } from './useGroupQueue'
import { ignoreShortcut, statusText, causes, startFilter } from '../core/batch'
import type { DownloadMode } from '../core/batchSession'
import type { Info } from '../rpc'
import { rpc } from '../client'
import { Dialog, Select } from './common'
import { ClusterBoard } from './ClusterBoard'
import { GroupGraph } from './GroupGraph'
import { GroupMetrics } from './GroupMetrics'
import { saveDownload } from './graphExport'

export type VersionKey = 'current' | 'reference' | 'original'
export type Inspect = { kind: 'over' | 'under' | 'edge' | 'decision'; id: string; baseline: boolean }
type Props = {
  info: Info
  metrics: boolean
  review: () => void
  exportOpen: boolean
  diagnosisOpen: boolean
  local: LocalModel
  setLocal: (value: LocalModel) => void
  close: () => void
  modal: boolean
}
export function GroupWorkspace({
  info,
  metrics,
  review,
  exportOpen,
  close,
  modal,
  diagnosisOpen,
  local,
  setLocal,
}: Props) {
  const ids = info.groups!
  const dual = !!info.batch?.agreement
  const [judging, setJudging] = useState(dual)
  const [inspect, setInspect] = useState<Inspect>()
  const [draft, setDraft] = useState<Prefill>()
  const [graph, setGraph] = useState(false)
  const [version, setVersion] = useState<VersionKey>('current')
  const [panel, setPanel] = useState<'note' | 'help' | ''>('')
  const [showQueue, setQueue] = useState(ids.length > 1 && window.innerWidth >= 1320)
  const [downloading, setDownloading] = useState(false)
  const {
    snapshot,
    visible,
    filter,
    load,
    change,
    markActive,
    step,
    replay,
    locate,
    error,
    setError,
    data,
    persistent,
    busy: loading,
  } = useGroupQueue(info, (result, command, target) => {
    setInspect(undefined)
    setDraft(undefined)
    if (target) jump(target, !!result.history.past.length)
    else if (!command) {
      setVersion('current')
      if (result.dual && !graph) setJudging(true)
    }
  })
  const busy = loading || downloading
  const id = data?.current.id ?? ''
  const row = snapshot.rows.find((r) => r.id === id)
  const index = visible.findIndex((r) => r.id === id)
  const history = data?.history
  const editable = !metrics && (judging || graph || version === 'current')
  const [compact, setCompact] = useState(window.innerWidth < 1320)
  useLayoutEffect(() => {
    const media = window.matchMedia('(max-width:1319px)')
    const resize = () => {
      setCompact(media.matches)
      if (media.matches) setQueue(false)
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const shade = showQueue && compact
  function showChoices() {
    setDraft(undefined)
    setJudging(true)
    setGraph(false)
    setVersion('current')
    setInspect(undefined)
    review()
  }
  function showClusters() {
    setJudging(false)
    setGraph(false)
    setInspect(undefined)
    setVersion('current')
    review()
  }
  function showGraph() {
    setDraft(undefined)
    setGraph(true)
    setInspect(undefined)
    review()
  }
  useLayoutEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key === 'Escape' && shade && !modal && !panel) {
        setQueue(false)
        return
      }
      if (modal || panel || ignoreShortcut(e) || !data) return
      const k = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if ((k === 'z' || k === 'y') && editable) {
          e.preventDefault()
          const redo = k === 'y' || e.shiftKey
          if (!downloading && !shade && index >= 0) replay(redo ? 'redo' : 'undo')
        }
        return
      }
      if (k === 'j' || k === 'k') {
        e.preventDefault()
        step(k === 'j' ? 1 : -1)
        return
      }
      if (e.repeat) return
      if (!metrics && !downloading && !shade && (k === 'a' || k === 'x')) {
        e.preventDefault()
        markActive({ status: k === 'a' ? 'approved' : 'flagged' })
        return
      }
      if (busy) return
      if (k === '?') setPanel('help')
      if (k === 'g') graph && !metrics ? showClusters() : showGraph()
      if (metrics || index < 0) return

      if (k === 'n') setPanel('note')
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  function jump(to: Inspect, changed = !!history?.past.length) {
    setJudging(to.kind === 'decision')
    setInspect(to)
    setGraph(to.kind === 'edge')
    setVersion(to.baseline && changed ? 'original' : 'current')
    review()
  }
  async function download(mode: DownloadMode, all = false) {
    if (!data || busy) return
    setDownloading(true)
    try {
      const blob = await rpc('groupExport', { project: info.project, id: all ? undefined : id, mode })
      const name = {
        log: '拆合记录.json',
        groups: all ? '全部样本组.json' : '清洗后图谱.json',
        review: 'review.json',
        zip: 'SpanAudit-review.zip',
        final: 'Adjudicated Gold.json',
        agreement: '双审一致性报告.zip',
        delivery: 'SpanAudit-final.zip',
      }[mode]
      saveDownload(blob, name)
      close()
    } catch (e) {
      setError((e as Error).message)
      close()
    } finally {
      setDownloading(false)
    }
  }
  if (!data)
    return (
      <div className="group-loading" role="status">
        {error || '正在对齐文档与提及…'}
      </div>
    )
  const g = data.current
  const changed = !!history?.past.length
  const pending = snapshot.rows.filter((r) => r.mark.status !== 'approved' || r.dual?.open).length
  return (
    <section className={'group-work ' + (dual ? 'dual-work' : '')}>
      <div className="group-nav">
        <button
          className={'btn queue-toggle ' + (showQueue ? 'lit' : '')}
          aria-label="组队列"
          aria-pressed={showQueue}
          title="组队列"
          onClick={() => setQueue(!showQueue)}
        >
          <List size={16} />
          <span>队列</span>
        </button>
        <div className="group-name">
          <div className="g-kicker">
            {dual ? '双人裁决' : '多文档图谱'}　/　{ids.length} 组
          </div>
          <h1 title={info.name}>{info.name}</h1>
        </div>
        <div className="g-row group-picker">
          <button aria-label="上一组" className="icon" disabled={busy || index <= 0} onClick={() => step(-1)}>
            <ChevronLeft size={17} />
          </button>
          <Select
            aria-label="样本组"
            disabled={busy || !visible.length}
            value={g.id}
            onChange={(e) => {
              void load(e.target.value)
              e.target.blur()
            }}
          >
            {!visible.length && <option value={id}>无匹配</option>}
            {visible.map(({ id }) => (
              <option key={id}>{id}</option>
            ))}
          </Select>
          <button
            aria-label="下一组"
            className="icon"
            disabled={busy || index < 0 || index + 1 >= visible.length}
            onClick={() => step(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>

        <div className="g-row group-tabs">
          {dual && (
            <button className={!metrics && !graph && judging ? 'on' : ''} onClick={showChoices}>
              <Scale size={16} />
              裁决
            </button>
          )}
          <button className={!graph && !judging && !metrics ? 'on' : ''} onClick={showClusters}>
            <Files size={16} />
            实体簇
          </button>
          <button className={graph && !metrics ? 'on' : ''} onClick={showGraph}>
            <Network size={16} />
            关系
          </button>
        </div>
        <div className="g-row g-commands">
          <button
            className="icon group-help"
            aria-label="多文档快捷键"
            title="多文档快捷键 (?)"
            onClick={() => setPanel('help')}
          >
            <Keyboard size={17} />
          </button>
          <span className={persistent ? 'muted' : 'warn'}>
            {persistent ? <Database size={13} /> : <CloudOff size={14} />}
            {busy ? '保存中…' : persistent ? '已存本机' : '仅本次会话'}
          </span>
          {!metrics && (
            <>
              <button
                className="icon"
                aria-label="撤销"
                title="撤销 (Ctrl Z)"
                disabled={busy || !history?.past.length || (!graph && !editable)}
                onClick={() => load(g.id, 'undo')}
              >
                <Undo2 size={17} />
              </button>
              <button
                className="icon"
                aria-label="重做"
                title="重做 (Ctrl Shift Z)"
                disabled={busy || !history?.future.length || (!graph && !editable)}
                onClick={() => load(g.id, 'redo')}
              >
                <Redo2 size={17} />
              </button>
            </>
          )}
        </div>
      </div>
      {error && (
        <button role="alert" className="error-banner" onClick={() => setError('')}>
          {error}　×
        </button>
      )}
      <div className={'batch-stage ' + (showQueue ? 'expanded' : '')}>
        {showQueue && (
          <>
            {shade && (
              <button className="queue-shade" aria-label="关闭组队列" onClick={() => setQueue(false)} />
            )}
            <BatchQueue
              snapshot={snapshot}
              visible={visible}
              current={id}
              busy={busy}
              filter={filter}
              change={change}
              pick={(i) => {
                void load(i)
                if (shade) setQueue(false)
              }}
              close={() => setQueue(false)}
            />
          </>
        )}
        <div className="batch-content">
          {draft && index >= 0 && !metrics && !graph && !judging && (
            <div className="g-row draft-warning" role="status">
              <span>
                建议预填 · {causes[draft.reason]}　请核对后手动提交{draft.kind === 'split' ? '拆分' : '合并'}
              </span>
              <button onClick={() => setDraft(undefined)}>清除预填</button>
            </div>
          )}
          {index < 0 && !metrics ? (
            <div className="batch-clear">
              <p>当前筛选没有匹配的组</p>
              <button className="btn" onClick={() => filter(startFilter)}>
                查看全部组
              </button>
            </div>
          ) : metrics && dual ? (
            <AgreementDashboard
              snapshot={snapshot}
              id={id}
              select={(i) => {
                locate(i, { kind: 'decision', id: i, baseline: false })
                if (shade) setQueue(false)
              }}
            />
          ) : metrics ? (
            <GroupMetrics
              key={g.id}
              data={data}
              jump={jump}
              names={info.names}
              project={ids.length > 1 ? info.project : undefined}
              locate={locate}
            />
          ) : graph ? (
            <GroupGraph key={g.id} project={info.project} data={data} initial={inspect} names={info.names} />
          ) : judging && row && data.dual ? (
            <Adjudication
              key={g.id}
              data={data}
              row={row}
              apply={(command) => void load(g.id, command)}
              edit={showClusters}
              notes={() => setPanel('note')}
              busy={busy}
            />
          ) : (
            <ClusterBoard
              key={JSON.stringify([g.id, version, history?.past.length, draft])}
              draft={draft}
              data={data}
              version={version}
              initial={inspect}
              setVersion={(v) => {
                setVersion(v)
                setDraft(undefined)
                setInspect(undefined)
              }}
              busy={busy}
              apply={(command) => void load(g.id, command)}
              showGraph={showGraph}
            />
          )}
          {!metrics && row && index >= 0 && (
            <div className="group-actions g-row">
              <div className="g-row review-caption">
                <span className={'status-badge ' + row.mark.status}>{statusText[row.mark.status]}</span>
                {row.mark.reason && <span>{causes[row.mark.reason]}</span>}
                {data.dual?.state.manual && !data.dual.state.confirmedCustom && (!judging || graph) ? (
                  <button className="g-row warn" onClick={showChoices}>
                    回到裁决确认方案 <ArrowRight size={14} />
                  </button>
                ) : dual ? (
                  <span className={row.dual?.open ? 'warn' : 'accent'}>
                    {row.dual?.open ? '待判 ' + row.dual.open + ' 项' : '裁决方案已就绪'}
                  </span>
                ) : (
                  !!row.edits && (
                    <span className="accent">
                      已精修{data.archived ? ' · 继承 ' + data.archived + ' 次' : ''}
                    </span>
                  )
                )}
                <span className="truncate muted" title={row.mark.note}>
                  {row.mark.note ||
                    (dual ? 'N 意见　J / K 切组　G 关系' : 'J / K 切组　[ / ] 切文档　G 关系')}
                </span>
              </div>
              <div className="g-row">
                <button className="btn" disabled={busy} onClick={() => setPanel('note')}>
                  <MessageSquare size={15} />
                  {dual ? '裁决意见' : '意见'}
                  <kbd>N</kbd>
                </button>
                <button
                  className={'btn ' + (row.mark.status === 'flagged' ? 'hold' : '')}
                  disabled={busy}
                  onClick={() => change([id], { status: 'flagged' })}
                >
                  <Flag size={14} />
                  存疑<kbd>X</kbd>
                </button>
                <button
                  className="btn primary"
                  disabled={busy || !!row.dual?.open}
                  onClick={() => change([id], { status: 'approved' })}
                >
                  <CheckCheck size={15} />
                  {dual ? '确认裁决' : '本组通过'}
                  <kbd>A</kbd>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {diagnosisOpen && (
        <DiagnosisDialog
          key={id}
          project={info.project}
          group={g}
          config={local}
          change={setLocal}
          close={close}
          fill={(value) => {
            close()
            if (index < 0) filter(startFilter)
            showClusters()
            setDraft(value)
          }}
        />
      )}
      {panel === 'note' && row && (
        <MarkDialog
          id={id}
          mark={row.mark}
          title={dual ? '本组裁决意见' : undefined}
          allowApprove={!row.dual?.open}
          close={() => setPanel('')}
          save={(mark) => {
            void change([id], mark)
            setPanel('')
          }}
        />
      )}
      {panel === 'help' && (
        <Dialog title="多文档快捷键" onClose={() => setPanel('')}>
          <div className="dialog-body shortcuts">
            {Object.entries({
              'J / K': '下一组 / 上一组',
              '[ / ]': '上一文档 / 下一文档',
              S: '拆分选中提及',
              M: '合并选中实体簇',
              G: '关系图与实体簇切换',
              'Ctrl Z / Y': '撤销 / 重做',
              A: '本组通过',
              X: '标为存疑',
              N: '填写组级原因和意见',
            }).map(([key, label]) => (
              <div key={key}>
                <span>{label}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
          </div>
        </Dialog>
      )}
      {exportOpen && (
        <Dialog title="导出多文档图谱" onClose={close}>
          <div className="dialog-body">
            {dual ? (
              <>
                <div className="muted">
                  {ids.length} 组 · {pending ? '尚有 ' + pending + ' 组待裁决或存疑' : '全部已确认'}
                </div>
                <button
                  className="export-card pack"
                  disabled={busy || !!pending}
                  onClick={() => download('delivery', true)}
                >
                  <Package />
                  <span>
                    <b>最终交付包.zip</b>
                    <small>{pending ? '请先确认所有组的裁决' : '最终金标、双审报告、三线表与裁决记录'}</small>
                  </span>
                  <ArrowRight />
                </button>
                <button className="export-card" disabled={busy} onClick={() => download('agreement', true)}>
                  <Package />
                  <span>
                    <b>双审一致性报告.zip</b>
                    <small>Markdown、LaTeX 三线表与裁决记录 JSON</small>
                  </span>
                  <ArrowRight />
                </button>
                <button
                  className="export-card"
                  disabled={busy || !!pending}
                  onClick={() => download('final', true)}
                >
                  <Braces />
                  <span>
                    <b>Adjudicated Gold.json</b>
                    <small>{pending ? '请先确认所有组的裁决' : '按原图顺序输出全部最终图谱'}</small>
                  </span>
                  <ArrowRight />
                </button>
              </>
            ) : (
              <>
                <div className="muted">
                  {g.id} · {changed ? 'Resolved Gold' : data.archived ? '已导入修订' : '原图'} ·{' '}
                  {g.docs.length} 篇文档
                </div>
                <button className="export-card pack" disabled={busy} onClick={() => download('zip', true)}>
                  <Package />
                  <span>
                    <b>整批汇总包.zip</b>
                    <small>{ids.length} 组 · 修订 JSON、审核统计 Markdown 与 LaTeX 表</small>
                  </span>
                  <ArrowRight />
                </button>
                <button className="export-card" disabled={busy} onClick={() => download('review', true)}>
                  <Files />
                  <span>
                    <b>盲审修订 review.json</b>
                    <small>仅含本方图谱、结论与操作，用于双审对照</small>
                  </span>
                  <ArrowRight />
                </button>
                <button className="export-card" disabled={busy} onClick={() => download('groups')}>
                  <Braces />
                  <span>
                    <b>清洗后图谱.json</b>
                    <small>当前组，沿用{data.reference ? ' B 侧' : ''}原始结构与证据</small>
                  </span>
                  <ArrowRight />
                </button>
                {ids.length > 1 && (
                  <button className="export-card" disabled={busy} onClick={() => download('groups', true)}>
                    <Files />
                    <span>
                      <b>全部样本组.json</b>
                      <small>{ids.length} 组，按导入顺序输出 JSON 数组</small>
                    </span>
                    <ArrowRight />
                  </button>
                )}
                <button className="export-card" disabled={busy} onClick={() => download('log')}>
                  <History />
                  <span>
                    <b>拆合记录.json</b>
                    <small>当前组的操作、冲突标签与人工确认</small>
                  </span>
                  <ArrowRight />
                </button>
                <p>仅导出已提交的拆合。勾选提及或填写名称后，请先提交再导出。</p>
                {!!data.archived && (
                  <p>修订包中已有的 {data.archived} 次操作会保留在记录里。撤销只影响导入后的修改。</p>
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
    </section>
  )
}
