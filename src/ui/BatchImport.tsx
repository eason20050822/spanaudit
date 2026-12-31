import { useState, useRef } from 'react'
import { ArrowLeftRight, Check, Files, FolderOpen } from 'lucide-react'
import type { ImportPlan } from '../core/batchImport'
import { readDrop, repeatedNames, selectedFolder, type DropSelection } from './drop'
import { Select } from './common'

type Props = {
  initial: File[][]
  busy: boolean
  back: () => void
  previous: string
  run: (plan: ImportPlan) => void
}
export function lanesFromDrop(drop: DropSelection) {
  const lanes = drop.folders ?? [drop.files]
  if (lanes.length > 3) throw Error('批审与双人裁决最多同时导入三个文件夹')
  return lanes
}
export function BatchImport({ initial, busy, back, previous, run }: Props) {
  const [lanes, setLanes] = useState(initial)
  const [error, setError] = useState('')
  const [scopes, setScopes] = useState(new Map<File[], string>())
  const namesInLanes = lanes.map(repeatedNames)
  const effective = lanes.map((list) =>
    scopes.get(list) ? list.filter((f) => f.name === scopes.get(list)) : list,
  )
  function narrow(files: File[], name: string) {
    const next = new Map(lanes.map((list) => [list, scopes.get(list) ?? '']))
    next.set(files, name)
    setScopes(next)
  }
  const [scanning, setScanning] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const active = useRef(0)
  const disabled = busy || scanning
  function pick(i: number, files: File[]) {
    if (!files.length) return
    setError('')
    setLanes((before) => before.map((list, j) => (j === i ? files : list)))
  }
  async function dropFiles(i: number, dt: DataTransfer) {
    if (disabled) return
    setScanning(true)
    try {
      const drop = await readDrop(dt)
      if (drop.folders && drop.folders.length > 1) {
        setLanes(lanesFromDrop(drop))
        setError('')
      } else pick(i, drop.files)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setScanning(false)
    }
  }
  const names =
    lanes.length === 1
      ? ['待修原图 G0']
      : lanes.length === 3
        ? ['原图 G0', '标注员 A', '标注员 B']
        : ['A · 参照图 G*', 'B · 待修原图 G0']
  return (
    <div className="batch-import">
      <input
        type="file"
        hidden
        multiple
        accept=".json,.jsonl,.zip"
        aria-label="选择批量文件"
        ref={file}
        onChange={(e) => {
          pick(active.current, [...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <input
        type="file"
        hidden
        multiple
        aria-label="选择批量目录"
        ref={(el) => {
          folder.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        onChange={(e) => {
          try {
            pick(active.current, selectedFolder([...(e.target.files ?? [])]))
          } catch (err) {
            setError((err as Error).message)
          }
          e.target.value = ''
        }}
      />
      <div className="g-row group-tabs">
        <button
          disabled={disabled}
          className={lanes.length === 1 ? 'on' : ''}
          onClick={() => setLanes([lanes.length === 3 ? lanes[0] : lanes.at(-1)!])}
        >
          单批审校
        </button>
        <button
          disabled={disabled}
          className={lanes.length === 2 ? 'on' : ''}
          onClick={() => setLanes(lanes.length === 2 ? lanes : [[], lanes[0]])}
        >
          双批对照
        </button>
        <button
          disabled={disabled}
          className={lanes.length === 3 ? 'on' : ''}
          onClick={() =>
            setLanes(
              lanes.length === 3
                ? lanes
                : lanes.length === 1 && lanes[0].length === 3
                  ? lanes[0].map((f) => [f])
                  : lanes.length === 2
                    ? [[], lanes[0], lanes[1]]
                    : [lanes[0], [], []],
            )
          }
        >
          双人裁决
        </button>
      </div>
      <p>
        {lanes.length === 3
          ? '按组 ID 匹配原图和两份独立修订。A、B 可放入 review.json、整批汇总 ZIP、图谱文件或文件夹。'
          : '每栏可放入多个 Group JSON、JSON 数组、JSONL 或文件夹。按组 ID 配对，文件名不参与匹配。'}
      </p>
      {effective.map((list, i) => (
        <section
          key={i}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void dropFiles(i, e.dataTransfer)
          }}
        >
          <div className="g-row">
            <h3>{names[i]}</h3>
            <span>{list.length ? list.length + ' 个文件' : '拖入此处'}</span>
          </div>
          {!!namesInLanes[i].length && (
            <Select
              className="directory-choice"
              aria-label={'按文件名筛选 ' + names[i]}
              value={scopes.get(lanes[i]) ?? ''}
              disabled={disabled}
              onChange={(e) => narrow(lanes[i], e.target.value)}
            >
              <option value="">全部文件（{lanes[i].length}）</option>
              {namesInLanes[i].map(([name, n]) => (
                <option key={name} value={name}>
                  只读 {name}（{n}）
                </option>
              ))}
            </Select>
          )}
          <p
            className="truncate"
            title={list
              .slice(0, 10)
              .map((f) => f.name)
              .join('、')}
          >
            {list.length
              ? list
                  .slice(0, 3)
                  .map((f) => f.name)
                  .join('、') + (list.length > 3 ? ' …' : '')
              : '尚未选择'}
          </p>
          <div className="g-row">
            <button
              disabled={disabled}
              className="btn"
              onClick={() => {
                active.current = i
                file.current?.click()
              }}
            >
              <Files size={15} />
              选择文件
            </button>
            <button
              disabled={disabled}
              className="btn"
              onClick={() => {
                active.current = i
                folder.current?.click()
              }}
            >
              <FolderOpen size={15} />
              选择文件夹
            </button>
          </div>
        </section>
      ))}
      {lanes.length >= 2 && (
        <button
          className="g-row accent"
          disabled={disabled}
          onClick={() => setLanes(lanes.length === 3 ? [lanes[0], lanes[2], lanes[1]] : [...lanes].reverse())}
        >
          <ArrowLeftRight size={14} />
          {lanes.length === 3 ? '交换 A / B' : '交换两批'}
        </button>
      )}
      {previous && <p className="warn">导入成功后将替换上次导入。请先导出需保留的审核记录。</p>}
      {error && <p role="alert">{error}</p>}
      {scanning && <p role="status">正在读取目录…</p>}
      <div className="dialog-actions">
        <button disabled={disabled} className="btn" onClick={back}>
          返回
        </button>
        <button
          disabled={disabled || effective.some((l) => !l.length)}
          className="btn primary"
          onClick={() => run({ lanes: effective })}
        >
          <Check size={15} />
          开始审校
        </button>
      </div>
    </div>
  )
}
