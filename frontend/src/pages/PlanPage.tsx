import { ArrowRight, Check, CircleAlert, Crown, Save, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { Pitch, Shirt } from '../components/Pitch'
import { Badge, Button, Card, Ring } from '../components/ui'
import { api, type Dashboard, type Player, type Robust, type Settings } from '../lib/api'
import { captainTimes, f1, money, oppText, signed, weekPoints } from '../lib/format'
import { savePlan } from '../lib/plans'

export function PlanPage({ d, settings, onSelect }: { d: Dashboard; settings: Settings; onSelect: (p: Player) => void }) {
  const P = (id: number) => d.players[String(id)]
  const w0 = d.plan.weeks[0]
  const gw = d.meta.next_gw
  const cap = d.captain[0]
  const vice = d.captain[1]
  const safe = [...d.captain].sort((a, b) => b.xp - a.xp)[0]
  const [robust, setRobust] = useState<Robust | null>(null)
  const [rLoading, setRLoading] = useState(false)
  const [rError, setRError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const flagged = w0.xi.map(P).filter(p => p?.flag)

  const runRobust = async () => {
    setRLoading(true); setRError(null)
    try { setRobust(await api.robustness(d.manager.entry_id, settings)) } catch (e) { setRError((e as Error).message) }
    setRLoading(false)
  }
  const count = (list: Robust['ins'], id: number) => list.find(x => x.id === id)?.count ?? 0
  const save = () => { try { savePlan(d); setSaved(true); setSaveError(false) } catch { setSaveError(true) } }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-5">
        {/* Transfers */}
        <Card title={<span className="flex items-center gap-2"><TrendingUp className="size-4 text-emerald-600" />Transfers</span>}
          subtitle={w0.transfers_in.length
            ? `${w0.transfers_in.length} of ${d.manager.free_transfers} free${w0.hits ? ` · -${4 * w0.hits} hit` : ' · no hit'} · worth ${signed(d.plan.gain_weighted)} xP over ${d.meta.gws.length} GWs`
            : `Roll: you'll have ${Math.min(d.manager.free_transfers + 1, 5)} free transfers next week`}
          action={w0.transfers_in.length > 0 && (
            <Button variant="secondary" onClick={runRobust} loading={rLoading} title="Re-solves 8 times with noisy projections">
              <ShieldCheck className="size-4" />{robust ? 'Re-check' : 'How solid?'}
            </Button>)}>
          {w0.transfers_in.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-[14px] text-emerald-900 ring-1 ring-emerald-100">
              <Check className="size-5" />No move this week beats banking the transfer.
            </div>
          ) : (
            <div className="space-y-2.5">
              {d.moves.map(m => {
                const o = P(m.out), i = P(m.in)
                const conf = robust ? Math.max(count(robust.ins, m.in), count(robust.outs, m.out)) : null
                return (
                  <div key={m.in} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] border-zinc-100 bg-zinc-50/60 p-3">
                    <button onClick={() => onSelect(o)} className="col-start-1 row-start-1 flex min-w-0 items-center gap-3 text-left max-sm:min-h-11 sm:col-auto sm:row-auto">
                      <Shirt p={o} size={34} />
                      <div className="min-w-0"><div className="truncate font-medium text-rose-700">{o.name}</div>
                        <div className="truncate text-[12px] text-zinc-500"><span className="sm:hidden">Out · </span>sell {money(m.sell)} · {f1(o.xp_total)} xP</div></div>
                    </button>
                    <ArrowRight className="hidden size-4 text-zinc-400 sm:block" />
                    <button onClick={() => onSelect(i)} className="col-start-1 row-start-2 flex min-w-0 items-center gap-3 text-left max-sm:min-h-11 sm:col-auto sm:row-auto">
                      <Shirt p={i} size={34} />
                      <div className="min-w-0"><div className="truncate font-medium text-emerald-700">{i.name}</div>
                        <div className="truncate text-[12px] text-zinc-500"><span className="sm:hidden">In · </span>{money(m.buy)} · next {oppText(i.fixtures[String(gw)])}</div></div>
                    </button>
                    <div className="col-start-2 row-span-2 row-start-1 flex flex-col items-end gap-1 sm:col-auto sm:row-auto">
                      <Badge tone={m.gain >= 0 ? 'green' : 'amber'}>{signed(m.gain)} xP</Badge>
                      {conf !== null && robust && (
                        <Badge tone={conf >= 6 ? 'green' : conf >= 4 ? 'amber' : 'red'}>{conf}/{robust.runs} runs</Badge>)}
                    </div>
                  </div>
                )
              })}
              {d.moves.some(m => m.gain < 0) && (
                <p className="text-[12px] text-zinc-500">A move with negative xP on its own is there to free up money for another one in the plan.</p>)}
              {robust && (
                <p className="text-[12px] text-zinc-500">The plan was re-solved {robust.runs} times with projections varied by about ±18%. 6+ runs means a solid move; 3 or fewer is close to a coin flip. Rolled in {robust.rolls}/{robust.runs} runs.</p>)}
              {rError && <p className="text-[12px] text-rose-600">{rError}</p>}
            </div>
          )}
        </Card>

        {/* Pitch */}
        <Card title={`Best XI for GW${gw}`} subtitle={`Projected ${f1(weekPoints(d))} points · select a player for details`} padded={false}
          action={<Badge tone="violet"><Crown className="size-3" />{P(cap.id)?.name}</Badge>}>
          <div className="p-2 pt-3 sm:p-3"><Pitch xi={w0.xi} bench={w0.bench} players={d.players} gw={gw} times={captainTimes(d)} captain={cap.id} vice={vice?.id ?? w0.vice} onSelect={onSelect} /></div>
        </Card>
      </div>

      <div className="space-y-5">
        {/* Captain */}
        <Card title={<span className="flex items-center gap-2"><Crown className="size-4 text-violet-600" />Captain</span>}
          subtitle={`${settings.risk} mode · each option simulated 8,000 times`}>
          <div className="flex items-center gap-4">
            <Ring value={cap.haul_pct / 100} size={76} label={<span className="text-center leading-tight">{Math.round(cap.haul_pct)}%<br /><span className="text-[9px] font-normal text-zinc-500">10+ pts</span></span>} />
            <div className="min-w-0">
              <button onClick={() => onSelect(P(cap.id))} className="text-left text-xl font-semibold tracking-tight hover:underline max-lg:min-h-10">{cap.player}</button>
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Badge tone="violet">{f1(cap.xp)} xP</Badge><Badge>{f1(cap.owned_pct)}% owned</Badge>
                {P(cap.id)?.anytime != null && <Badge tone="blue">{Math.round((P(cap.id).anytime ?? 0) * 100)}% to score</Badge>}
              </div>
              <div className="mt-1.5 text-[12px] text-zinc-500">Vice: <b className="text-zinc-700">{vice?.player}</b> · {oppText(P(cap.id)?.fixtures[String(gw)])}</div>
            </div>
          </div>
          {safe.id !== cap.id && (
            <p className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-[12px] text-violet-900">{safe.player} has slightly higher expected points ({f1(safe.xp)}), but in {settings.risk} mode {cap.player}'s upside at lower ownership is worth more for your rank.</p>)}
          <div className="mt-4 divide-y divide-zinc-100">
            {d.captain.slice(0, 5).map((c, idx) => (
              <div key={c.id} className="grid grid-cols-[16px_minmax(0,1fr)_40px_40px_44px] items-center gap-2 py-1.5 text-[13px] max-lg:py-0 sm:grid-cols-[18px_minmax(0,1fr)_54px_54px_54px]">
                <span className="text-zinc-400 tabular">{idx + 1}</span>
                <button onClick={() => onSelect(P(c.id))} className="truncate text-left font-medium hover:underline max-lg:min-h-11">{c.player}</button>
                <span className="text-right tabular">{f1(c.xp)}</span>
                <span className="text-right tabular text-zinc-500">{Math.round(c.haul_pct)}%</span>
                <span className="text-right tabular text-zinc-500">{Math.round(c.owned_pct)}%</span>
              </div>
            ))}
            <div className="grid grid-cols-[16px_minmax(0,1fr)_40px_40px_44px] gap-2 pt-1.5 sm:grid-cols-[18px_minmax(0,1fr)_54px_54px_54px] text-[11px] text-zinc-400">
              <span /><span /><span className="text-right">xP</span><span className="text-right">haul</span><span className="text-right">owned</span>
            </div>
          </div>
        </Card>

        {/* Chips */}
        <Card title={<span className="flex items-center gap-2"><Sparkles className="size-4 text-amber-500" />Chips</span>}
          subtitle={w0.chip ? `Playing ${w0.chip} this week (planned)` : 'No chip this week'}>
          {d.chips.length === 0 ? <p className="text-[13px] text-zinc-500">No Triple Captain or Bench Boost to time in this window.</p> : (
            <div className="space-y-2">
              {d.chips.map(c => (
                <div key={c.chip} className="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 px-3 py-2.5 ring-1 ring-inset ring-zinc-100">
                  <div>
                    <div className="text-[13px] font-medium">{c.chip}</div>
                    <div className="text-[12px] text-zinc-500">{c.player_id ? `${P(c.player_id)?.name} · ` : ''}{f1(c.value)} xP{c.expires ? ` · expires GW${c.expires}` : ''}</div>
                  </div>
                  <Badge tone={c.gw === gw ? 'amber' : 'zinc'}>best GW{c.gw}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Checks */}
        {(flagged.length > 0 || d.manager.notes.length > 0 || d.meta.odds.warning) && (
          <Card title={<span className="flex items-center gap-2"><CircleAlert className="size-4 text-amber-500" />Before the deadline</span>}>
            <ul className="space-y-2 text-[13px] text-zinc-600">
              {flagged.map(p => <li key={p.id}>Check team news for <b className="text-zinc-800">{p.name}</b>: {p.flag}</li>)}
              {d.meta.odds.warning && <li className="text-rose-700">{d.meta.odds.warning}</li>}
              {d.manager.notes.map(n => <li key={n}>{n}</li>)}
            </ul>
          </Card>
        )}

        <Button className="w-full" variant={saved ? 'secondary' : 'primary'} onClick={save} disabled={saved}>
          {saved ? <><Check className="size-4" />Saved in this browser</> : <><Save className="size-4" />Save this plan</>}
        </Button>
        {saveError && <p className="text-center text-[12px] text-rose-700">Your browser wouldn't store the plan. Check that site data is allowed and try again.</p>}
      </div>
    </div>
  )
}
