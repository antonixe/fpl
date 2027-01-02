import clsx from 'clsx'
import {
  ArrowLeftRight, BookOpen, CalendarDays, Clock, LayoutDashboard, LineChart, Loader2, LogOut, Menu, RefreshCw,
  Settings2, Share2, Shirt as ShirtIcon, Sparkles, Trophy, Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Drawer, PlayerSheet, SettingsPanel } from './components/Panels'
import { ShareSheet } from './components/ShareSheet'
import { Button, ErrorBox, Spinner } from './components/ui'
import { api, DEFAULT_SETTINGS, type Dashboard, type Player, type Settings } from './lib/api'
import { deadlineText, int, money, timeUntil } from './lib/format'
import { ChipsPage } from './pages/ChipsPage'
import { FixturesPage } from './pages/FixturesPage'
import { MethodPage } from './pages/MethodPage'
import { PlanPage } from './pages/PlanPage'
import { PlayersPage } from './pages/PlayersPage'
import { ReviewPage } from './pages/ReviewPage'
import { SquadPage } from './pages/SquadPage'
import { TransfersPage } from './pages/TransfersPage'

const NAV = [
  { id: 'plan', label: 'Gameweek plan', icon: LayoutDashboard },
  { id: 'transfers', label: 'Transfer plan', icon: ArrowLeftRight },
  { id: 'squad', label: 'Your squad', icon: ShirtIcon },
  { id: 'chips', label: 'Chips', icon: Sparkles },
  { id: 'players', label: 'Players', icon: Users },
  { id: 'fixtures', label: 'Fixtures', icon: CalendarDays },
  { id: 'review', label: 'Review', icon: LineChart },
  { id: 'method', label: 'How it works', icon: BookOpen },
] as const
type PageId = (typeof NAV)[number]['id']
/** Pages with their own tab on phones and tablets; the rest sit under More. */
const TABS: Partial<Record<PageId, string>> = { plan: 'Plan', transfers: 'Transfers', squad: 'Squad', players: 'Players' }

const LS_ENTRY = 'fpl.entry'
const LS_SETTINGS = 'fpl.settings'

function readEntry(): number | null {
  const q = new URLSearchParams(location.search).get('id')
  const v = q ?? localStorage.getItem(LS_ENTRY)
  return v && /^\d+$/.test(v) ? Number(v) : null
}
function readSettings(): Settings {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS_SETTINGS) ?? '{}') } } catch { return DEFAULT_SETTINGS }
}
function readPage(): PageId {
  const h = location.hash.replace('#', '')
  return (NAV.find(n => n.id === h)?.id ?? 'plan') as PageId
}

function HeaderStats({ m, made, className }: { m: Dashboard['manager']; made: number; className?: string }) {
  const items: { label: string; short: string; value: string; hint?: string }[] = [
    { label: 'Overall rank', short: 'Rank', value: int(m.rank) },
    { label: 'Total points', short: 'Points', value: String(m.points), hint: m.last_points != null ? `${m.last_points} last GW` : undefined },
    { label: 'Bank', short: 'Bank', value: money(m.bank) },
    { label: 'Free transfers', short: 'FTs', value: String(m.free_transfers), hint: made ? `after ${made} made` : undefined },
  ]
  return (
    <div className={clsx('divide-x divide-zinc-100 rounded-xl bg-white ring-1 ring-zinc-200/80', className)}>
      {items.map(s => (
        <div key={s.label} className="min-w-0 flex-auto px-3 py-1.5 sm:flex-1 sm:px-4">
          <div className="truncate text-[11px] font-medium text-zinc-500"><span className="sm:hidden">{s.short}</span><span className="max-sm:hidden">{s.label}</span></div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-semibold tabular">{s.value}</span>
            {s.hint && <span className="truncate max-sm:hidden text-[11px] text-zinc-400">{s.hint}</span>}
          </div>
        </div>
      ))}
    </div>
  )
}

