import clsx from 'clsx'
import { useState } from 'react'
import type { Player } from '../lib/api'
import { kit, oppText } from '../lib/format'

/** The club's real kit (FPL's own shirt images; goalkeepers get the keeper kit). Falls back to a drawn shirt offline. */
export function Shirt({ p, size = 40 }: { p: Pick<Player, 'team_short' | 'team_code' | 'pos'>; size?: number }) {
  const [failed, setFailed] = useState(false)
  if (!failed && p.team_code) {
    const res = size > 44 ? 110 : 66
    const src = `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${p.team_code}${p.pos === 'GKP' ? '_1' : ''}-${res}.webp`
    return (
      <img src={src} width={size} height={size} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)}
        className="object-contain drop-shadow-[0_2px_2px_rgba(0,0,0,0.25)]" style={{ width: size, height: size }} />
    )
  }
  return <DrawnShirt team={p.team_short} size={size} />
}

function DrawnShirt({ team, size }: { team: string; size: number }) {
  const [body, trim] = kit(team)
  const stroke = body.toUpperCase() === '#FFFFFF' ? '#d4d4d8' : 'rgba(0,0,0,0.15)'
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden>
      <path d="M13 4 L8 6 L2 13 L7 18 L10 15 L10 36 L30 36 L30 15 L33 18 L38 13 L32 6 L27 4 Q20 9 13 4 Z"
        fill={body} stroke={stroke} strokeWidth="1" />
      <path d="M2 13 L7 18 L10 15 L8 6 Z M38 13 L33 18 L30 15 L32 6 Z" fill={trim} opacity="0.9" />
      <path d="M15.5 5 Q20 8.5 24.5 5" fill="none" stroke={trim} strokeWidth="1.6" />
    </svg>
  )
}

function Slot({ p, gw, times = 2, captain, vice, onClick, bench }: {
  p: Player; gw: number; times?: number; captain?: boolean; vice?: boolean; onClick?: (p: Player) => void; bench?: boolean
}) {
  const xp = p.xp[String(gw)] ?? 0
  return (
    <button type="button" onClick={() => onClick?.(p)}
      className="group relative flex w-full min-w-0 max-w-[92px] flex-col items-center gap-0.5 rounded-xl py-1 transition sm:p-1 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
      <div className="relative">
        <Shirt p={p} size={bench ? 40 : 50} />
        {captain && <span className="absolute -right-1.5 -top-1 grid size-5 place-items-center rounded-full bg-violet-600 text-[10px] font-bold text-white ring-2 ring-white">C</span>}
        {vice && <span className="absolute -right-1.5 -top-1 grid size-5 place-items-center rounded-full bg-zinc-800 text-[10px] font-bold text-white ring-2 ring-white">V</span>}
        {p.flag && <span className="absolute -left-1.5 -top-1 grid size-5 place-items-center rounded-full bg-amber-400 text-[11px] font-bold text-amber-950 ring-2 ring-white" title={p.flag}>!</span>}
      </div>
      <div className={clsx('w-full truncate rounded-t-md px-0.5 text-center text-[10px] font-semibold sm:px-1 sm:text-[11px]', bench ? 'bg-zinc-800 text-white' : 'bg-white text-zinc-900')}>{p.name}</div>
      <div className="-mt-0.5 flex w-full items-center justify-between rounded-b-md bg-zinc-900/85 px-1 text-[10px] text-white sm:px-1.5">
        <span className="truncate opacity-80">{oppText(p.fixtures[String(gw)]).replace(/ \((H|A)\)/g, (_m, h) => (h === 'H' ? '' : ' (a)'))}</span>
        <span className="tabular font-semibold">{(captain ? xp * times : xp).toFixed(1)}</span>
      </div>
    </button>
  )
}

export function Pitch({ xi, bench, players, gw, times, captain, vice, onSelect }: {
  xi: number[]; bench: number[]; players: Record<string, Player>; gw: number; times?: number; captain: number; vice: number
  onSelect?: (p: Player) => void
}) {
  const get = (id: number) => players[String(id)]
  const rows = (['GKP', 'DEF', 'MID', 'FWD'] as const).map(pos => xi.map(get).filter(p => p && p.pos === pos))
  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-zinc-200">
      <div className="pitch relative px-1 py-5 sm:px-2">
        <div className="pointer-events-none absolute inset-x-6 top-1/2 h-px bg-white/25" />
        <div className="pointer-events-none absolute left-1/2 top-1/2 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/25" />
        <div className="pointer-events-none absolute left-1/2 top-0 h-12 w-48 -translate-x-1/2 border-x border-b border-white/25" />
        <div className="relative flex flex-col gap-4">
          {rows.map((row, i) => (
            <div key={i} className="flex justify-center gap-1 sm:gap-3">
              {row.map(p => <Slot key={p.id} p={p} gw={gw} times={times} captain={p.id === captain} vice={p.id === vice} onClick={onSelect} />)}
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-center gap-1 bg-zinc-100 px-1 py-3 sm:gap-3 sm:px-2">
        {bench.map((id, i) => {
          const p = get(id)
          return p ? (
            <div key={id} className="flex w-full min-w-0 max-w-[92px] flex-col items-center">
              <span className="mb-0.5 text-[10px] font-medium text-zinc-500">{i === 0 ? 'GK' : `Sub ${i}`}</span>
              <Slot p={p} gw={gw} bench onClick={onSelect} />
            </div>
          ) : null
        })}
      </div>
    </div>
  )
}
