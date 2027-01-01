import { Shirt } from '../components/Pitch'
import { Badge, Card } from '../components/ui'
import type { Dashboard, Player } from '../lib/api'
import { f1, money, POS_ORDER } from '../lib/format'

export function heat(v: number) {
  // 0 → zinc, 7+ → strong green
  const t = Math.max(0, Math.min(1, v / 7))
  return `rgba(16, 185, 129, ${0.06 + t * 0.55})`
}

function GwCell({ p, gw }: { p: Player; gw: number }) {
  const v = p.xp[String(gw)] ?? 0
  const opp = p.fixtures[String(gw)] ?? []
  return (
    <div className="rounded-md px-0.5 py-1 text-center md:px-1" style={{ background: heat(v) }} title={opp.map(o => `${o.opp} (${o.home ? 'H' : 'A'})`).join(', ') || 'Blank'}>
      <div className="text-[13px] font-semibold tabular">{v === 0 ? '–' : v.toFixed(1)}</div>
      <div className="text-[10px] leading-tight text-zinc-600 md:truncate">{opp.length === 0 ? 'blank' : opp.map(o => o.home ? o.opp : o.opp.toLowerCase()).join(' + ')}</div>
    </div>
  )
}

export function SquadPage({ d, onSelect }: { d: Dashboard; onSelect: (p: Player) => void }) {
  const gws = d.meta.gws
  const rows = d.manager.squad.map(id => d.players[String(id)]).filter(Boolean)
    .sort((a, b) => POS_ORDER[a.pos] - POS_ORDER[b.pos] || b.xp_total - a.xp_total)
  const total = rows.reduce((s, p) => s + (p.sell ?? p.price), 0)
  return (
    <Card title="Your squad" subtitle={`Squad value ${money(total)} + ${money(d.manager.bank)} in the bank · projected points per gameweek`} padded={false}>
      {/* phones: one block per player, all gameweeks visible */}
      <ul className="mt-3 divide-y divide-zinc-100 border-y border-zinc-100 md:hidden">
        {rows.map(p => (
          <li key={p.id}>
            <button onClick={() => onSelect(p)} className="block w-full px-4 py-3 text-left">
              <div className="flex items-center gap-3">
                <Shirt p={p} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">{p.name}</div>
                  <div className="truncate text-[12px] text-zinc-500">{p.pos} · {p.team_short} · {money(p.sell)} · {f1(p.owned)}% owned</div>
                </div>
                <div className="text-right"><div className="text-[15px] font-semibold tabular">{f1(p.xp_total)}</div><div className="text-[11px] text-zinc-500">total xP</div></div>
              </div>
              {p.flag && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900 ring-1 ring-inset ring-amber-200">{p.flag}</p>}
              <div className="mt-2 grid gap-1" style={{ gridTemplateColumns: `repeat(${gws.length}, minmax(0, 1fr))` }}>
                {gws.map(g => <div key={g}><div className="mb-0.5 text-center text-[10px] text-zinc-500">GW{g}</div><GwCell p={p} gw={g} /></div>)}
              </div>
            </button>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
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
                  <div className="flex items-center gap-2.5"><Shirt p={p} size={28} />
                    <div><div className="font-medium">{p.name}</div><div className="text-[11px] text-zinc-500">{p.pos} · {p.team_short}</div></div></div>
                </td>
                <td className="px-2 tabular">{money(p.sell)}</td>
                <td className="px-2 tabular text-zinc-500">{f1(p.owned)}%</td>
                {gws.map(g => <td key={g} className="px-1 py-1"><GwCell p={p} gw={g} /></td>)}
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
