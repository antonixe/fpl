import type { Dashboard, Player } from './api'
import { captainTimes, kit, oppText, weekPoints } from './format'

const W = 1080
const PAD = 48
const FONT = 'Inter, -apple-system, system-ui, "Segoe UI", Roboto, sans-serif'
const SHIRT = 'M13 4 L8 6 L2 13 L7 18 L10 15 L10 36 L30 36 L30 15 L33 18 L38 13 L32 6 L27 4 Q20 9 13 4 Z'
const SLEEVES = 'M2 13 L7 18 L10 15 L8 6 Z M38 13 L33 18 L30 15 L32 6 Z'

type Ctx = CanvasRenderingContext2D
type Align = 'left' | 'center' | 'right'

/** Draw text, shrinking it a little and then cutting it short if it's wider than `max`. Returns the width drawn. */
function text(c: Ctx, s: string, x: number, y: number, size: number, color: string, max = W, { weight = 400, align = 'left' as Align, min = 0.8 } = {}) {
  const font = (px: number) => { c.font = `${weight} ${px}px ${FONT}` }
  font(size)
  if (c.measureText(s).width > max) font(size * Math.max(min, max / c.measureText(s).width))
  if (c.measureText(s).width > max) {
    const chars = [...s]
    while (chars.length > 1 && c.measureText(`${chars.join('')}…`).width > max) chars.pop()
    s = `${chars.join('').trimEnd()}…`
  }
  c.fillStyle = color; c.textAlign = align
  c.fillText(s, x, y)
  return c.measureText(s).width
}

function box(c: Ctx, x: number, y: number, w: number, h: number, r: number | number[], color: string) {
  c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = color; c.fill()
}

/** The app's own drawn kit: FPL doesn't allow its shirt pictures to be copied into an image. */
function shirt(c: Ctx, p: Player, x: number, y: number, size: number) {
  const [body, trim] = kit(p.team_short)
  c.save()
  c.translate(x, y); c.scale(size / 40, size / 40)
  const shape = new Path2D(SHIRT)
  c.fillStyle = body; c.fill(shape)
  c.fillStyle = trim; c.fill(new Path2D(SLEEVES))
  c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 0.8; c.stroke(shape)
  c.strokeStyle = trim; c.lineWidth = 1.6; c.stroke(new Path2D('M15.5 5 Q20 8.5 24.5 5'))
  c.restore()
}

/** One player: shirt, name, opponent and expected points. `cx` is the middle, `y` the top. */
function slot(c: Ctx, p: Player, gw: number, cx: number, y: number, mark?: 'C' | 'V', times = 1) {
  const w = 184, s = 84, x = cx - w / 2
  shirt(c, p, cx - s / 2, y, s)
  if (mark) {
    c.beginPath(); c.arc(cx + 42, y + 14, 19, 0, 7); c.fillStyle = mark === 'C' ? '#7c3aed' : '#27272a'; c.fill()
    c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke()
    text(c, mark, cx + 42, y + 22, 23, '#fff', 40, { weight: 700, align: 'center' })
  }
  box(c, x, y + s + 2, w, 34, [9, 9, 0, 0], '#ffffff')
  text(c, p.name, cx, y + s + 27, 23, '#18181b', w - 14, { weight: 600, align: 'center' })
  box(c, x, y + s + 36, w, 31, [0, 0, 9, 9], 'rgba(9,9,11,0.85)')
  const pts = text(c, ((p.xp[String(gw)] ?? 0) * times).toFixed(1), x + w - 11, y + s + 58, 20, '#fff', 60, { weight: 700, align: 'right' })
  // two matches need the shorter style to fit: "MUN WHU(a)"
  const opps = p.fixtures[String(gw)] ?? []
  text(c, opps.length > 1 ? opps.map(o => (o.home ? o.opp : `${o.opp}(a)`)).join(' ') : oppText(opps), x + 11, y + s + 58, 19, '#d4d4d8', w - pts - 28, { min: 0.7 })
}

