import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Braces,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Database,
  Files,
  History,
  Network,
  Redo2,
  Undo2,
} from 'lucide-react'
import type { Info } from '../rpc'
import { rpc } from '../client'
import type { Command } from '../core/groupEdit'
import type { GroupReview } from '../core/groupReview'
import { Dialog, Select } from './common'
import { ClusterBoard } from './ClusterBoard'
import { GroupGraph } from './GroupGraph'
import { GroupMetrics } from './GroupMetrics'
import { saveDownload } from './graphExport'

export type VersionKey = 'current' | 'reference' | 'original'
export type Inspect = { kind: 'over' | 'under' | 'edge'; id: string; baseline: boolean }
type Props = {
  info: Info
  metrics: boolean
  review: () => void
  exportOpen: boolean
  close: () => void
  modal: boolean
}
type Result = GroupReview & { persistent: boolean }

export function GroupWorkspace({ info, metrics, review, exportOpen, close, modal }: Props) {
  const ids = info.groups!
  const [data, setData] = useState<Result>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inspect, setInspect] = useState<Inspect>()
  const [graph, setGraph] = useState(false)
  const [version, setVersion] = useState<VersionKey>('current')
  const index = ids.indexOf(data?.current.id ?? '')
  const history = data?.history
  const editable = !metrics && !graph && version === 'current'
  async function load(id: string, command?: Command, target?: Inspect) {
    if (!id || busy) return
    setError('')
    setBusy(true)
    try {
      const result = await rpc('group', { id, project: info.project, command })
      setData(result)
      setInspect(undefined)
      if (target) jump(target, !!result.history.past.length)
      else if (!command) setVersion('current')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load(ids.includes(info.position) ? info.position : ids[0])
  }, [])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        modal ||
        busy ||
        e.isComposing ||
        (e.target as Element)?.closest('input,select,textarea,[contenteditable]')
      )
        return
      const key = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if ((key === 'z' || key === 'y') && editable) {
          e.preventDefault()
          const redo = key === 'y' || e.shiftKey
          if (redo ? history?.future.length : history?.past.length)
            void load(ids[index], redo ? 'redo' : 'undo')
        }
      } else if (key === 'j' || key === 'k') void load(ids[index + (key === 'j' ? 1 : -1)])
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  function jump(to: Inspect, changed = !!history?.past.length) {
    setInspect(to)
    setGraph(to.kind === 'edge')
    setVersion(to.baseline && changed ? 'original' : 'current')
    review()
  }
  async function download(all: boolean, log: boolean) {
    if (!data || busy) return
    setBusy(true)
    try {
      const id = all ? undefined : data.current.id
      const blob = await rpc('groupExport', { project: info.project, id, log })
      saveDownload(blob, log ? '拆合记录.json' : all ? '全部样本组.json' : '清洗后图谱.json')
      close()
    } catch (e) {
      setError((e as Error).message)
      close()
    } finally {
      setBusy(false)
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
  return (
    <section className="group-work">
      <div className="group-nav">
        <div className="group-name">
          <div className="g-kicker">多文档图谱　/　{ids.length} 组</div>
          <h1 title={info.name}>{info.name}</h1>
        </div>
        <div className="g-row group-picker">
          <button
            aria-label="上一组"
            className="icon"
            disabled={busy || index <= 0}
            onClick={() => load(ids[index - 1])}
          >
            <ChevronLeft size={17} />
          </button>
          <Select aria-label="样本组" disabled={busy} value={g.id} onChange={(e) => load(e.target.value)}>
            {ids.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </Select>
          <button
            aria-label="下一组"
            className="icon"
            disabled={busy || index + 1 >= ids.length}
            onClick={() => load(ids[index + 1])}
          >
            <ChevronRight size={17} />
          </button>
        </div>
        <div className="g-row group-tabs">
          <button
            className={!graph && !metrics ? 'on' : ''}
            onClick={() => {
              setGraph(false)
              setInspect(undefined)
              setVersion('current')
              review()
            }}
          >
            <Files size={16} />
            实体簇
          </button>
          <button
            className={graph && !metrics ? 'on' : ''}
            onClick={() => {
              setGraph(true)
              setInspect(undefined)
              review()
            }}
          >
            <Network size={16} />
            关系
          </button>
        </div>
        <div className="g-row g-commands">
          <span className={data.persistent ? 'muted' : 'warn'}>
            {data.persistent ? <Database size={13} /> : <CloudOff size={14} />}
            {busy ? '保存中…' : data.persistent ? '已存本机' : '仅本次会话'}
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
      {metrics ? (
        <GroupMetrics
          key={g.id}
          data={data}
          jump={jump}
          names={info.names}
          project={ids.length > 1 ? info.project : undefined}
          locate={(id, t) => void load(id, undefined, t)}
        />
      ) : graph ? (
        <GroupGraph key={g.id} data={data} initial={inspect} names={info.names} />
      ) : (
        <ClusterBoard
          key={JSON.stringify([g.id, version, history?.past.length])}
          data={data}
          version={version}
          initial={inspect}
          setVersion={(v) => {
            setVersion(v)
            setInspect(undefined)
          }}
          busy={busy}
          apply={(command) => void load(g.id, command)}
          showGraph={() => {
            setInspect(undefined)
            setGraph(true)
          }}
        />
      )}
      {exportOpen && (
        <Dialog title="导出多文档图谱" onClose={close}>
          <div className="dialog-body">
            <div className="muted">
              {g.id} · {changed ? 'Resolved Gold' : '原图'} · {g.docs.length} 篇文档
            </div>
            <button className="export-card" disabled={busy} onClick={() => download(false, false)}>
              <Braces />
              <span>
                <b>清洗后图谱.json</b>
                <small>当前组，沿用{data.reference ? ' B 侧' : ''}原始结构与证据</small>
              </span>
              <ArrowRight />
            </button>
            {ids.length > 1 && (
              <button className="export-card" disabled={busy} onClick={() => download(true, false)}>
                <Files />
                <span>
                  <b>全部样本组.json</b>
                  <small>{ids.length} 组，按导入顺序输出 JSON 数组</small>
                </span>
                <ArrowRight />
              </button>
            )}
            <button className="export-card" disabled={busy} onClick={() => download(false, true)}>
              <History />
              <span>
                <b>拆合记录.json</b>
                <small>当前组的操作、冲突标签与人工确认</small>
              </span>
              <ArrowRight />
            </button>
            <p>仅导出已提交的拆合。勾选提及或填写名称后，请先提交再导出。</p>
          </div>
        </Dialog>
      )}
    </section>
  )
}
