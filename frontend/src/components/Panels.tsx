import clsx from 'clsx'
import { ArrowRight, Ban, Lock, Plus, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { CatalogItem, Dashboard, Player, Settings } from '../lib/api'
import { f1, f2, money, oppText, pct, POS_ORDER } from '../lib/format'
import { Shirt } from './Pitch'
import { Badge, Bar, Button, Segmented, Slider, Toggle } from './ui'

export function Drawer({ open, onClose, title, children, width = 'max-w-md' }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  // keep the page behind from scrolling while a panel is open
  useEffect(() => {
    if (!open) return
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = '' }
  }, [open])
  return (
    <div className={clsx('fixed inset-0 z-50 overflow-hidden transition', open ? 'pointer-events-auto' : 'pointer-events-none')} inert={!open}>
      <div onClick={onClose} className={clsx('absolute inset-0 bg-zinc-900/30 backdrop-blur-[2px] transition-opacity', open ? 'opacity-100' : 'opacity-0')} />
      <aside className={clsx('absolute right-0 top-0 flex h-full w-full flex-col bg-white transition-transform duration-300', width, open ? 'translate-x-0 shadow-2xl' : 'translate-x-full')}>
        <header className="flex items-center justify-between border-b border-zinc-100 px-4 py-2 sm:px-5 lg:py-4">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button onClick={onClose} className="grid place-items-center rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 max-lg:size-11" aria-label="Close"><X className="size-5 lg:size-4" /></button>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 sm:px-5">{children}</div>
      </aside>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-4 border-b border-zinc-100 pb-6 last:border-0">
      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{title}</h4>
      {children}
    </div>
  )
}

export function SettingsPanel({ s, set, data, names }: {
  s: Settings; set: (p: Partial<Settings>) => void; data: Dashboard | null; names: Record<string, Player>
}) {
  const gws = data?.meta.gws ?? []
  const chips = data?.manager.chips_available ?? []
  const chipField = { wildcard: 'wildcard_gw', bboost: 'bench_boost_gw', '3xc': 'triple_captain_gw' } as const
  return (
    <div className="space-y-6">
      <Section title="Your goal">
        <Segmented size="sm" value={s.risk} onChange={v => set({ risk: v })}
          options={[{ value: 'Protect rank', label: 'Protect' }, { value: 'Balanced', label: 'Balanced' }, { value: 'Chase rank', label: 'Chase' }]} />
        <p className="text-[12px] text-zinc-500">Protect maximises expected points. Chase gives more weight to upside the field doesn't own. This mostly changes the captain pick.</p>
      </Section>

      <Section title="Transfers already made this week">
        <MadeTransfers s={s} set={set} data={data} />
      </Section>

      <Section title="This week">
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[13px]">
            <span className="font-medium">Free transfers</span>
            <input type="number" min={0} max={5} value={s.free_transfers ?? data?.manager.detected_free_transfers ?? 1}
              onChange={e => set({ free_transfers: Number(e.target.value), week_gw: data?.meta.next_gw ?? null })}
              className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 tabular" />
          </label>
          <label className="text-[13px]">
            <span className="font-medium">Bank (£m)</span>
            <input type="number" min={0} step={0.1} value={s.bank ?? data?.manager.detected_bank ?? 0}
              onChange={e => set({ bank: Number(e.target.value), week_gw: data?.meta.next_gw ?? null })}
              className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 tabular" />
          </label>
        </div>
        <p className="text-[12px] text-zinc-500">Worked out from your history. FPL only makes transfers public after the deadline, so correct these if you've already made moves.
          {(s.free_transfers !== null || s.bank !== null) && (
            <button className="ml-1 font-medium text-emerald-700 hover:underline" onClick={() => set({ free_transfers: null, bank: null })}>Reset</button>)}
        </p>
      </Section>

      <Section title="Planning">
        <Slider label="Plan ahead" value={s.horizon} min={3} max={8} onChange={v => set({ horizon: v })} format={v => `${v} GWs`} />
        <Slider label="Weight on later weeks" value={s.decay} min={0.7} max={1} step={0.05} onChange={v => set({ decay: v })} format={v => `×${v.toFixed(2)}`} />
        <Slider label="Max transfers per week" value={s.max_transfers} min={1} max={5} onChange={v => set({ max_transfers: v })} />
        <Slider label="Max -4 hits across plan" value={s.max_hits} min={0} max={4} onChange={v => set({ max_hits: v })} />
      </Section>

      <Section title="Chip plan">
        {chips.filter(c => c.code in chipField).length === 0 && <p className="text-[13px] text-zinc-500">No Wildcard, Bench Boost or Triple Captain left in this half.</p>}
        {chips.filter(c => c.code in chipField).map(c => {
          const field = chipField[c.code as keyof typeof chipField]
          return (
            <label key={c.code} className="flex items-center justify-between gap-3 text-[13px]">
              <span><span className="font-medium">{c.name}</span>{c.expires && <span className="block text-[12px] text-zinc-500">use by GW{c.expires}</span>}</span>
              <select value={s[field] ?? ''} onChange={e => set({ [field]: e.target.value ? Number(e.target.value) : null } as Partial<Settings>)}
                className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5">
                <option value="">Not planned</option>
                {gws.filter(g => !c.expires || g <= c.expires).map(g => <option key={g} value={g}>GW{g}</option>)}
              </select>
            </label>
          )
        })}
      </Section>

      <Section title="Locked & banned players">
        {s.locked.length + s.banned.length === 0 && <p className="text-[13px] text-zinc-500">Open any player and use <b>Must have</b> or <b>Never buy</b>.</p>}
        <div className="flex flex-wrap gap-1.5">
          {s.locked.map(id => (
            <button key={id} className="max-lg:min-h-11" onClick={() => set({ locked: s.locked.filter(x => x !== id) })}>
              <Badge tone="green"><Lock className="size-3" />{names[String(id)]?.name ?? `#${id}`}<X className="size-3" /></Badge>
            </button>))}
          {s.banned.map(id => (
            <button key={id} className="max-lg:min-h-11" onClick={() => set({ banned: s.banned.filter(x => x !== id) })}>
              <Badge tone="red"><Ban className="size-3" />{names[String(id)]?.name ?? `#${id}`}<X className="size-3" /></Badge>
            </button>))}
        </div>
      </Section>

      <Section title="Bookmaker odds">
        <Toggle checked={s.use_odds} onChange={v => set({ use_odds: v })} disabled={!data?.meta.odds.key}
          label="Use match odds" hint="Team expected goals: 75% odds / 25% model. 2 credits per refresh: daily, then every 3h near the deadline." />
        <Toggle checked={s.use_scorers} onChange={v => set({ use_scorers: v })} disabled={!data?.meta.odds.key || !s.use_odds}
          label="Use goalscorer odds" hint="Player goal share for next GW: 60% odds / 40% model. Up to 10 credits per refresh: every 2 days, then every 6h near the deadline." />
        {data?.meta.odds.quota?.remaining != null && (
          <p className="text-[12px] text-zinc-500">Credits left this month: <b className="text-zinc-800">{data.meta.odds.quota.remaining}</b></p>)}
      </Section>
    </div>
  )
}