/** A picture of this gameweek's plan, for group chats: transfers, line-up, captain and bench. */
export async function planImage(d: Dashboard, made: number[][], showTeam: boolean): Promise<Blob> {
  const week = d.plan.weeks[0]
  const gw = d.meta.next_gw
  const P = (id: number) => d.players[String(id)]
  const captain = d.captain[0].id, vice = d.captain[1]?.id ?? week.vice
  const moves = [...made.map(([o, i]) => [P(o), P(i)]), ...d.moves.map(m => [P(m.out), P(m.in)])].filter(([o, i]) => o && i)

  const cols = moves.length > 3 ? 2 : 1
  const lines = Math.max(1, Math.ceil(moves.length / cols))
  const rowH = 62, head = 206, pitchH = 748, benchH = 224
  const movesH = 56 + lines * rowH + 22
  const H = head + movesH + pitchH + benchH + 76

  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const c = canvas.getContext('2d')
  if (!c) throw new Error('no canvas')
  const bg = c.createLinearGradient(0, 0, 0, H)
  bg.addColorStop(0, '#064e3b'); bg.addColorStop(0.35, '#0b1f1a'); bg.addColorStop(1, '#09090b')
  c.fillStyle = bg; c.fillRect(0, 0, W, H)

  // heading
  const wide = W - 2 * PAD - 250
  text(c, showTeam ? d.manager.team_name : 'FPL Assistant', PAD, 72, 30, '#6ee7b7', wide, { weight: 600 })
  const t = text(c, `GW${gw} plan`, PAD, 142, 68, '#fff', wide, { weight: 700 })
  if (week.chip) {
    c.font = `600 26px ${FONT}`
    const w = c.measureText(week.chip).width + 36
    box(c, PAD + t + 24, 98, w, 46, 23, '#fbbf24')
    text(c, week.chip, PAD + t + 42, 130, 26, '#451a03', w, { weight: 600 })
  }
  text(c, `Captain ${P(captain).name}${P(vice) ? `  ·  Vice ${P(vice).name}` : ''}`, PAD, 186, 26, '#d4d4d8', wide + 40)
  text(c, weekPoints(d).toFixed(1), W - PAD, 134, 84, '#fff', 260, { weight: 700, align: 'right' })
  text(c, 'projected points', W - PAD, 172, 24, '#a1a1aa', 260, { align: 'right' })

  // transfers
  let y = head + 20
  text(c, 'TRANSFERS', PAD, y + 20, 22, '#6ee7b7', 300, { weight: 700 })
  if (week.hits || !made.length) text(c, week.hits ? `-${4 * week.hits} point hit` : 'no hit', W - PAD, y + 20, 22, week.hits ? '#fda4af' : '#a1a1aa', 300, { align: 'right' })
  y += 36
  if (!moves.length) {
    box(c, PAD, y, W - 2 * PAD, rowH - 8, 14, 'rgba(255,255,255,0.08)')
    text(c, 'None: saving the transfer for next week', PAD + 22, y + 36, 26, '#fff', W - 2 * PAD - 44, { weight: 500 })
  }
  moves.forEach(([o, i], n) => {
    const gap = 14, w = (W - 2 * PAD - gap * (cols - 1)) / cols
    const x = PAD + (n % cols) * (w + gap), top = y + Math.floor(n / cols) * rowH
    const half = (w - 56) / 2, s = 40, name = half - s - 30, size = cols > 1 ? 23 : 27
    box(c, x, top, w, rowH - 8, 14, 'rgba(255,255,255,0.08)')
    shirt(c, o, x + 14, top + 7, s)
    text(c, o.name, x + s + 26, top + 36, size, '#fda4af', name, { weight: 600 })
    text(c, '→', x + w / 2, top + 37, 30, '#a1a1aa', 50, { align: 'center' })
    shirt(c, i, x + half + 56, top + 7, s)
    text(c, i.name, x + half + 56 + s + 12, top + 36, size, '#6ee7b7', name, { weight: 600 })
  })

  // pitch
  y = head + movesH
  const grass = c.createLinearGradient(0, y, 0, y + pitchH)
  grass.addColorStop(0, '#15803d'); grass.addColorStop(1, '#166534')
  c.fillStyle = grass; c.fillRect(0, y, W, pitchH)
  c.fillStyle = 'rgba(255,255,255,0.045)'
  for (let k = 0; k < 8; k += 2) c.fillRect(0, y + (k * pitchH) / 8, W, pitchH / 8)
  c.save()
  c.beginPath(); c.rect(0, y, W, pitchH); c.clip()
  c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 3
  c.strokeRect(W / 2 - 220, y - 10, 440, 130)
  c.beginPath(); c.moveTo(0, y + pitchH / 2); c.lineTo(W, y + pitchH / 2); c.stroke()
  c.beginPath(); c.arc(W / 2, y + pitchH / 2, 105, 0, 7); c.stroke()
  c.restore()
  const lineup = week.xi.map(P).filter(Boolean)
  ;(['GKP', 'DEF', 'MID', 'FWD'] as const).forEach((pos, r) => {
    const row = lineup.filter(p => p.pos === pos)
    row.forEach((p, k) => slot(c, p, gw, W / 2 + (k - (row.length - 1) / 2) * 204, y + 20 + r * 181,
      p.id === captain ? 'C' : p.id === vice ? 'V' : undefined,
      p.id === captain ? captainTimes(d) : 1))
  })

  // bench
  y += pitchH
  week.bench.map(P).filter(Boolean).forEach((p, k, all) => {
    const cx = W / 2 + (k - (all.length - 1) / 2) * 236
    text(c, k === 0 ? 'GK' : `Sub ${k}`, cx, y + 32, 20, '#a1a1aa', 100, { weight: 600, align: 'center' })
    slot(c, p, gw, cx, y + 42)
  })

  // where it came from
  text(c, 'Made with FPL Assistant', PAD, H - 32, 24, '#a1a1aa', 500)
  text(c, location.host, W - PAD, H - 32, 24, '#6ee7b7', 500, { weight: 600, align: 'right' })

  return new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('no image'))), 'image/png'))
}
