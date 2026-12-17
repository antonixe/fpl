import type { Opp } from './api'

export const f1 = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(1))
export const f2 = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(2))
export const pct = (n: number | null | undefined, digits = 0) => (n == null ? '—' : `${(n * 100).toFixed(digits)}%`)
export const signed = (n: number, d = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`
export const money = (n: number | null | undefined) => (n == null ? '—' : `£${n.toFixed(1)}m`)
export const int = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString())

export const oppText = (opps: Opp[] | undefined) =>
  !opps || opps.length === 0 ? 'Blank' : opps.map(o => `${o.opp} (${o.home ? 'H' : 'A'})`).join(', ')

export function timeUntil(iso: string | null) {
  if (!iso) return ''
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return 'deadline passed'
  const d = Math.floor(ms / 86_400_000)
  const h = Math.floor((ms % 86_400_000) / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`
}

export const deadlineText = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

// Approximate kit colours by club short name: [shirt, sleeves/trim, text]
export const KITS: Record<string, [string, string, string]> = {
  ARS: ['#EF0107', '#FFFFFF', '#FFFFFF'], AVL: ['#670E36', '#95BFE5', '#FFFFFF'], BOU: ['#DA291C', '#000000', '#FFFFFF'],
  BRE: ['#E30613', '#FFFFFF', '#FFFFFF'], BHA: ['#0057B8', '#FFFFFF', '#FFFFFF'], CHE: ['#034694', '#034694', '#FFFFFF'],
  COV: ['#59CBE8', '#FFFFFF', '#0B2341'], CRY: ['#1B458F', '#C4122E', '#FFFFFF'], EVE: ['#003399', '#003399', '#FFFFFF'],
  FUL: ['#FFFFFF', '#000000', '#000000'], HUL: ['#F5A12D', '#000000', '#000000'], IPS: ['#3A64A3', '#FFFFFF', '#FFFFFF'],
  LEE: ['#FFFFFF', '#1D428A', '#1D428A'], LIV: ['#C8102E', '#C8102E', '#FFFFFF'], MCI: ['#6CABDD', '#6CABDD', '#0B2341'],
  MUN: ['#DA291C', '#000000', '#FFFFFF'], NEW: ['#241F20', '#FFFFFF', '#FFFFFF'], NFO: ['#DD0000', '#FFFFFF', '#FFFFFF'],
  SUN: ['#EB172B', '#FFFFFF', '#FFFFFF'], TOT: ['#FFFFFF', '#132257', '#132257'], WHU: ['#7A263A', '#1BB1E7', '#FFFFFF'],
  WOL: ['#FDB913', '#231F20', '#231F20'], LEI: ['#003090', '#FDBE11', '#FFFFFF'], BUR: ['#6C1D45', '#99D6EA', '#FFFFFF'],
  SHU: ['#EE2737', '#FFFFFF', '#FFFFFF'], LUT: ['#F78F1E', '#002A5C', '#002A5C'], SOU: ['#D71920', '#FFFFFF', '#FFFFFF'],
}
export const kit = (short: string): [string, string, string] => KITS[short] ?? ['#52525B', '#A1A1AA', '#FFFFFF']

export const POS_ORDER = { GKP: 0, DEF: 1, MID: 2, FWD: 3 } as const
