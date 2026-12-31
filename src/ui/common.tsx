import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  CircleCheck,
  Link2Off,
  MinusCircle,
  PlusCircle,
  Tags,
  X,
} from 'lucide-react'
import { type Entity, type Kind, titles } from '../core/types'

export const colors: Record<Kind, string> = {
  EXACT: '#52d6aa',
  BOUNDARY_SHIFT: '#f5b868',
  TYPE_MISMATCH: '#b59bff',
  LINK_ERROR: '#ff818d',
  FN_MISSED: '#70b7ff',
  FP_SPURIOUS: '#ef8acf',
}
const icons = {
  EXACT: CircleCheck,
  BOUNDARY_SHIFT: ArrowLeftRight,
  TYPE_MISMATCH: Tags,
  LINK_ERROR: Link2Off,
  FN_MISSED: MinusCircle,
  FP_SPURIOUS: PlusCircle,
}
const entityColors = new Map(
  Object.entries({
    地区: '#54deba',
    地质体: '#c0a0ff',
    工艺: '#6eb6ff',
    技术: '#fabe72',
    资源: '#f58fc5',
    设备: '#69d0ee',
    参数: '#c7da79',
    工程: '#a5a9ff',
    材料: '#f89280',
  }),
)
export function color(label: string) {
  if (entityColors.has(label)) return entityColors.get(label)!
  const list = [...entityColors.values()]
  return list[Array.from(label).reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 0) % list.length]
}
export const ink = (v: string) => ({ '--ink': v }) as CSSProperties
export function Tag({ kind, compact = false }: { kind: Kind; compact?: boolean }) {
  const Icon = icons[kind]
  return (
    <span className={'tag ' + (compact ? 'compact' : '')} style={ink(colors[kind])} title={kind}>
      {!compact && <Icon size={14} />}
      {titles[kind]}
    </span>
  )
}
export function Label({ label }: { label: string }) {
  return (
    <span className="entity-label" style={ink(color(label))}>
      <i />
      {label}
    </span>
  )
}
export function Select({
  children,
  className = '',
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={'select-wrap ' + className}>
      <select {...props}>{children}</select>
      <ChevronDown size={14} />
    </div>
  )
}
export function Dialog({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="dialog-content">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Tip({ entities, children }: { entities: Entity[]; children: ReactNode }) {
  const [pos, set] = useState<{ left: number; top: number; above: boolean }>()
  function show(el: HTMLElement) {
    const rect = el.getBoundingClientRect()
    const above = rect.top > 68 * entities.length + 20
    set({
      left: Math.min(innerWidth - 154, Math.max(154, rect.left + rect.width / 2)),
      top: above ? rect.top - 8 : rect.bottom + 8,
      above,
    })
  }
  return (
    <span
      className="tip-anchor"
      tabIndex={0}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => set(undefined)}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={() => set(undefined)}
      onClick={(e) => show(e.currentTarget)}
    >
      {children}
      {pos && (
        <span
          role="tooltip"
          className="tip"
          style={{
            top: pos.top,
            left: pos.left,
            transform: pos.above ? 'translate(-50%,-100%)' : 'translateX(-50%)',
          }}
        >
          {entities.map((s, i) => (
            <span className="tip-item" key={i}>
              <span>
                <b style={{ color: color(s.label) }}>{s.label}</b>　{s.kb_name || s.mention}
              </span>
              <span className="mono">
                {s.kb_id || '无 ID'} · [{s.start}, {s.end}) ·{' '}
                {s.confidence != null ? Math.round(s.confidence * 100) + '%' : '无置信度'}
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
export function Logo() {
  return (
    <div className="brand flex items-center gap-2.5">
      <svg width="31" height="32" viewBox="0 0 34 34" fill="none" aria-hidden="true">
        <path
          d="M11 3.5H7A3.5 3.5 0 0 0 3.5 7v5m19.5-8.5h4A3.5 3.5 0 0 1 30.5 7v5m0 10v5a3.5 3.5 0 0 1-3.5 3.5h-4m-12 0H7A3.5 3.5 0 0 1 3.5 27v-5"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M10 11h14l-2 3H10a1.5 1.5 0 0 1 0-3ZM24 20H10l2 3h12a1.5 1.5 0 0 0 0-3ZM11 15.5h12l-2 3H9z"
          fill="currentColor"
        />
      </svg>
      <span>SpanAudit</span>
    </div>
  )
}
