import clsx from 'clsx'
import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'

export function Card({ children, className, title, subtitle, action, padded = true }: {
  children: ReactNode; className?: string; title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; padded?: boolean
}) {
  return (
    <section className={clsx('rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] fade-up', className)}>
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 pt-4 sm:flex-nowrap sm:px-5">
          <div className="min-w-0">
            {title && <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-[13px] text-zinc-500">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={clsx(padded && 'p-4 sm:p-5', padded && (title || action) && 'pt-3 sm:pt-3')}>{children}</div>
    </section>
  )
}

type Tone = 'zinc' | 'green' | 'red' | 'amber' | 'violet' | 'blue'
const tones: Record<Tone, string> = {
  zinc: 'bg-zinc-100 text-zinc-700 ring-zinc-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200',
}
export function Badge({ children, tone = 'zinc', className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap', tones[tone], className)}>
      {children}
    </span>
  )
}

export function Stat({ label, value, hint, icon }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-500">{icon}{label}</div>
      <div className="mt-1 truncate text-xl font-semibold tracking-tight tabular">{value}</div>
      {hint && <div className="mt-0.5 truncate text-[12px] text-zinc-500">{hint}</div>}
    </div>
  )
}

export function Segmented<T extends string | number>({ options, value, onChange, size = 'md' }: {
  options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md'
}) {
  return (
    <div className="inline-flex rounded-xl bg-zinc-100 p-1 ring-1 ring-inset ring-zinc-200/70">
      {options.map(o => (
        <button key={String(o.value)} type="button" onClick={() => onChange(o.value)}
          className={clsx('whitespace-nowrap rounded-lg font-medium transition-all max-lg:min-h-10 max-lg:min-w-10', size === 'sm' ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-[13px]',
            o.value === value ? 'bg-white text-zinc-900 shadow-sm ring-1 ring-zinc-200' : 'text-zinc-500 hover:text-zinc-800')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Ring({ value, size = 64, stroke = 7, color = '#7c3aed', label }: {
  value: number; size?: number; stroke?: number; color?: string; label?: ReactNode
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(1, value))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#f4f4f5" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v)} style={{ transition: 'stroke-dashoffset .6s ease' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-[13px] font-semibold tabular">{label ?? `${Math.round(v * 100)}%`}</div>
    </div>
  )
}

export function Button({ children, onClick, variant = 'primary', disabled, loading, className, type = 'button', title }: {
  children: ReactNode; onClick?: () => void; variant?: 'primary' | 'secondary' | 'ghost'; disabled?: boolean; loading?: boolean
  className?: string; type?: 'button' | 'submit'; title?: string
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || loading} title={title}
      className={clsx('inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-medium transition-colors max-lg:min-h-11 disabled:opacity-50 disabled:cursor-not-allowed',
        variant === 'primary' && 'bg-zinc-900 text-white hover:bg-zinc-800',
        variant === 'secondary' && 'bg-white text-zinc-800 ring-1 ring-inset ring-zinc-200 hover:bg-zinc-50',
        variant === 'ghost' && 'text-zinc-600 hover:bg-zinc-100', className)}>
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean
}) {
  return (
    <label className={clsx('flex items-start justify-between gap-3', disabled && 'opacity-50')}>
      <span>
        <span className="block text-[13px] font-medium">{label}</span>
        {hint && <span className="block text-[12px] text-zinc-500">{hint}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={clsx('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-emerald-500' : 'bg-zinc-300')}>
        <span className={clsx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </label>
  )
}

export function Slider({ label, value, min, max, step = 1, onChange, format, hint }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void
  format?: (v: number) => string; hint?: string
}) {
  return (
    <div>
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium">{label}</span>
        <span className="tabular text-zinc-600">{format ? format(value) : value}</span>
      </div>
      <input type="range" className="mt-1.5 w-full" min={min} max={max} step={step} value={value}
        onChange={e => onChange(Number(e.target.value))} />
      {hint && <p className="text-[12px] text-zinc-500">{hint}</p>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-zinc-500">
      <Loader2 className="size-6 animate-spin" />
      {label && <p className="text-[13px]">{label}</p>}
    </div>
  )
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-[13px] text-rose-800">
      <p className="font-medium">Something went wrong</p>
      <p className="mt-1">{message}</p>
      {onRetry && <Button variant="secondary" className="mt-3" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

export function Bar({ value, max, color = 'bg-emerald-500' }: { value: number; max: number; color?: string }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-zinc-100">
      <div className={clsx('h-full rounded-full', color)} style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%` }} />
    </div>
  )
}
