import clsx from 'clsx'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Shirt } from '../components/Pitch'
import { Badge, Card, ErrorBox, Segmented, Spinner } from '../components/ui'
import { api, type Player, type Settings } from '../lib/api'
import { f1, f2, oppText } from '../lib/format'

type SortKey = 'xp_total' | 'xp_next' | 'price' | 'owned' | 'value' | 'p_start' | 'xg90' | 'xa90' | 'p_defcon' | 'anytime' | 'points'
const PAGE = 25

export function PlayersPage({ settings, squad, nextGw, onSelect, onLoaded }: {
  settings: Settings; squad: number[]; nextGw: number; onSelect: (p: Player) => void; onLoaded: (ps: Player[]) => void
}) {
  const [data, setData] = useState<{ gws: number[]; players: Player[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [pos, setPos] = useState<'ALL' | Player['pos']>('ALL')
  const [maxPrice, setMaxPrice] = useState(16)
  const [maxOwned, setMaxOwned] = useState(100)
  const [minStart, setMinStart] = useState(50)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'xp_total', dir: -1 })
  const [page, setPage] = useState(0)

  const { horizon, use_odds, use_scorers } = settings
  useEffect(() => {
    let live = true
    setData(null); setErr(null)
    api.players(settings).then(r => { if (live) { setData(r); onLoaded(r.players) } }).catch(e => live && setErr(e.message))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horizon, use_odds, use_scorers])

  const rows = useMemo(() => {
    if (!data) return []
    const val = (p: Player, k: SortKey) => (k === 'value' ? p.xp_total / p.price : (p[k as keyof Player] as number) ?? -1)
    const s = q.trim().toLowerCase()
    return data.players
      .filter(p => (pos === 'ALL' || p.pos === pos) && p.price <= maxPrice && p.owned <= maxOwned && p.p_start * 100 >= minStart
        && (!s || p.name.toLowerCase().includes(s) || p.full_name.toLowerCase().includes(s) || p.team_short.toLowerCase() === s))
      .sort((a, b) => sort.dir * (val(a, sort.key) - val(b, sort.key)))
  }, [data, q, pos, maxPrice, maxOwned, minStart, sort])

  useEffect(() => setPage(0), [q, pos, maxPrice, maxOwned, minStart, sort])

  if (err) return <ErrorBox message={err} />
  if (!data) return <Spinner label="Loading every player's projection…" />

  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const view = rows.slice(page * PAGE, page * PAGE + PAGE)
  const H = ({ k, children, className }: { k: SortKey; children: ReactNode; className?: string }) => (
    <th className={clsx('px-2 py-2.5 text-right', className)}>
      <button onClick={() => setSort(s => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : -1 }))}
        className={clsx('inline-flex items-center gap-0.5 uppercase', sort.key === k ? 'text-zinc-900' : 'hover:text-zinc-700')}>
        {children}{sort.key === k && (sort.dir === -1 ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
      </button>
    </th>
  )

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 p-4">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search player or team (e.g. ARS)"
            className="w-full rounded-xl border border-zinc-200 bg-white py-2 pl-9 pr-3 text-[13px] outline-none focus:border-zinc-400" />
        </div>
        <Segmented size="sm" value={pos} onChange={setPos}
          options={[{ value: 'ALL', label: 'All' }, { value: 'GKP', label: 'GK' }, { value: 'DEF', label: 'DEF' }, { value: 'MID', label: 'MID' }, { value: 'FWD', label: 'FWD' }]} />
        {[
          ['Max £', maxPrice, setMaxPrice, 4, 16, 0.5, (v: number) => `£${v.toFixed(1)}m`],
          ['Max owned', maxOwned, setMaxOwned, 1, 100, 1, (v: number) => `${v}%`],
          ['Min start', minStart, setMinStart, 0, 95, 5, (v: number) => `${v}%`],
        ].map(([label, v, fn, min, max, step, fmt]) => (
          <label key={label as string} className="flex items-center gap-2 text-[12px] text-zinc-600">
            {label as string}
            <input type="range" min={min as number} max={max as number} step={step as number} value={v as number}
              onChange={e => (fn as (n: number) => void)(Number(e.target.value))} className="w-24" />
            <span className="w-12 tabular text-zinc-900">{(fmt as (n: number) => string)(v as number)}</span>
          </label>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-[13px]">
          <thead>
            <tr className="border-b border-zinc-100 bg-zinc-50/70 text-[11px] font-semibold tracking-wider text-zinc-500">
              <th className="px-4 py-2.5 text-left uppercase">Player</th>
              <H k="price">£</H><H k="owned">Own</H><H k="xp_next">xP GW{nextGw}</H><H k="xp_total">xP {data.gws.length} GWs</H>
              <H k="value">xP/£m</H><H k="p_start">Start</H><H k="xg90">xG/90</H><H k="xa90">xA/90</H><H k="p_defcon">DefCon</H>
              <H k="anytime">Scores</H><H k="points">Pts</H>
              <th className="px-4 text-left uppercase">Next</th>
            </tr>
          </thead>
          <tbody>
            {view.map(p => (
              <tr key={p.id} onClick={() => onSelect(p)} className="cursor-pointer border-b border-zinc-50 hover:bg-zinc-50">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2.5"><Shirt team={p.team_short} size={26} />
                    <div className="min-w-0"><div className="flex items-center gap-1.5 font-medium">{p.name}
                      {squad.includes(p.id) && <Badge tone="green">yours</Badge>}{p.flag && <Badge tone="amber">!</Badge>}</div>
                      <div className="text-[11px] text-zinc-500">{p.pos} · {p.team_short}</div></div></div>
                </td>
                <td className="px-2 text-right tabular">{p.price.toFixed(1)}</td>
                <td className="px-2 text-right tabular text-zinc-500">{f1(p.owned)}%</td>
                <td className="px-2 text-right tabular">{f2(p.xp_next)}</td>
                <td className="px-2 text-right font-semibold tabular">{f1(p.xp_total)}</td>
                <td className="px-2 text-right tabular text-zinc-600">{(p.xp_total / p.price).toFixed(2)}</td>
                <td className="px-2 text-right tabular">{Math.round(p.p_start * 100)}%</td>
                <td className="px-2 text-right tabular">{f2(p.xg90)}</td>
                <td className="px-2 text-right tabular">{f2(p.xa90)}</td>
                <td className="px-2 text-right tabular">{Math.round(p.p_defcon * 100)}%</td>
                <td className="px-2 text-right tabular">{p.anytime == null ? '—' : `${Math.round(p.anytime * 100)}%`}</td>
                <td className="px-2 text-right tabular text-zinc-500">{p.points}</td>
                <td className="px-4 text-zinc-600">{oppText(p.fixtures[String(nextGw)])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between px-4 py-3 text-[12px] text-zinc-500">
        <span>{rows.length} players · xG/xA are adjusted for opponent strength and pulled toward a price baseline</span>
        <div className="flex items-center gap-2">
          <button disabled={page === 0} onClick={() => setPage(p => p - 1)} className="rounded-lg p-1.5 hover:bg-zinc-100 disabled:opacity-30"><ChevronLeft className="size-4" /></button>
          <span className="tabular">{page + 1} / {pages}</span>
          <button disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} className="rounded-lg p-1.5 hover:bg-zinc-100 disabled:opacity-30"><ChevronRight className="size-4" /></button>
        </div>
      </div>
    </Card>
  )
}
