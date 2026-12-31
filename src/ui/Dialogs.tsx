import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Network,
  Braces,
  Check,
  Database,
  FileText,
  FolderOpen,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { BatchImport, lanesFromDrop } from './BatchImport'
import { readDrop, type DropSelection } from './drop'
import type { Info, Source } from '../rpc'
import { rpc } from '../client'
import type { Key, Preview } from '../core/import'
import { Dialog, Select } from './common'
import { presets, template, type Preset } from '../core/presets'
type Close = () => void
const fields: [Key, string][] = [
  ['id', '样本 ID'],
  ['text', '原文'],
  ['gold', '左侧 gold'],
  ['pred', '右侧 pred'],
  ['entities', '实体数组'],
  ['relations', '关系数组'],
  ['start', '起点'],
  ['end', '终点'],
  ['mention', '实体提及'],
  ['label', '实体类型'],
  ['kb_id', '消歧 ID'],
  ['kb_name', '标准名称'],
  ['confidence', '置信度'],
]
export function ImportDialog({
  info,
  finish,
  close,
  drop,
}: {
  info: Info
  finish: (v: Info) => void
  close: Close
  drop?: DropSelection
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [batch, setBatch] = useState<File[][]>()
  const [files, setFiles] = useState<File[]>([])
  const [items, setItems] = useState<Preview[]>([])
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const item = items[active]
  async function work(fn: () => Promise<void>) {
    setError('')
    setBusy(true)
    setProgress(0)
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  function receive(drop: DropSelection) {
    if (drop.folders || drop.files.length > 2 || drop.files.some((f) => /\.zip$/i.test(f.name))) {
      try {
        setBatch(lanesFromDrop(drop))
        setItems([])
        setError('')
      } catch (e) {
        setError((e as Error).message)
      }
    } else peek(drop.files)
  }
  function peek(pick: File[]) {
    if (!pick.length || busy) return
    void work(async () => {
      if (pick.length > 2 || pick.some((f) => /\.zip$/i.test(f.name))) {
        setBatch([pick])
        setItems([])
        return
      }
      const previews = await rpc('peek', pick)
      const reverse =
        previews.length === 2 &&
        previews.every((p) => p.map.preset === 'group') &&
        previews[0].keys.includes('graph') &&
        previews[1].keys.includes('proposed_reference')
      setFiles(reverse ? [...pick].reverse() : pick)
      setItems(reverse ? [...previews].reverse() : previews)
      setActive(0)
    })
  }
  useEffect(() => {
    if (drop) receive(drop)
  }, [drop])
  function update(k: Key | 'utf16', v: string | boolean) {
    setItems(items.map((it, i) => (i === active ? { ...it, map: { ...it.map, [k]: v } } : it)))
  }
  function load(source: Source) {
    void work(async () => finish(await rpc('switch', source)))
  }
  return (
    <Dialog
      title="导入数据"
      wide={!!item}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <div
        className="dialog-body"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.stopPropagation()
          e.preventDefault()
          if (!busy)
            void readDrop(e.dataTransfer)
              .then(receive)
              .catch((e) => setError(e.message))
        }}
      >
        {batch ? (
          <BatchImport
            key={JSON.stringify(batch.map((l) => l.map((f) => [f.name, f.size])))}
            initial={batch}
            busy={busy}
            previous={info.previous}
            back={() => {
              setBatch(undefined)
              setError('')
            }}
            run={(plan) => void work(async () => finish(await rpc('batchOpen', plan, setProgress)))}
          />
        ) : (
          <>
            <input
              hidden
              type="file"
              ref={ref}
              accept=".json,.jsonl,.csv,.zip"
              multiple
              onChange={(e) => {
                peek([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            {!item ? (
              <>
                <button className="drop-zone" disabled={busy} onClick={() => ref.current?.click()}>
                  <Upload size={26} />
                  <b>拖入文件或点击选择</b>
                  <span>JSONL、JSON、CSV　·　UTF-8</span>
                </button>
                <p>
                  单文档支持实体与关系标注。多文档 Group JSON
                  保留原文、实体簇和证据。批量入口可导入原图与两份盲审结果。
                </p>
                <button
                  className="btn batch-open"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setBatch([[]])
                  }}
                >
                  <FolderOpen size={16} />
                  批量文件与文件夹
                </button>
                <div className="local-hint">
                  <ShieldCheck size={16} />
                  在浏览器内导入和保存，AI 预审需单独启用
                </div>
                <button disabled={busy} className="group-entry" onClick={() => load('group')}>
                  <Network size={17} /> 多文档同名混淆演示（3 篇短文）
                  <ArrowRight size={16} />
                </button>
                <button disabled={busy} className="batch-entry" onClick={() => load('batch')}>
                  <Database size={17} />
                  批量演练 · 60 组<ArrowRight size={16} />
                </button>
                <button disabled={busy} className="dual-entry" onClick={() => load('dual')}>
                  <Network size={17} /> 双人裁决演示 · 6 组<ArrowRight size={16} />
                </button>
                <button disabled={busy} className="project-link" onClick={() => load('demo')}>
                  <Database size={17} />
                  专利与石油地质 · 示例 40 条 <ArrowRight size={16} />
                </button>
                {info.previous && (
                  <button disabled={busy} className="project-link" onClick={() => load('file')}>
                    <FolderOpen size={17} />
                    <span className="truncate">{info.previous}</span>
                    <ArrowRight size={16} />
                  </button>
                )}
              </>
            ) : (
              <>
                {files.length === 2 && items.every((p) => p.map.preset === 'group') && (
                  <button
                    className="btn"
                    onClick={() => {
                      setBatch([files])
                      setItems([])
                      setError('')
                    }}
                  >
                    按同一批导入两个文件
                  </button>
                )}
                <div className="files flex gap-2">
                  {items.map((p, i) => (
                    <button
                      key={i}
                      className={'btn truncate ' + (i === active ? 'lit' : '')}
                      onClick={() => setActive(i)}
                    >
                      {i ? 'B' : 'A'}　{p.name}
                    </button>
                  ))}
                </div>
                <div className="preset-block">
                  <span>导入预设</span>
                  <Select
                    aria-label="导入预设"
                    value={item.map.preset}
                    onChange={(e) => {
                      const map = template(e.target.value as Preset, item.base, item.keys)
                      setItems(items.map((it, i) => (i === active ? { ...it, map } : it)))
                    }}
                  >
                    {Object.entries(presets)
                      .filter(([k]) => k !== 'zeshel' || item.map.preset === 'zeshel')
                      .map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                  </Select>
                  <span className="preset-note">
                    {item.map.preset === 'group'
                      ? '按样本组审校，保留原图结构'
                      : item.map.preset === 'zeshel'
                        ? item.map.pred
                          ? '使用显式预测'
                          : '按检索排名取 Top-1'
                        : item.keys.includes('documents')
                          ? '按文档拆分，保留证据'
                          : '自动匹配，可手动调整'}
                  </span>
                </div>
                <div className="mapping grid gap-5">
                  {item.map.preset === 'group' ? (
                    <section className="group-import">
                      <h3>多文档图谱</h3>
                      <p>
                        {item.keys.includes('proposed_reference')
                          ? 'proposed_reference · 实体、提及与关系'
                          : 'graph + evidence · 节点、三元组与证据'}
                      </p>
                      <p>
                        按 group_id / sample_id 配对。用文档 ID 和码点偏移对齐提及，提及 ID 用于补充匹配。
                      </p>
                      {items.length === 2 ? (
                        <>
                          <p>A 为参照图，B 为待修图。导出沿用 B 的结构。</p>
                          <button
                            className="btn"
                            disabled={busy}
                            onClick={() => {
                              setFiles([...files].reverse())
                              setItems([...items].reverse())
                              setActive(1 - active)
                            }}
                          >
                            交换 A / B
                          </button>
                        </>
                      ) : (
                        <p>单图可直接拆合。需计算聚类指标时，请同时选中两份文件。</p>
                      )}
                    </section>
                  ) : (
                    <div>
                      <h3>字段映射</h3>
                      <div className="grid grid-cols-2 gap-2">
                        {fields.map(([k, name], i) => (
                          <label key={k}>
                            {item.map.preset === 'zeshel'
                              ? k === 'entities'
                                ? '候选数组'
                                : k === 'gold'
                                  ? '标准实体 ID'
                                  : k === 'pred'
                                    ? '预测 ID（可选）'
                                    : name
                              : name}
                            <input
                              list={i < 4 ? 'keys' : 'fields'}
                              value={item.map[k]}
                              placeholder={k}
                              onChange={(e) => update(k, e.target.value)}
                            />
                          </label>
                        ))}
                      </div>
                      <datalist id="keys">
                        {item.keys.map((k) => (
                          <option key={k} value={k} />
                        ))}
                      </datalist>
                      <datalist id="fields">
                        {item.fields.map((k) => (
                          <option key={k} value={k} />
                        ))}
                      </datalist>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={item.map.utf16}
                          onChange={(e) => update('utf16', e.target.checked)}
                        />
                        偏移使用 UTF-16 单元
                      </label>
                    </div>
                  )}
                  <div className="preview">
                    <h3>首条记录</h3>
                    <pre>{item.example}</pre>
                    {item.map.preset !== 'group' && (
                      <p>
                        支持点号路径。偏移默认为 Unicode 码点，起点从 0 开始，终点不包含在内。
                        {files.length === 2
                          ? '每份文件取一个版本。若同时映射 gold、pred，优先取 gold。'
                          : 'gold / pred 可直接映射到实体数组或标注对象。'}
                      </p>
                    )}
                  </div>
                </div>
                {info.previous && (
                  <p className="warn">新导入将替换上次导入的数据与审核记录。请先导出需保留的内容。</p>
                )}
                <div className="dialog-actions">
                  <button className="btn" disabled={busy} onClick={() => ref.current?.click()}>
                    重新选择
                  </button>
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      void work(async () =>
                        finish(await rpc('open', { files, maps: items.map((p) => p.map) }, setProgress)),
                      )
                    }
                  >
                    <Check size={16} />
                    开始审校
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {busy && (
          <p role="status">{progress === 100 ? '正在对齐与保存…' : '正在读取文件… ' + progress + '%'}</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
export function ExportDialog({ close, info }: { close: Close; info: Info }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function download(fmt: 'md' | 'jsonl') {
    setBusy(true)
    try {
      const blob = await rpc('export', fmt)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = fmt === 'md' ? '实体标注审核意见汇总.md' : '清洗后数据集.jsonl'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
      close()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title="导出结果" onClose={close}>
      <div className="dialog-body">
        <div className="muted">当前版本组合 · 全部 {info.count} 条，忽略界面筛选</div>
        <button className="export-card" disabled={busy} onClick={() => download('md')}>
          <FileText />
          <span>
            <b>实体标注审核意见汇总.md</b>
            <small>指标、差异分布与分组审核意见</small>
          </span>
          <ArrowRight size={17} />
        </button>
        <button className="export-card" disabled={busy} onClick={() => download('jsonl')}>
          <Braces />
          <span>
            <b>清洗后数据集.jsonl</b>
            <small>优先保留 Resolved Gold，再按采纳决策清洗</small>
          </span>
          <ArrowRight size={17} />
        </button>
        <p>精修版优先。其余未审和存疑默认保留 A，若 A 无记录则保留 B。采纳缺失的一侧会保留原文并清空标注。</p>
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
export function Help({ close }: { close: Close }) {
  return (
    <Dialog title="键盘快捷键" onClose={close}>
      <div className="dialog-body shortcuts">
        {Object.entries({
          J: '下一条',
          K: '上一条',
          A: '采纳左侧 / 确认通过',
          B: '采纳右侧',
          X: '标为存疑',
          E: '打开 / 关闭实体编辑器',
          N: '编辑审核意见',
          Esc: '结束编辑或关闭弹窗',
          '?': '快捷键帮助',
        }).map(([k, v]) => (
          <div key={k}>
            <span>{v}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
        <p>意见自动保存。开启「未审」后，决策完成会切换到下一条待审样本。</p>
      </div>
    </Dialog>
  )
}
