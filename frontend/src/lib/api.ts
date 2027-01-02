export type Pos = 'GKP' | 'DEF' | 'MID' | 'FWD'

export interface Opp { opp: string; home: boolean; odds?: boolean }

export interface Player {
  id: number
  name: string
  full_name: string
  pos: Pos
  team: number
  team_short: string
  team_code: number
  price: number
  owned: number
  xp: Record<string, number>
  xp_next: number
  xp_total: number
  p_start: number
  avail: number
  xmins: number
  flag: string | null
  xg90: number
  xa90: number
  p_defcon: number
  anytime: number | null
  points: number
  form: number
  fixtures: Record<string, Opp[]>
  sell: number | null
}

export interface Week {
  gw: number
  transfers_in: number[]
  transfers_out: number[]
  hits: number
  free_transfers: number
  squad: number[]
  xi: number[]
  bench: number[]
  captain: number
  vice: number
  xp: number
  bank: number
  chip: string | null
}

export interface CaptainRow {
  id: number; player: string; pos: Pos; xp: number; haul_pct: number; blank_pct: number
  ceiling: number; owned_pct: number; score: number
}

export interface ChipAdvice {
  chip: string; gw: number; value: number; player_id: number | null; why: string; expires: number | null; doubles: number
}

export interface Quota { remaining?: number; used?: number; checked?: string }

export interface Dashboard {
  meta: {
    next_gw: number; gws: number[]; deadline: string | null
    odds: { used: boolean; fixtures: number; players: number; warning: string | null; quota: Quota; key: boolean; updated: number | null }
  }
  manager: {
    entry_id: number; name: string; team_name: string; rank: number | null; points: number; last_points: number | null
    bank: number; free_transfers: number; detected_bank: number; detected_free_transfers: number
    chips_available: { code: string; name: string; expires: number | null }[]
    notes: string[]; squad: number[]
  }
  players: Record<string, Player>
  plan: { weeks: Week[]; total: number; hold_total: number; gain_weighted: number }
  moves: { out: number; in: number; gain: number; sell: number; buy: number }[]
  captain: CaptainRow[]
  chips: ChipAdvice[]
  catalog: CatalogItem[]
}

export interface Settings {
  horizon: number
  decay: number
  risk: 'Protect rank' | 'Balanced' | 'Chase rank'
  max_transfers: number
  max_hits: number
  free_transfers: number | null
  bank: number | null
  wildcard_gw: number | null
  bench_boost_gw: number | null
  triple_captain_gw: number | null
  locked: number[]
  banned: number[]
  use_odds: boolean
  use_scorers: boolean
  /** transfers already made for the upcoming GW: [[outId, inId], …] (FPL hides these until the deadline) */
  made: [number, number][]
  /** the gameweek the week-specific fields (made, free_transfers, bank) were entered for */
  week_gw: number | null
}

export const DEFAULT_SETTINGS: Settings = {
  horizon: 6, decay: 0.9, risk: 'Balanced', max_transfers: 3, max_hits: 1,
  free_transfers: null, bank: null, wildcard_gw: null, bench_boost_gw: null, triple_captain_gw: null,
  locked: [], banned: [], use_odds: true, use_scorers: true, made: [], week_gw: null,
}

export interface CatalogItem { id: number; name: string; pos: Pos; team: string; price: number }

export interface Robust {
  runs: number; rolls: number
  ins: { id: number; name: string; count: number }[]
  outs: { id: number; name: string; count: number }[]
}

export interface FixturesData {
  gws: number[]
  teams: { id: number; name: string; short: string; attack: number; defence: number }[]
  cells: { team: number; gw: number; xg: number; cs: number; opps: Opp[] }[]
  odds: {
    gw: number; home: string; away: string; odds_h: number; odds_a: number; model_h: number | null; model_a: number | null
    p_home: number; p_draw: number; p_away: number; cs_h: number; cs_a: number; books: number
  }[]
  home_adv: number
}

export interface ReviewRow {
  gw: number; points: number; hits: number; rank: number; bench: number; projected: number | null; captain: string | null
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!res.ok) {
    // our API always explains itself in JSON; anything else means the request never reached it
    let msg = `The FPL Assistant server isn't responding (${res.status}). Try again in a minute.`
    try { msg = (await res.json()).detail ?? msg } catch { /* not json */ }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
  }
  return res.json() as Promise<T>
}

export const api = {
  dashboard: (entry_id: number, settings: Settings) => call<Dashboard>('dashboard', { entry_id, settings }),
  robustness: (entry_id: number, settings: Settings) => call<Robust>('robustness', { entry_id, settings }),
  wildcard: (entry_id: number, settings: Settings) =>
    call<{ gain: number; squad: number[]; xi: number[]; captain: number; names: Record<string, string> }>('wildcard', { entry_id, settings }),
  freehit: (entry_id: number, settings: Settings, gw: number) =>
    call<{ gw: number; gain: number; points: number; xi: number[]; captain: number; names: Record<string, string> }>('freehit', { entry_id, settings, gw }),
  players: (settings: Settings) => call<{ gws: number[]; players: Player[] }>('players', settings),
  fixtures: (settings: Settings) => call<FixturesData>('fixtures', settings),
  review: (entry_id: number) => call<{ rows: ReviewRow[] }>(`review/${entry_id}`),
  refresh: () => call<{ ok: boolean }>('refresh', {}),
}
