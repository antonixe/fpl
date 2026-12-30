import type { Dashboard, ReviewRow } from './api'

/** A plan saved with "Save this plan". Kept in this browser only, one per gameweek (the latest wins). */
export interface SavedPlan {
  gw: number
  xp: number
  captain: string
  transfers_in: string[]
  transfers_out: string[]
  hits: number
  xi: string[]
  saved_at: string
}

const key = (entryId: number) => `fpl.plans.${entryId}`

export function loadPlans(entryId: number): Record<string, SavedPlan> {
  try { return JSON.parse(localStorage.getItem(key(entryId)) ?? '{}') ?? {} } catch { return {} }
}

/** Throws if the browser refuses to store it (e.g. storage is blocked or full). */
export function savePlan(d: Dashboard) {
  const w = d.plan.weeks[0]
  const name = (id: number) => d.players[String(id)].name
  const plan: SavedPlan = {
    gw: d.meta.next_gw, xp: w.xp, captain: d.captain[0].player,
    transfers_in: w.transfers_in.map(name), transfers_out: w.transfers_out.map(name),
    hits: w.hits, xi: w.xi.map(name), saved_at: new Date().toISOString(),
  }
  localStorage.setItem(key(d.manager.entry_id), JSON.stringify({ ...loadPlans(d.manager.entry_id), [plan.gw]: plan }))
}

/** Adds this browser's saved projections and captains to the history from the server. */
export function withSavedPlans(rows: ReviewRow[], entryId: number): ReviewRow[] {
  const plans = loadPlans(entryId)
  return rows.map(r => {
    const p = plans[r.gw]
    return p ? { ...r, projected: p.xp, captain: p.captain } : r
  })
}
