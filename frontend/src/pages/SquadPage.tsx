import { Shirt } from '../components/Pitch'
import { Badge, Card } from '../components/ui'
import type { Dashboard, Player } from '../lib/api'
import { f1, money, POS_ORDER } from '../lib/format'

export function heat(v: number) {
  // 0 → zinc, 7+ → strong green
  const t = Math.max(0, Math.min(1, v / 7))
  return `rgba(16, 185, 129, ${0.06 + t * 0.55})`
}

export function SquadPage({ d, onSelect }: { d: Dashboard; onSelect: (p: Player) => void }) {
  const gws = d.meta.gws
  const rows = d.manager.squad.map(id => d.players[String(id)]).filter(Boolean)
    .sort((a, b) => POS_ORDER[a.pos] - POS_ORDER[b.pos] || b.xp_total - a.xp_total)
  const total = rows.reduce((s, p) => s + (p.sell ?? p.price), 0)
  return (
    <Card title="Your squad" subtitle={`Squad value ${money(total)} + ${money(d.manager.bank)} in the bank · projected points per gameweek`} padded={false}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead>
            <tr className="border-y border-zinc-100 bg-zinc-50/70 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-2.5">Player</th><th className="px-2">Sell</th><th className="px-2">Owned</th>
              {gws.map(g => <th key={g} className="px-1 text-center">GW{g}</th>)}
              <th className="px-3 text-right">Total</th><th className="px-4">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(p => (
              <tr key={p.id} onClick={() => onSelect(p)} className="cursor-pointer border-b border-zinc-50 hover:bg-zinc-50">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-2.5"><Shirt team={p.team_short} size={28} />
                    <div><div className="font-medium">{p.name}</div><div className="text-[11px] text-zinc-500">{p.pos} · {p.team_short}</div></div></div>
                </td>
                <td className="px-2 tabular">{money(p.sell)}</td>
                <td className="px-2 tabular text-zinc-500">{f1(p.owned)}%</td>
                {gws.map(g => {
                  const v = p.xp[String(g)] ?? 0
                  const opp = p.fixtures[String(g)] ?? []
                  return (
                    <td key={g} className="px-1 py-1">
                      <div className="rounded-md px-1 py-1 text-center" style={{ background: heat(v) }} title={opp.map(o => `${o.opp} (${o.home ? 'H' : 'A'})`).join(', ') || 'Blank'}>
                        <div className="text-[13px] font-semibold tabular">{v === 0 ? '–' : v.toFixed(1)}</div>
                        <div className="truncate text-[10px] text-zinc-600">{opp.length === 0 ? 'blank' : opp.map(o => o.home ? o.opp : o.opp.toLowerCase()).join(' + ')}</div>
                      </div>
                    </td>
                  )
                })}
                <td className="px-3 text-right font-semibold tabular">{f1(p.xp_total)}</td>
                <td className="px-4">{p.flag ? <Badge tone="amber">{p.flag.length > 28 ? p.flag.slice(0, 28) + '…' : p.flag}</Badge> : <Badge tone="green">OK</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-3 text-[12px] text-zinc-500">Uppercase = home, lowercase = away. Double gameweeks add both fixtures together.</p>
    </Card>
  )
}
