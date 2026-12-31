import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { localDefaults } from './ui/DiagnosisDialog'
import { GroupWorkspace } from './ui/GroupWorkspace'
import {
  Layers,
  ChartColumn,
  Download,
  ScanSearch,
  Keyboard,
  PanelsTopLeft,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { defaults, idle } from './core/audit'
import { AuditDialog } from './ui/Audit'
import { rpc } from './client'
import { readDrop, type DropSelection } from './ui/drop'
import { initialFilter, type Filter, type Decision, type Review, type Pair, type Version } from './core/types'
import type { Info, View } from './rpc'
import { resolve } from './core/resolve'
import { Logo } from './ui/common'
import { ImportDialog, ExportDialog, Help } from './ui/Dialogs'
import { Metrics } from './ui/Metrics'
import { Queue } from './ui/Queue'
import { Studio } from './ui/Studio'
import './style.css'

type Modal = 'diagnosis' | 'ai' | 'import' | 'export' | 'help' | ''
function App() {
  const [config, setConfig] = useState(defaults)
  const [local, setLocal] = useState(localDefaults)
  const [progress, setProgress] = useState(idle)
  const [info, setInfo] = useState<Info>()
  const [view, setView] = useState<View>()
  const [filter, setFilter] = useState<Filter>(initialFilter)
  const [modal, setModal] = useState<Modal>('')
  const [drawer, setDrawer] = useState(false)
  const [drop, setDrop] = useState<DropSelection>()
  const [drag, setDrag] = useState(false)
  const [metrics, setMetrics] = useState(location.hash === '#/metrics')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const latest = useRef<View | undefined>(undefined)
  const filterRef = useRef(initialFilter)
  const serial = useRef(Promise.resolve())
  const saveNo = useRef(0)
  const drafts = useRef(new Map<string, string>())
  function enqueue(task: () => Promise<void>) {
    serial.current = serial.current.then(task).catch((e) => setError(e.message))
  }
  useEffect(() => {
    if (!progress.running) return
    let alive = true,
      waiting = false,
      count = progress.completed
    const timer = window.setInterval(async () => {
      if (waiting) return
      waiting = true
      try {
        const result = await rpc('auditStatus', undefined)
        if (!alive) return
        setProgress(result)
        if (!result.running || result.completed !== count) {
          count = result.completed
          enqueue(() => show({ pin: editing ? latest.current?.current?.row.id : undefined }))
        }
      } catch (e) {
        setError((e as Error).message)
        setProgress(idle)
      } finally {
        waiting = false
      }
    }, 350)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [progress.running, editing])
  async function stop() {
    setProgress(await rpc('cancelAudit', undefined))
    enqueue(() => show({}))
  }
  function close() {
    setModal('')
    setDrop(undefined)
    setDrawer(false)
  }
  function review() {
    location.hash = '/review'
    setMetrics(false)
  }
  async function show(
    args: { index?: number; id?: string; step?: number; pin?: string },
    f = filterRef.current,
  ) {
    const result = await rpc('query', { filter: f, ...args })
    const pending = drafts.current.get(result.current?.row.id ?? '')
    if (pending !== undefined) result.review = { ...result.review, note: pending }
    latest.current = result
    setView(result)
    setNote(result.review.note)
  }
  function finish(i: Info, keep = false) {
    setEditing(false)
    setLocal(localDefaults)
    setProgress(idle)
    close()
    if (!keep) review()
    const at = keep ? latest.current?.current?.row.id : i.position
    filterRef.current = initialFilter
    enqueue(async () => {
      await show({ id: at }, initialFilter)
      setFilter(initialFilter)
      setInfo(i)
    })
  }
  useEffect(() => {
    rpc('boot', undefined)
      .then((i) => finish(i, true))
      .catch((e) => setError(e.message))
    const onHash = () => {
      setMetrics(location.hash === '#/metrics')
      close()
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  function change(next: Filter) {
    if (metrics) {
      review()
      if (window.innerWidth <= 800) setDrawer(true)
    }
    setFilter(next)
    filterRef.current = next
    enqueue(() => show({ index: 0 }, next))
  }
  function swap(pair: Pair) {
    enqueue(async () => {
      const i = await rpc('pair', pair)
      finish(i, true)
    })
  }
  function go(step: number) {
    enqueue(() => show({ step }))
  }
  // Show pending work at the time of the keystroke, including writes still waiting
  // behind a refresh. A completed older transaction cannot mark a newer draft saved.
  function enqueueWrite(task: () => Promise<void>) {
    const n = ++saveNo.current
    setSaving(true)
    enqueue(async () => {
      try {
        await task()
      } finally {
        if (saveNo.current === n) setSaving(false)
      }
    })
  }
  async function persist(id: string, r: Review) {
    const ok = await rpc('save', { id, review: r })
    if (!ok) setView((v) => v && { ...v, persistent: false })
  }
  function toggleEdit() {
    if (!latest.current?.current) return
    if (editing) enqueue(() => show({}))
    setEditing(!editing)
  }
  function saveGold(version?: Version) {
    const id = latest.current?.current?.row.id
    enqueueWrite(async () => {
      const v = latest.current
      if (!v || !id || id !== v.current?.row.id) return
      await persist(id, resolve(v.review, version))
      await show({ id, pin: id })
    })
  }
  function decide(decision: Decision) {
    enqueueWrite(async () => {
      const v = latest.current
      if (!v?.current || (decision === 'B' && info?.names.length === 1)) return
      if ((editing || v.review.resolved) && (decision === 'A' || decision === 'B')) return
      await persist(v.current.row.id, {
        ...v.review,
        decision: !decision && v.review.resolved ? 'R' : decision,
      })
      await show({ index: v.index })
    })
  }
  function edit(text: string) {
    const v = latest.current
    if (!v?.current) return
    const id = v.current.row.id
    setNote(text)
    drafts.current.set(id, text)
    enqueueWrite(async () => {
      // Merge with the committed decision, even if a keystroke arrived during its IDB write.
      const current = latest.current
      if (current?.current?.row.id !== id) return
      const r = { ...current.review, note: text }
      const next = {
        ...current,
        review: r,
        list: current.list.map((s) => (s.id === id ? { ...s, note: !!text } : s)),
      }
      latest.current = next
      setView(next)
      await persist(id, r)
      if (drafts.current.get(id) === text) drafts.current.delete(id)
    })
  }
  // Keep shortcuts in sync with the visible sample before Chromium paints the first frame.
  useLayoutEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (
          editing &&
          !modal &&
          !drawer &&
          !metrics &&
          !(e.target as Element)?.closest?.('input,select,textarea')
        )
          toggleEdit()
        setDrawer(false)
        setDrag(false)
        return
      }
      if (
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        modal ||
        drawer ||
        info?.groups ||
        !view ||
        (e.target as Element)?.closest?.('input:not([type=checkbox]),select,textarea,[contenteditable]')
      )
        return
      const k = e.key.toLowerCase()
      if (k === '?') {
        setModal('help')
        return
      }
      if (metrics || !['j', 'k', 'a', 'b', 'x', 'n', 'e'].includes(k)) return
      e.preventDefault()
      if (k === 'e') {
        if (!e.repeat) toggleEdit()
        return
      }
      if (k === 'n') {
        noteRef.current?.focus()
        return
      }
      if (k === 'j' || k === 'k') go(k === 'j' ? 1 : -1)
      else if (!e.repeat) decide(k.toUpperCase() as Decision)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  if (!info || !view)
    return (
      <div className="no-match">
        <Logo />
        {error || '正在打开本地数据…'}
      </div>
    )
  function startImport() {
    close()
    setModal('import')
  }
  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        if (!modal && e.dataTransfer.types.includes('Files')) setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        if (!modal) {
          void readDrop(e.dataTransfer)
            .then((selection) => {
              startImport()
              setDrop(selection)
            })
            .catch((e) => setError(e.message))
        }
      }}
    >
      <header className="topbar">
        <Logo />
        <nav>
          <a className={metrics ? '' : 'active'} href="#/review">
            <PanelsTopLeft />
            审校台
          </a>
          <a className={metrics ? 'active' : ''} href="#/metrics">
            <ChartColumn />
            评测看板
          </a>
        </nav>
        <div className="top-actions ml-auto flex items-center">
          {info.demo && (
            <button
              className="btn demo-mode"
              onClick={() => enqueue(async () => finish(await rpc('switch', info.groups ? 'demo' : 'group')))}
            >
              <Layers size={16} />
              {info.groups ? '单文档示例' : '多文档示例'}
            </button>
          )}
          <span
            className="privacy"
            title={
              (info.groups ? local.enabled : config.enabled)
                ? '模型请求仅在手动预审时发送'
                : 'AI 关闭，数据仅在当前浏览器内处理'
            }
          >
            <ShieldCheck size={16} />
            {(info.groups ? local.enabled : config.enabled) ? 'AI 已启用' : '本地运行'}
          </span>
          {info.groups && (
            <button
              className={'btn audit-open ' + (local.enabled ? 'lit' : '')}
              aria-label="本机冲突诊断"
              title="本机冲突诊断"
              onClick={() => setModal('diagnosis')}
            >
              <ScanSearch size={16} />
              <span>冲突诊断</span>
            </button>
          )}
          {!info.groups && (
            <>
              <button
                className={'btn audit-open ' + (progress.running || config.enabled ? 'lit' : '')}
                aria-label="AI 预审"
                title={progress.message || 'AI 预审设置'}
                onClick={() => setModal('ai')}
              >
                <ScanSearch size={16} />
                <span>
                  {progress.running
                    ? progress.completed + progress.failed + ' / ' + progress.total
                    : 'AI 预审'}
                </span>
              </button>
              <button
                className="icon help"
                title="键盘快捷键 (?)"
                aria-label="键盘快捷键"
                onClick={() => setModal('help')}
              >
                <Keyboard size={20} />
              </button>
            </>
          )}
          <button className="btn" aria-label="导入数据" onClick={startImport}>
            <Upload size={16} />
            <span>导入数据</span>
          </button>
          <button className="btn primary" aria-label="导出" onClick={() => setModal('export')}>
            <Download size={16} />
            <span>导出</span>
          </button>
        </div>
      </header>
      {info.groups ? (
        <GroupWorkspace
          key={info.project}
          info={info}
          metrics={metrics}
          review={review}
          exportOpen={modal === 'export'}
          diagnosisOpen={modal === 'diagnosis'}
          local={local}
          setLocal={setLocal}
          close={close}
          modal={!!modal}
        />
      ) : metrics ? (
        <Metrics info={info} change={change} />
      ) : (
        <div className="workspace">
          <Queue
            info={info}
            view={view}
            filter={filter}
            change={change}
            go={(index) => enqueue(() => show({ index }))}
            close={() => setDrawer(false)}
            open={drawer}
            load={startImport}
          />
          <Studio
            info={info}
            view={view}
            go={go}
            decide={decide}
            editing={editing}
            toggleEdit={toggleEdit}
            saveGold={saveGold}
            jump={(id) => {
              setFilter(initialFilter)
              filterRef.current = initialFilter
              enqueue(() => show({ id }, initialFilter))
            }}
            swap={swap}
            noteRef={noteRef}
            note={note}
            edit={edit}
            showList={() => setDrawer(true)}
            reset={() => change(initialFilter)}
            saving={saving}
          />
        </div>
      )}
      {drag && (
        <div className="drag">
          <Upload />
          松开以导入数据
        </div>
      )}
      {modal === 'import' && <ImportDialog info={info} finish={finish} close={close} drop={drop} />}
      {!info.groups && modal === 'export' && <ExportDialog close={close} info={info} />}
      {modal === 'ai' && (
        <AuditDialog
          config={config}
          update={setConfig}
          close={close}
          progress={progress}
          size={view.size}
          canSort={!!view.riskCount}
          sort={() => {
            close()
            change({ ...filter, byRisk: true })
          }}
          start={async () => {
            await serial.current
            const status = await rpc('audit', { config, filter: filterRef.current })
            setProgress(status)
            if (!status.running) enqueue(() => show({}))
          }}
          stop={() => void stop()}
        />
      )}
      {modal === 'help' && <Help close={close} />}
      {error && (
        <button role="alert" className="error-banner" onClick={() => setError('')}>
          {error}　×
        </button>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
