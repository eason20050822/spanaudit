import { useEffect, useRef, useState } from 'react'
import { rpc } from '../client'
import type { Action, Info } from '../rpc'
import { nextVisible, visibleRows, type BatchSnapshot, type MarkPatch, type QueueFilter } from '../core/batch'
import type { Command } from '../core/groupEdit'
import type { Inspect } from './GroupWorkspace'

export function useGroupQueue(
  info: Info,
  onVisit: (view: Action['group'][1], command?: Command, target?: Inspect) => void,
) {
  const initial = info.batch!
  const ref = useRef(initial)
  const [snapshot, setSnapshot] = useState(initial)
  const [data, setData] = useState<Action['group'][1]>()
  const [persistent, setPersistent] = useState(info.persistent)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(0)
  // Commands run in Worker order. Advance from the requested row even when the last
  // navigation is still in flight, and never display a response for a superseded row.
  const current = useRef('')
  const serial = useRef(0)
  const { project } = info
  const shown = (value = ref.current) => visibleRows(value.rows, value.filter)
  const visible = shown(snapshot)
  function store(next: BatchSnapshot) {
    ref.current = next
    setSnapshot(next)
  }
  function replace(next: BatchSnapshot) {
    const after = shown(next),
      nextId = nextVisible(shown(), after, current.current)
    store(next)
    if (nextId && nextId !== current.current) void load(nextId)
  }
  function filter(value: QueueFilter) {
    const next = { ...ref.current, filter: value }
    void rpc('batchChange', { project, action: { filter: value } })
      .then((result) => setPersistent(result.persistent))
      .catch((e) => setError(e.message))
    replace(next)
  }
  function step(delta: number) {
    const choices = shown()
    const index = choices.findIndex((r) => r.id === current.current)
    const target = choices[index + delta]
    if (target) void load(target.id)
  }
  async function load(id: string, command?: Command, target?: Inspect) {
    if (!id) return
    const token = ++serial.current
    current.current = id
    setPending((n) => n + 1)
    setError('')
    try {
      const res = await rpc('group', { id, project, command })
      if (command) {
        const old = ref.current
        replace({ ...old, rows: old.rows.map((r) => (r.id === id ? res.row : r)) })
      }
      if (token !== serial.current) return
      setData(res)
      setPersistent(res.persistent)
      onVisit(res, command, target)
    } catch (e) {
      setError((e as Error).message)
      if (token === serial.current) current.current = data?.current.id ?? ''
    } finally {
      setPending((n) => n - 1)
    }
  }
  async function change(ids: string[], patch: MarkPatch) {
    if (!ids.length) return
    setError('')
    setPending((n) => n + 1)
    try {
      const res = await rpc('batchChange', { project, action: { ids, patch } })
      setPersistent(res.persistent)
      replace({ ...res.snapshot, filter: ref.current.filter })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending((n) => n - 1)
    }
  }
  function markActive(patch: MarkPatch) {
    const requested = current.current
    if (requested && shown().some((r) => r.id === requested)) void change([requested], patch)
  }
  function locate(id: string, t: Inspect) {
    if (!shown().some((r) => r.id === id)) {
      const value = { ...ref.current.filter, tab: 'all' as const, query: '' }
      store({ ...ref.current, filter: value })
      void rpc('batchChange', { project, action: { filter: value } }).catch((e) => setError(e.message))
    }
    void load(id, undefined, t)
  }
  useEffect(() => {
    const list = shown()
    void load(list.find((r) => r.id === info.position)?.id ?? list[0]?.id ?? initial.rows[0].id)
  }, [])
  return {
    snapshot,
    visible,
    filter,
    load,
    change,
    markActive,
    step,
    replay: (command: 'undo' | 'redo') => {
      if (current.current) void load(current.current, command)
    },
    locate,
    error,
    setError,
    data,
    persistent,
    busy: pending > 0,
  }
}
