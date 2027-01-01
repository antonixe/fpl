import { CalendarClock, Layers, Sparkles, Wand2, Zap } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, Card } from '../components/ui'
import { api, type Dashboard, type Settings } from '../lib/api'
import { f1, signed } from '../lib/format'

const ICONS: Record<string, typeof Zap> = { wildcard: Wand2, freehit: Zap, bboost: Layers, '3xc': Sparkles }

export function ChipsPage({ d, settings, set }: { d: Dashboard; settings: Settings; set: (p: Partial<Settings>) => void }) {
  const [wc, setWc] = useState<Awaited<ReturnType<typeof api.wildcard>> | null>(null)
  const [fh, setFh] = useState<Awaited<ReturnType<typeof api.freehit>> | null>(null)
  const [fhGw, setFhGw] = useState(d.meta.next_gw)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const chips = d.manager.chips_available
  const expires = (c: string) => chips.find(x => x.code === c)?.expires
  const advice = (name: string) => d.chips.find(c => c.chip === name)
  const run = async (k: string, fn: () => Promise<void>) => { setBusy(k); setErr(null); try { await fn() } catch (e) { setErr((e as Error).message) } setBusy(null) }
  const field = { bboost: 'bench_boost_gw', '3xc': 'triple_captain_gw', wildcard: 'wildcard_gw' } as const

  if (chips.length === 0) return <Card title="Chips"><p className="text-[13px] text-zinc-500">You have no chips left in this half of the season.</p></Card>

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-[13px] text-zinc-600">Chips are worth most in double and blank gameweeks. These suggestions use your <b>planned</b> squad.
        Set a chip week and the transfer plan builds toward it, for example lining up a strong bench for a Bench Boost.</p>
      {err && <p className="text-[13px] text-rose-600">{err}</p>}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {chips.map(c => {
          const Icon = ICONS[c.code] ?? Sparkles
          const a = advice(c.name)
          const planned = c.code in field ? settings[field[c.code as keyof typeof field]] : null
          return (
            <Card key={c.code} title={<span className="flex items-center gap-2"><Icon className="size-4 text-amber-500" />{c.name}</span>}
              action={expires(c.code) && <Badge tone="amber"><CalendarClock className="size-3" />use by GW{expires(c.code)}</Badge>}>
              {a && (
                <div className="mb-4 rounded-xl bg-amber-50 px-4 py-3 ring-1 ring-amber-100">
                  <div className="text-[13px] font-medium text-amber-900">Best week: GW{a.gw}</div>
                  <div className="text-[12px] text-amber-800">{a.why}: {f1(a.value)} xP{a.player_id ? ` (${d.players[String(a.player_id)]?.name})` : ''}{a.doubles ? ` · ${a.doubles} teams double` : ''}</div>
                </div>
              )}
              {c.code === 'wildcard' && (
                <div className="space-y-3">
                  <Button variant="secondary" loading={busy === 'wc'} onClick={() => run('wc', async () => setWc(await api.wildcard(d.manager.entry_id, settings)))}>Compare: Wildcard this week</Button>
                  {wc && (
                    <div className="text-[13px]">
                      <div className="text-2xl font-semibold tabular">{signed(wc.gain)} <span className="text-[13px] font-normal text-zinc-500">xP over {d.meta.gws.length} GWs</span></div>
                      <p className="mt-1 text-zinc-500">Rule of thumb: worth playing at about +15 over 6 weeks, or with 3 or more problem players.</p>
                      <div className="mt-2 flex flex-wrap gap-1">{wc.squad.map(id => <Badge key={id} tone={d.manager.squad.includes(id) ? 'zinc' : 'green'}>{wc.names[String(id)]}</Badge>)}</div>
                    </div>
                  )}
                </div>
              )}
              {c.code === 'freehit' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <select value={fhGw} onChange={e => setFhGw(Number(e.target.value))} className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[13px]">
                      {d.meta.gws.filter(g => !expires('freehit') || g <= (expires('freehit') ?? 38)).map(g => <option key={g} value={g}>GW{g}</option>)}
                    </select>
                    <Button variant="secondary" loading={busy === 'fh'} onClick={() => run('fh', async () => setFh(await api.freehit(d.manager.entry_id, settings, fhGw)))}>Value of a Free Hit</Button>
                  </div>
                  {fh && (
                    <div className="text-[13px]">
                      <div className="text-2xl font-semibold tabular">{signed(fh.gain)} <span className="text-[13px] font-normal text-zinc-500">xP in GW{fh.gw}</span></div>
                      <p className="mt-1 text-zinc-500">Rule of thumb: save it for a gain of 10+, usually a big blank gameweek.</p>
                      <div className="mt-2 flex flex-wrap gap-1">{fh.xi.map(id => <Badge key={id} tone={id === fh.captain ? 'violet' : 'zinc'}>{fh.names[String(id)]}{id === fh.captain ? ' (C)' : ''}</Badge>)}</div>
                    </div>
                  )}
                </div>
              )}
              {c.code in field && (
                <label className="mt-4 flex items-center justify-between gap-3 border-t border-zinc-100 pt-4 text-[13px]">
                  <span className="font-medium">Plan it for</span>
                  <select value={planned ?? ''} onChange={e => set({ [field[c.code as keyof typeof field]]: e.target.value ? Number(e.target.value) : null } as Partial<Settings>)}
                    className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5">
                    <option value="">Not planned</option>
                    {d.meta.gws.filter(g => !expires(c.code) || g <= (expires(c.code) ?? 38)).map(g => <option key={g} value={g}>GW{g}</option>)}
                  </select>
                </label>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
