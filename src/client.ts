import Engine from './worker?worker&inline'
import type { Action } from './rpc'
const worker = new Engine()
let serial = 0
const calls = new Map<
  number,
  { resolve: (value: any) => void; reject: (error: Error) => void; progress?: (n: number) => void }
>()
worker.onmessage = ({ data: { id, value, error, progress } }) => {
  const call = calls.get(id)
  if (!call) return
  if (progress !== undefined) {
    call.progress?.(progress)
    return
  }
  calls.delete(id)
  if (error) call.reject(Error(error))
  else call.resolve(value)
}
worker.onerror = () => {
  calls.forEach((c) => c.reject(Error('审校引擎未能启动，请检查浏览器的 Worker 设置')))
  calls.clear()
}
export function rpc<K extends keyof Action>(cmd: K, arg: Action[K][0], progress?: (n: number) => void) {
  return new Promise<Action[K][1]>((resolve, reject) => {
    const id = ++serial
    calls.set(id, { resolve, reject, progress })
    worker.postMessage({ cmd, arg, id })
  })
}
