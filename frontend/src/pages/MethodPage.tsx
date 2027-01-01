import { Activity, Brain, Calculator, Clock, Dices, LineChart, Scale, Target } from 'lucide-react'
import { Card } from '../components/ui'

const steps = [
  { icon: Target, title: 'Team strength', body: "Attack and defence ratings are fitted to every match this season, using expected goals blended 65/35 with actual goals. Recent games weigh more, and there's a home-advantage factor. Together these give each fixture's expected goals for and against." },
  { icon: Scale, title: 'Bookmaker odds', body: "Match odds (1X2 plus over/under from about 20 UK bookmakers, margin removed) are converted to team expected goals and blended 75/25 with the model. For the next gameweek, anytime-goalscorer odds set each player's share of their team's goals." },
  { icon: Activity, title: 'Player rates', body: 'Per-90 xG, xA, saves, bonus and defensive actions, with each match adjusted for its opponent. Rates are pulled toward a price-and-position baseline worth 600 minutes of data, so a three-game hot streak can\'t fool the model.' },
  { icon: Clock, title: 'Minutes', body: "Start probability comes from the last 10 matches, with recent ones weighted most. It also uses typical minutes when starting, the chance of a sub appearance, and FPL's injury and suspension flags. Injured players recover gradually in later weeks." },
  { icon: Calculator, title: 'Points', body: "Everything is scored under this season's rules: appearance, goals by position, assists, clean sheets, goals conceded, saves, defensive contribution, bonus and cards. Double gameweeks add both fixtures." },
  { icon: Brain, title: 'Transfer plan', body: 'A mixed-integer optimiser chooses transfers, XI and captain for every week at once. It uses the real rules: selling prices (you keep half the profit), 3 per club, formations, free-transfer rollover up to 5, -4 hits and chip weeks.' },
  { icon: Dices, title: 'Uncertainty', body: 'Captain options are simulated 8,000 times, so you see haul and blank chances, not just an average. The robustness check re-solves the plan with noisy projections to show which moves are solid.' },
  { icon: LineChart, title: 'Does it work?', body: "Backtested on GW6–15, using only data from before each gameweek: the model's top 30 picks averaged 4.5 points the next week. Picking by recent form averaged 3.7, and by points per game 2.9." },
]

export function MethodPage() {
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-[14px] text-zinc-600">Last week's points are mostly noise: a striker with 0.6 xG blanks about half the time. So this tool predicts the <b>process</b> (chances, minutes, opponent, the market's view) and plans over several weeks.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {steps.map((s, i) => (
          <Card key={s.title}>
            <div className="flex gap-4">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-900 text-white"><s.icon className="size-5" /></div>
              <div><div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Step {i + 1}</div>
                <h3 className="font-semibold">{s.title}</h3><p className="mt-1 text-[13px] leading-relaxed text-zinc-600">{s.body}</p></div>
            </div>
          </Card>
        ))}
      </div>
      <p className="text-[12px] text-zinc-500">Not included yet: confirmed line-ups and price-change prediction. When the model and late team news disagree, trust the team news.</p>
    </div>
  )
}
