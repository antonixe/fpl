import { useEffect, useMemo, useState } from 'react'
import { Badge, Card, ErrorBox, Segmented, Spinner } from '../components/ui'
import { api, type FixturesData, type Settings } from '../lib/api'
import { f2 } from '../lib/format'

function colour(t: number) {
  // t in [0,1]: red → amber → green
  const stops = [[244, 63, 94], [251, 191, 36], [16, 185, 129]]
  const x = Math.max(0, Math.min(1, t)) * 2
  const i = Math.min(1, Math.floor(x))
  const f = x - i
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f))
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, 0.22)`
}

export function FixturesPage({ settings }: { settings: Settings }) {
  const [data, setData] = useState<FixturesData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [metric, setMetric] = useState<'xg' | 'cs'>('xg')
  const { horizon, use_odds, use_scorers } = settings
  useEffect(() => {
    let live = true
    setData(null)
    api.fixtures(settings).then(r => live && setData(r)).catch(e => live && setErr(e.message))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horizon, use_odds, use_scorers])

  const grid = useMemo(() => {
    if (!data) return []
    const by = new Map(data.cells.map(c => [`${c.team}-${c.gw}`, c]))
    return data.teams.map(t => {
      const cells = data.gws.map(g => by.get(`${t.id}-${g}`) ?? null)
      return { t, cells, total: cells.reduce((s, c) => s + (c ? (metric === 'xg' ? c.xg : c.cs) : 0), 0) }
    }).sort((a, b) => b.total - a.total)
  }, [data, metric])

  if (err) return <ErrorBox message={err} />
  if (!data) return <Spinner label="Loading fixtures…" />
  const lo = metric === 'xg' ? 0.8 : 0.1, hi = metric === 'xg' ? 2.2 : 0.5

  return (
    <div className="space-y-5">
      <Card title="Fixture ticker" subtitle="Model-based: team strength fitted to this season's match xG, blended with bookmaker odds where available"
        action={<Segmented size="sm" value={metric} onChange={setMetric} options={[{ value: 'xg', label: 'Goals for' }, { value: 'cs', label: 'Clean sheet %' }]} />}
        padded={false}>
        <div className="overflow-x-auto px-4 pb-4">
          <table className="w-full min-w-[720px] border-separate border-spacing-1 text-[12px]">
            <thead><tr className="text-zinc-500"><th className="text-left font-medium">Team</th>
              {data.gws.map(g => <th key={g} className="font-medium">GW{g}</th>)}<th className="text-right font-medium">Total</th></tr></thead>
            <tbody>
              {grid.map(({ t, cells, total }) => (
                <tr key={t.id}>
                  <td className="whitespace-nowrap pr-2 font-medium">{t.name}</td>
                  {cells.map((c, i) => {
                    if (!c) return <td key={i} className="rounded-lg bg-zinc-100 py-1.5 text-center text-zinc-400">blank</td>
                    const v = metric === 'xg' ? c.xg : c.cs
                    const per = v / Math.max(1, c.opps.length)
                    return (
                      <td key={i} className="rounded-lg py-1.5 text-center" style={{ background: colour((per - lo) / (hi - lo)) }}>
                        <div className="font-semibold">{c.opps.map(o => (o.home ? o.opp : o.opp.toLowerCase())).join(' + ')}</div>
                        <div className="tabular text-[11px] text-zinc-600">{metric === 'xg' ? v.toFixed(2) : `${Math.round(v * 100)}%`}{c.opps.some(o => o.odds) ? ' •' : ''}</div>
                      </td>
                    )
                  })}
                  <td className="pl-2 text-right font-semibold tabular">{metric === 'xg' ? total.toFixed(1) : `${Math.round(total * 100)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-zinc-500">Uppercase = home, lowercase = away. • = includes bookmaker odds. Home advantage ×{data.home_adv.toFixed(2)}.</p>
        </div>
      </Card>

      {data.odds.length > 0 && (
        <Card title="Bookmakers vs. the xG model" subtitle="Where these disagree, the market usually knows something about team news, injuries or motivation." padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead><tr className="border-y border-zinc-100 bg-zinc-50/70 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5">GW</th><th>Match</th><th className="text-right">Odds xG</th><th className="text-right">Model xG</th>
                <th className="px-4">Win / Draw / Win</th><th className="text-right">CS home</th><th className="px-4 text-right">CS away</th></tr></thead>
              <tbody>
                {data.odds.map(r => {
                  const diff = r.model_h == null ? 0 : (r.odds_h - r.model_h) + (r.model_a == null ? 0 : r.odds_a - r.model_a)
                  return (
                    <tr key={`${r.gw}${r.home}`} className="border-b border-zinc-50">
                      <td className="px-4 py-2 text-zinc-500">{r.gw}</td>
                      <td className="font-medium">{r.home} v {r.away}</td>
                      <td className="text-right tabular">{f2(r.odds_h)} – {f2(r.odds_a)}</td>
                      <td className="text-right tabular text-zinc-500">{r.model_h == null ? '—' : `${f2(r.model_h)} – ${f2(r.model_a)}`}
                        {Math.abs(diff) > 0.5 && <Badge tone="amber" className="ml-2">differs</Badge>}</td>
                      <td className="px-4">
                        <div className="flex h-2 w-40 overflow-hidden rounded-full">
                          <div className="bg-emerald-500" style={{ width: `${r.p_home * 100}%` }} />
                          <div className="bg-zinc-300" style={{ width: `${r.p_draw * 100}%` }} />
                          <div className="bg-sky-500" style={{ width: `${r.p_away * 100}%` }} />
                        </div>
                        <div className="mt-0.5 text-[11px] tabular text-zinc-500">{Math.round(r.p_home * 100)} / {Math.round(r.p_draw * 100)} / {Math.round(r.p_away * 100)}</div>
                      </td>
                      <td className="text-right tabular">{Math.round(r.cs_h * 100)}%</td>
                      <td className="px-4 text-right tabular">{Math.round(r.cs_a * 100)}%</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
