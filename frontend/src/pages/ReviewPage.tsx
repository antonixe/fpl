import { useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, ErrorBox, Spinner, Stat } from '../components/ui'
import { api, type ReviewRow } from '../lib/api'
import { f1, int, signed } from '../lib/format'
import { withSavedPlans } from '../lib/plans'

export function ReviewPage({ entryId }: { entryId: number }) {
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.review(entryId).then(r => setRows(withSavedPlans(r.rows, entryId))).catch(e => setErr(e.message)) }, [entryId])
  if (err) return <ErrorBox message={err} />
  if (!rows) return <Spinner />
  const logged = rows.filter(r => r.projected != null)
  const diff = logged.reduce((s, r) => s + (r.points - (r.projected ?? 0)), 0)
  const avg = rows.reduce((s, r) => s + r.points, 0) / Math.max(1, rows.length)
  return (
    <div className="space-y-5">
      <Card>
        <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
          <Stat label="Average per GW" value={f1(avg)} />
          <Stat label="Best GW" value={Math.max(...rows.map(r => r.points))} />
          <Stat label="Hit points spent" value={rows.reduce((s, r) => s + r.hits, 0)} />
          <Stat label="Saved plans vs actual" value={logged.length ? signed(diff) : '—'} hint={logged.length ? `${logged.length} weeks logged` : 'save a plan each week'} />
        </div>
      </Card>
      <Card title="Points per gameweek" subtitle="Bars show actual points; the line shows the projection you saved">
        <div className="h-72">
          <ResponsiveContainer>
            <ComposedChart data={rows} margin={{ left: -18, right: 8 }}>
              <CartesianGrid vertical={false} stroke="#f4f4f5" />
              <XAxis dataKey="gw" tickLine={false} axisLine={false} fontSize={12} tickFormatter={g => `GW${g}`} />
              <YAxis tickLine={false} axisLine={false} fontSize={12} />
              <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e4e4e7', fontSize: 12 }} labelFormatter={g => `GW${g}`} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="points" name="Points" fill="#a1a1aa" radius={[6, 6, 0, 0]} />
              <Bar dataKey="bench" name="Bench points" fill="#e4e4e7" radius={[6, 6, 0, 0]} />
              <Line dataKey="projected" name="Saved projection" stroke="#7c3aed" strokeWidth={2} dot={{ r: 3 }} connectNulls={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card title="History" padded={false}>
        <div className="mt-3 overflow-x-auto md:mt-0">
          <table className="w-full text-[13px] max-md:[&_.text-right]:pl-2">
            <thead><tr className="border-y border-zinc-100 bg-zinc-50/70 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-2.5 max-md:pr-2">GW</th><th className="text-right">Points</th><th className="text-right">Proj<span className="max-md:hidden">ected</span></th><th className="hidden text-right md:table-cell">Hits</th>
              <th className="text-right">Bench</th><th className="px-4 text-right"><span className="max-md:hidden">Overall </span>rank</th><th className="hidden px-4 md:table-cell">Captain (saved)</th></tr></thead>
            <tbody>
              {[...rows].reverse().map(r => (
                <tr key={r.gw} className="border-b border-zinc-50">
                  <td className="px-4 py-2 max-md:pr-2">{r.gw}{r.captain && <div className="text-[11px] text-zinc-500 md:hidden">{r.captain} (C)</div>}</td>
                  <td className="text-right font-semibold tabular">{r.points}{r.hits > 0 && <span className="ml-1 text-[11px] font-normal text-rose-700 md:hidden">-{r.hits}</span>}</td>
                  <td className="text-right tabular text-zinc-500">{f1(r.projected)}</td><td className="hidden text-right tabular md:table-cell">{r.hits ? `-${r.hits}` : ''}</td>
                  <td className="text-right tabular text-zinc-500">{r.bench}</td><td className="px-4 text-right tabular">{int(r.rank)}</td>
                  <td className="hidden px-4 text-zinc-600 md:table-cell">{r.captain ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-[12px] text-zinc-500">Judge decisions by expected value, not one result: a good move can still blank. What matters is beating your projections over many weeks. Saved plans stay in this browser, so clearing its site data removes them.</p>
    </div>
  )
}
