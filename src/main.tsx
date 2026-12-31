import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChartColumn, Download, Keyboard, PanelsTopLeft, ShieldCheck, Upload } from 'lucide-react'
import { rpc } from './client'
import { initialFilter, type Filter, type Decision, type Review, type Pair } from './core/types'
import type { Info, View } from './rpc'
import { Logo } from './ui/common'
import { ImportDialog, ExportDialog, Help } from './ui/Dialogs'
import { Metrics } from './ui/Metrics'
import { Queue } from './ui/Queue'
import { Studio } from './ui/Studio'
import './style.css'

type Modal = 'import' | 'export' | 'help' | ''
function App() {
  const [info, setInfo] = useState<Info>()
  const [view, setView] = useState<View>()
  const [filter, setFilter] = useState<Filter>(initialFilter)
  const [modal, setModal] = useState<Modal>('')
  const [drawer, setDrawer] = useState(false)
  const [drop, setDrop] = useState<File[]>()
  const [drag, setDrag] = useState(false)
  const [metrics, setMetrics] = useState(location.hash === '#/metrics')
  const [error, setError] = useState('')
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
  function close() {
    setModal('')
    setDrop(undefined)
    setDrawer(false)
  }
  function review() {
    location.hash = '/review'
    setMetrics(false)
  }
  async function show(args: { index?: number; id?: string; step?: number }, f = filterRef.current) {
    const result = await rpc('query', { filter: f, ...args })
    const pending = drafts.current.get(result.current?.row.id ?? '')
    if (pending !== undefined) result.review = { ...result.review, note: pending }
    latest.current = result
    setView(result)
    setNote(result.review.note)
  }
  function finish(i: Info, keep = false) {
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
  function persist(id: string, r: Review) {
    const n = ++saveNo.current
    setSaving(true)
    return rpc('save', { id, review: r })
      .then((ok) => {
        if (!ok) setView((v) => v && { ...v, persistent: false })
      })
      .finally(() => {
        if (saveNo.current === n) setSaving(false)
      })
  }
  function decide(decision: Decision) {
    enqueue(async () => {
      const v = latest.current
      if (!v?.current || (decision === 'B' && info?.names.length === 1)) return
      await persist(v.current.row.id, { decision, note: v.review.note })
      await show({ index: v.index })
    })
  }
  function edit(text: string) {
    const v = latest.current
    if (!v?.current) return
    const id = v.current.row.id
    setNote(text)
    drafts.current.set(id, text)
    enqueue(async () => {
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
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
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
        !view ||
        (e.target as Element)?.closest?.('input:not([type=checkbox]),select,textarea,[contenteditable]')
      )
        return
      const k = e.key.toLowerCase()
      if (k === '?') {
        setModal('help')
        return
      }
      if (metrics || !['j', 'k', 'a', 'b', 'x', 'n'].includes(k)) return
      e.preventDefault()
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
          startImport()
          setDrop([...e.dataTransfer.files])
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
          <span className="privacy" title="文件仅在当前浏览器内处理，数据不会上传">
            <ShieldCheck size={16} />
            本地运行
          </span>
          <button
            className="icon help"
            title="键盘快捷键 (?)"
            aria-label="键盘快捷键"
            onClick={() => setModal('help')}
          >
            <Keyboard size={20} />
          </button>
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
      {metrics ? (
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
      {modal === 'export' && <ExportDialog close={close} info={info} />}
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