function ago(seconds: number) {
  const h = (Date.now() / 1000 - seconds) / 3600
  return h < 1 ? 'less than an hour ago' : h < 36 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)} days ago`
}

function OddsStatus({ odds }: { odds: Dashboard['meta']['odds'] }) {
  if (!odds.used) return <div className="rounded-xl bg-zinc-100 p-3 text-[12px] text-zinc-600">Model only (odds off)</div>
  return (
    <div className="rounded-xl bg-emerald-50 p-3 text-[12px] text-emerald-900 ring-1 ring-emerald-100">
      <div className="font-medium">Odds active</div>
      <div className="text-emerald-800/80">{odds.fixtures} fixtures · {odds.players} scorer prices</div>
      {odds.updated != null && <div className="text-emerald-800/80">Updated {ago(odds.updated)}</div>}
      {odds.quota?.remaining != null && <div className="text-emerald-800/80">{odds.quota.remaining} credits left</div>}
    </div>
  )
}

function Deadline({ gw, iso }: { gw: number; iso: string }) {
  const hours = (new Date(iso).getTime() - Date.now()) / 3_600_000
  const tone = hours <= 0 ? 'zinc' : hours < 3 ? 'red' : hours < 24 ? 'amber' : 'green'
  const ring = { zinc: 'ring-zinc-200', red: 'ring-rose-200 bg-rose-50', amber: 'ring-amber-200 bg-amber-50', green: 'ring-zinc-200/80 bg-white' }[tone]
  const dot = { zinc: 'bg-zinc-400', red: 'bg-rose-500', amber: 'bg-amber-500', green: 'bg-emerald-500' }[tone]
  return (
    <div className={clsx('flex items-center gap-3 rounded-xl px-3 py-1.5 ring-1', ring)} title={`GW${gw} deadline: ${new Date(iso).toLocaleString()}`}>
      <Clock className="hidden size-4 text-zinc-400 sm:block" />
      <div className="hidden leading-tight md:block">
        <div className="text-[11px] font-medium text-zinc-500">GW{gw} deadline</div>
        <div className="text-[13px] font-medium">{deadlineText(iso)}</div>
      </div>
      <div className="flex items-center gap-1.5 text-[13px] font-semibold tabular">
        <span className={clsx('size-1.5 rounded-full', dot, hours > 0 && 'animate-pulse')} />
        {timeUntil(iso)}
      </div>
    </div>
  )
}

function Landing({ onSubmit, error }: { onSubmit: (id: number) => void; error?: string | null }) {
  const [v, setV] = useState('')
  const submit = (e: FormEvent) => { e.preventDefault(); if (/^\d+$/.test(v.trim())) onSubmit(Number(v.trim())) }
  return (
    <div className="grid min-h-full place-items-center bg-[radial-gradient(ellipse_at_top,_#d1fae5,_transparent_55%)] px-4 py-10 sm:py-16">
      <div className="w-full max-w-xl text-center fade-up">
        <div className="mx-auto mb-6 grid size-14 place-items-center rounded-2xl bg-zinc-900 text-white shadow-lg"><Trophy className="size-7" /></div>
        <h1 className="text-3xl font-semibold sm:text-4xl tracking-tight">Your FPL gameweek, planned.</h1>
        <p className="mx-auto mt-3 max-w-md text-[15px] text-zinc-600">Transfers planned weeks ahead, captaincy from 8,000 simulations, and bookmaker odds blended into every projection.</p>
        <form onSubmit={submit} className="mx-auto mt-8 flex max-w-md flex-col gap-2 rounded-2xl sm:flex-row bg-white p-2 shadow-sm ring-1 ring-zinc-200">
          <input autoFocus inputMode="numeric" value={v} onChange={e => setV(e.target.value)} placeholder="Your FPL ID, e.g. 1234567"
            className="min-w-0 flex-1 rounded-xl px-3 text-[15px] outline-none max-sm:text-center" />
          <Button type="submit" disabled={!/^\d+$/.test(v.trim())}>Get my plan</Button>
        </form>
        {error && <p className="mt-3 text-[13px] text-rose-600">{error}</p>}
        <p className="mt-3 text-[12px] text-zinc-500">On the FPL site, open <b>Points</b>. Your ID is the number after <code className="rounded bg-zinc-100 px-1">/entry/</code> in the address.</p>
        <div className="mt-8 grid gap-3 text-left sm:mt-12 sm:grid-cols-3">
          {[
            ['Multi-week transfers', 'Knows when to roll, when a hit pays, and how to line up chips.'],
            ['Smarter captaincy', 'Haul and blank chances, adjusted for ownership and your goal.'],
            ['Market-informed', 'Bookmaker odds combined with opponent-adjusted xG.'],
          ].map(([t, b]) => (
            <div key={t} className="rounded-2xl bg-white/70 p-4 ring-1 ring-zinc-200/70 backdrop-blur"><div className="text-[13px] font-semibold">{t}</div><div className="mt-1 text-[12px] text-zinc-500">{b}</div></div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [entry, setEntry] = useState<number | null>(readEntry)
  const [page, setPage] = useState<PageId>(readPage)
  const [settings, setSettings] = useState<Settings>(readSettings)
  const [committed, setCommitted] = useState<Settings>(settings)
  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [selected, setSelected] = useState<Player | null>(null)
  const [known, setKnown] = useState<Record<string, Player>>({})
  const [, tick] = useState(0)
  const reqId = useRef(0)

  // persist + debounce settings so slider drags don't trigger a solve per pixel
  useEffect(() => {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(settings))
    const t = setTimeout(() => setCommitted(settings), 450)
    return () => clearTimeout(t)
  }, [settings])
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 30_000); return () => clearInterval(t) }, [])
  useEffect(() => {
    const onHash = () => setPage(readPage())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const load = useCallback(async () => {
    if (entry == null) return
    const id = ++reqId.current
    setLoading(true); setError(null)
    try {
      const d = await api.dashboard(entry, committed)
      if (id !== reqId.current) return
      setData(d)
      setKnown(k => ({ ...k, ...d.players }))
      // week-specific inputs (transfers already made, FT/bank overrides) expire when the gameweek moves on
      if (committed.week_gw != null && committed.week_gw !== d.meta.next_gw) {
        setSettings(s => ({ ...s, made: [], free_transfers: null, bank: null, week_gw: null }))
      }
      localStorage.setItem(LS_ENTRY, String(entry))
      const url = new URL(location.href); url.searchParams.set('id', String(entry)); history.replaceState(null, '', url)
    } catch (e) {
      if (id === reqId.current) setError((e as Error).message)
    } finally {
      if (id === reqId.current) setLoading(false)
    }
  }, [entry, committed])
  useEffect(() => { load() }, [load])

  const set = useCallback((p: Partial<Settings>) => setSettings(s => ({ ...s, ...p })), [])
  const go = (p: PageId) => { location.hash = p; setPage(p); setMoreOpen(false); window.scrollTo({ top: 0 }) }
  const signOut = () => {
    localStorage.removeItem(LS_ENTRY); setEntry(null); setData(null); setError(null); setMoreOpen(false)
    const url = new URL(location.href); url.searchParams.delete('id'); history.replaceState(null, '', url)
  }
  const refresh = async () => { await api.refresh(); load() }
  const onLoadedPlayers = useCallback((ps: Player[]) => setKnown(k => {
    const n = { ...k }; for (const p of ps) if (!n[String(p.id)]) n[String(p.id)] = p; return n
  }), [])
  const closeMore = useCallback(() => setMoreOpen(false), [])
  const closeShare = useCallback(() => setShareOpen(false), [])
  const select = useCallback((p: Player) => setSelected(p), [])
  const sel = useMemo(() => (selected ? (data?.players[String(selected.id)] ?? selected) : null), [selected, data])

  if (entry == null || (!data && error && !loading)) {
    return <Landing error={entry != null ? error : null} onSubmit={id => { if (id === entry) load(); else { setError(null); setEntry(id) } }} />
  }
  if (!data) return <div className="grid min-h-full place-items-center"><Spinner label="Loading your team and building projections (first load takes about 20 seconds)…" /></div>

  const m = data.manager
  const title = NAV.find(n => n.id === page)?.label

  return (
    <div className="flex min-h-full">
      {/* Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-200/80 bg-white/70 px-3 py-4 backdrop-blur lg:flex">
        <div className="flex items-center gap-2.5 px-2 pb-5">
          <div className="grid size-8 place-items-center rounded-lg bg-zinc-900 text-white"><Trophy className="size-4" /></div>
          <div className="leading-tight"><div className="text-[14px] font-semibold">FPL Assistant</div><div className="text-[11px] text-zinc-500">GW{data.meta.next_gw} planner</div></div>
        </div>
        <nav className="space-y-0.5">
          {NAV.map(n => (
            <button key={n.id} onClick={() => go(n.id)}
              className={clsx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
                page === n.id ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900')}>
              <n.icon className="size-4" />{n.label}
            </button>
          ))}
        </nav>
        <div className="mt-auto space-y-3 px-1">
          <OddsStatus odds={data.meta.odds} />
          <button onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-zinc-500 hover:bg-zinc-100"><LogOut className="size-4" />Switch team</button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Header */}
        <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-zinc-50/85 backdrop-blur">
          <div className="mx-auto flex max-w-[1400px] items-center gap-3 px-4 py-2.5 sm:gap-4 lg:px-8 lg:py-3">
            {/* identity */}
            <div className="flex min-w-0 items-center gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-900 text-[15px] max-[400px]:hidden font-semibold uppercase text-white">
                {m.team_name.trim().slice(0, 1) || 'F'}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-[17px] font-semibold leading-tight tracking-tight">{m.team_name}</h1>
                  {loading && <Loader2 className="size-3.5 shrink-0 animate-spin text-zinc-400" />}
                </div>
                <div className="truncate text-[12px] text-zinc-500">{m.name} · ID {m.entry_id}</div>
              </div>
            </div>

            {/* stats (wide screens) */}
            <HeaderStats m={m} made={committed.made.length} className="hidden 2xl:flex" />

            <div className="ml-auto flex shrink-0 items-center gap-2">
              {data.meta.deadline && <Deadline gw={data.meta.next_gw} iso={data.meta.deadline} />}
              <Button variant="secondary" onClick={refresh} className="!px-2.5 max-lg:w-11" title="Refresh FPL data (prices, injuries). Odds refresh on their own, more often near the deadline.">
                <RefreshCw className="size-4" /><span className="sr-only">Refresh</span>
              </Button>
              <Button onClick={() => setSettingsOpen(true)}><Settings2 className="size-4" /><span className="max-sm:sr-only">Settings</span></Button>
            </div>
          </div>
          {/* stats (laptops): their own full-width row */}
          <div className="mx-auto hidden max-w-[1400px] px-8 pb-3 lg:block 2xl:hidden">
            <HeaderStats m={m} made={committed.made.length} className="flex w-full" />
          </div>
        </header>

        <main className="mx-auto max-w-[1400px] px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 lg:px-8 lg:py-6">
          {/* stats (phones, tablets): scroll away with the page, to leave room for it */}
          <HeaderStats m={m} made={committed.made.length} className="mb-5 flex w-full lg:hidden" />
          <div className="mb-4 flex items-end justify-between gap-3 lg:mb-5">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
              {page === 'plan' && <span className="text-[12px] text-zinc-500 sm:hidden">{settings.risk} · {settings.horizon}-week plan</span>}
            </div>
            {page === 'plan' && (
              <div className="flex items-center gap-3">
                <span className="text-[12px] text-zinc-500 max-sm:hidden">{settings.risk} · {settings.horizon}-week plan</span>
                <Button variant="secondary" onClick={() => setShareOpen(true)} disabled={loading}><Share2 className="size-4" />Share</Button>
              </div>)}
          </div>
          {error && <div className="mb-5"><ErrorBox message={error} onRetry={load} /></div>}
          <div className={clsx('transition-opacity', loading && 'opacity-60')}>
            {page === 'plan' && <PlanPage d={data} settings={committed} onSelect={select} />}
            {page === 'transfers' && <TransfersPage d={data} onSelect={select} />}
            {page === 'squad' && <SquadPage d={data} onSelect={select} />}
            {page === 'chips' && <ChipsPage d={data} settings={committed} set={set} />}
            {page === 'players' && <PlayersPage settings={committed} squad={m.squad} nextGw={data.meta.next_gw} onSelect={select} onLoaded={onLoadedPlayers} />}
            {page === 'fixtures' && <FixturesPage settings={committed} />}
            {page === 'review' && <ReviewPage entryId={m.entry_id} />}
            {page === 'method' && <MethodPage />}
          </div>
        </main>
      </div>

      {/* phones and tablets: tab bar */}
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {NAV.filter(n => n.id in TABS).map(n => (
          <button key={n.id} onClick={() => go(n.id)} aria-current={page === n.id ? 'page' : undefined}
            className={clsx('flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium', page === n.id ? 'text-emerald-700' : 'text-zinc-500')}>
            <n.icon className="size-5" />{TABS[n.id]}
          </button>
        ))}
        <button onClick={() => setMoreOpen(true)} aria-haspopup="dialog" aria-current={page in TABS ? undefined : 'page'}
          className={clsx('flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium', page in TABS ? 'text-zinc-500' : 'text-emerald-700')}>
          <Menu className="size-5" />More
        </button>
      </nav>

      <Drawer open={moreOpen} onClose={closeMore} title="More" width="max-w-xs">
        <div className="space-y-1">
          {NAV.filter(n => !(n.id in TABS)).map(n => (
            <button key={n.id} onClick={() => go(n.id)} aria-current={page === n.id ? 'page' : undefined}
              className={clsx('flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-medium', page === n.id ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:bg-zinc-100')}>
              <n.icon className="size-5" />{n.label}
            </button>
          ))}
          <button onClick={signOut} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-medium text-zinc-700 hover:bg-zinc-100"><LogOut className="size-5" />Switch team</button>
        </div>
        <div className="mt-5"><OddsStatus odds={data.meta.odds} /></div>
      </Drawer>
      <Drawer open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Settings">
        <SettingsPanel s={settings} set={set} data={data} names={known} />
      </Drawer>
      <Drawer open={shareOpen} onClose={closeShare} title="Share my plan">
        {shareOpen && <ShareSheet d={data} made={committed.made} />}
      </Drawer>
      <Drawer open={!!sel} onClose={() => setSelected(null)} title="Player" width="max-w-lg">
        {sel && <PlayerSheet p={sel} gws={data.meta.gws} settings={settings} set={set} inSquad={m.squad.includes(sel.id)} />}
      </Drawer>
    </div>
  )
}