function MadeTransfers({ s, set, data }: { s: Settings; set: (p: Partial<Settings>) => void; data: Dashboard | null }) {
  const [outId, setOutId] = useState<number | ''>('')
  const [inText, setInText] = useState('')
  const catalog = data?.catalog ?? []
  const byId = new Map(catalog.map(c => [c.id, c]))
  const squad = (data?.manager.squad ?? []).map(id => byId.get(id)).filter((c): c is CatalogItem => !!c)
    .sort((a, b) => POS_ORDER[a.pos] - POS_ORDER[b.pos] || b.price - a.price)
  const out = outId === '' ? undefined : byId.get(outId)
  const label = (c: CatalogItem) => `${c.name} (${c.team}, £${c.price.toFixed(1)}m)`
  const options = out ? catalog.filter(c => c.pos === out.pos && !data?.manager.squad.includes(c.id)) : []
  const inPick = options.find(c => label(c) === inText) ?? options.find(c => c.name.toLowerCase() === inText.trim().toLowerCase())
  const add = () => {
    if (!out || !inPick) return
    set({ made: [...s.made, [out.id, inPick.id]], week_gw: data?.meta.next_gw ?? null, free_transfers: null, bank: null })
    setOutId(''); setInText('')
  }
  return (
    <>
      <p className="text-[12px] text-zinc-500">FPL doesn't publish this week's transfers until the deadline. Add any you've already made, and the plan starts from your real squad.</p>
      {s.made.length > 0 && (
        <ul className="space-y-1.5">
          {s.made.map(([o, i], k) => (
            <li key={k} className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 text-[13px] ring-1 ring-inset ring-zinc-100">
              <span><span className="text-rose-700">{byId.get(o)?.name ?? `#${o}`}</span> <ArrowRight className="inline size-3 text-zinc-400" /> <span className="text-emerald-700">{byId.get(i)?.name ?? `#${i}`}</span></span>
              <button onClick={() => set({ made: s.made.filter((_, x) => x !== k), free_transfers: null, bank: null })} className="grid place-items-center rounded p-1 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 max-lg:-my-2 max-lg:-mr-2 max-lg:size-11" aria-label="Remove"><X className="size-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <select value={outId} onChange={e => { setOutId(e.target.value ? Number(e.target.value) : ''); setInText('') }}
          className="col-span-2 min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[13px] sm:col-span-1">
          <option value="">Player out…</option>
          {squad.map(c => <option key={c.id} value={c.id}>{c.pos} · {c.name}</option>)}
        </select>
        <input list="made-in-options" value={inText} onChange={e => setInText(e.target.value)} disabled={!out}
          placeholder={out ? `Search ${out.pos}…` : 'Player in…'}
          className="min-w-0 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[13px] disabled:bg-zinc-50" />
        <datalist id="made-in-options">{options.map(c => <option key={c.id} value={label(c)} />)}</datalist>
        <Button variant="secondary" onClick={add} disabled={!out || !inPick} title="Add transfer"><Plus className="size-4" /></Button>
      </div>
      {s.made.length > 0 && <p className="text-[12px] text-zinc-500">Free transfers and bank below are worked out after these moves. Entries clear when the gameweek changes.</p>}
    </>
  )
}

export function PlayerSheet({ p, gws, settings, set, inSquad }: {
  p: Player; gws: number[]; settings: Settings; set: (x: Partial<Settings>) => void; inSquad: boolean
}) {
  const locked = settings.locked.includes(p.id)
  const banned = settings.banned.includes(p.id)
  const maxXp = Math.max(8, ...gws.map(g => p.xp[String(g)] ?? 0))
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Shirt p={p} size={64} />
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold">{p.full_name}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge>{p.pos}</Badge><Badge>{p.team_short}</Badge><Badge tone="blue">{money(p.price)}</Badge>
            <Badge>{f1(p.owned)}% owned</Badge>{inSquad && <Badge tone="green">In your squad</Badge>}
          </div>
        </div>
      </div>
      {p.flag && <div className="rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900 ring-1 ring-amber-200">⚠ {p.flag}</div>}

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          ['xP next GW', f2(p.xp_next)], [`xP next ${gws.length}`, f1(p.xp_total)], ['Season pts', String(p.points)],
          ['Start chance', pct(p.p_start)], ['xG / 90', f2(p.xg90)], ['xA / 90', f2(p.xa90)],
          ['DefCon chance', pct(p.p_defcon)], ['Scores (odds)', p.anytime == null ? '—' : pct(p.anytime)], ['Sell price', money(p.sell)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-zinc-50 px-3 py-2 ring-1 ring-inset ring-zinc-100">
            <div className="text-[11px] text-zinc-500">{k}</div><div className="text-[15px] font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>

      <div>
        <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Projection by gameweek</h4>
        <div className="space-y-2">
          {gws.map(g => (
            <div key={g} className="grid grid-cols-[44px_1fr_110px_36px] items-center gap-3 text-[13px]">
              <span className="text-zinc-500">GW{g}</span>
              <Bar value={p.xp[String(g)] ?? 0} max={maxXp} />
              <span className="truncate text-zinc-600">{oppText(p.fixtures[String(g)])}</span>
              <span className="text-right font-medium tabular">{f1(p.xp[String(g)])}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <Button variant={locked ? 'primary' : 'secondary'} className="flex-1"
          onClick={() => set({ locked: locked ? settings.locked.filter(x => x !== p.id) : [...settings.locked, p.id], banned: settings.banned.filter(x => x !== p.id) })}>
          <Lock className="size-4" />{locked ? 'Locked in' : 'Must have'}
        </Button>
        <Button variant={banned ? 'primary' : 'secondary'} className="flex-1"
          onClick={() => set({ banned: banned ? settings.banned.filter(x => x !== p.id) : [...settings.banned, p.id], locked: settings.locked.filter(x => x !== p.id) })}>
          <Ban className="size-4" />{banned ? 'Banned' : 'Never buy'}
        </Button>
      </div>
      <p className="text-[12px] text-zinc-500">The plan re-optimises automatically when you lock or ban a player.</p>
    </div>
  )
}
