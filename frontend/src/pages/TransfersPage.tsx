import clsx from 'clsx'
import { ArrowRight, Crown, Repeat } from 'lucide-react'
import { Bar as RBar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Card, Stat } from '../components/ui'
import type { Dashboard, Player } from '../lib/api'
import { f1, money, POS_ORDER, signed } from '../lib/format'

export function TransfersPage({ d, onSelect }: { d: Dashboard; onSelect: (p: Player) => void }) {
  const P = (id: number) => d.players[String(id)]
  // pair sells with buys of the same position (FPL transfers are like-for-like)
  const pairs = (outs: number[], ins: number[]) => {
    const key = (id: number) => POS_ORDER[P(id)?.pos ?? 'MID'] * 1e4 - (P(id)?.price ?? 0)
    const o = [...outs].sort((a, b) => key(a) - key(b)), i = [...ins].sort((a, b) => key(a) - key(b))
    return o.map((x, k) => [x, i[k]] as const)
  }
  const chart = d.plan.weeks.map(w => ({ gw: `GW${w.gw}`, plan: Number(w.xp.toFixed(1)) }))
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card title="Projected points per gameweek" subtitle="Following the plan">
          <div className="h-56">
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ left: -18, right: 8 }}>
                <CartesianGrid vertical={false} stroke="#f4f4f5" />
                <XAxis dataKey="gw" tickLine={false} axisLine={false} fontSize={12} />
                <YAxis tickLine={false} axisLine={false} fontSize={12} />
                <Tooltip cursor={{ fill: '#f4f4f5' }} contentStyle={{ borderRadius: 12, border: '1px solid #e4e4e7', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <RBar dataKey="plan" name="Planned xP" fill="#10b981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Plan vs. doing nothing">
          <div className="grid grid-cols-2 gap-4">
            <Stat label="With the plan" value={f1(d.plan.total)} hint={`${d.meta.gws.length} gameweeks`} />
            <Stat label="No transfers" value={f1(d.plan.hold_total)} />
            <Stat label="Gain" value={<span className="text-emerald-600">{signed(d.plan.total - d.plan.hold_total)}</span>} />
            <Stat label="Weighted gain" value={signed(d.plan.gain_weighted)} hint="later weeks count less" />
          </div>
          <p className="mt-4 text-[12px] text-zinc-500">Only this week's moves need acting on. Later weeks show the direction of travel and will change as news comes in.</p>
        </Card>
      </div>

      <div className="relative space-y-3 before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-zinc-200">
        {d.plan.weeks.map((w, idx) => (
          <div key={w.gw} className="relative flex gap-3 sm:gap-4">
            <div className={clsx('z-10 grid size-10 shrink-0 place-items-center rounded-full text-[12px] font-semibold ring-4 ring-zinc-50',
              idx === 0 ? 'bg-zinc-900 text-white' : 'bg-white text-zinc-700 ring-1')}>{w.gw}</div>
            <Card className="min-w-0 flex-1" padded={false}>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-semibold">GW{w.gw}</span>
                  {idx === 0 && <Badge tone="green">this week</Badge>}
                  {w.chip && <Badge tone="amber">{w.chip}</Badge>}
                  <Badge>{w.free_transfers} FT</Badge>
                  {w.hits > 0 && <Badge tone="red">-{w.hits * 4} hit</Badge>}
                </div>
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 text-[13px] sm:w-auto sm:flex-1">
                  {w.transfers_in.length === 0 ? (
                    <span className="flex items-center gap-1.5 text-zinc-500"><Repeat className="size-3.5" />Roll transfer</span>
                  ) : pairs(w.transfers_out, w.transfers_in).map(([o, i]) => (
                    <span key={o} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-zinc-50 px-2 py-1 ring-1 max-lg:px-3 max-lg:py-0 ring-inset ring-zinc-100">
                      <button onClick={() => onSelect(P(o))} className="truncate text-rose-700 hover:underline max-lg:min-h-11 max-lg:min-w-9">{P(o)?.name}</button>
                      <ArrowRight className="size-3 shrink-0 text-zinc-400" />
                      <button onClick={() => onSelect(P(i))} className="truncate text-emerald-700 hover:underline max-lg:min-h-11 max-lg:min-w-9">{P(i)?.name}</button>
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-zinc-600">
                  <span className="flex items-center gap-1"><Crown className="size-3.5 text-violet-600" />{P(w.captain)?.name}</span>
                  <span className="tabular"><b className="text-zinc-900">{f1(w.xp)}</b> xP</span>
                  <span className="tabular text-zinc-500">{money(w.bank)} left</span>
                </div>
              </div>
            </Card>
          </div>
        ))}
      </div>
    </div>
  )
}
