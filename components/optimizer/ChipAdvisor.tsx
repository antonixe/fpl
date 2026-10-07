"use client";

import { useMemo } from 'react';
import { useFPL } from '@/lib/use-fpl-data';
import { generateAdvancedChipRecommendations, type DecisionContext } from '@/lib/decision-model';
import { getCurrentGW } from '@/lib/fpl-utils';
import { FPLEntry, FPLPick } from '@/types/fpl';
import { EmptyState } from '@/components/ErrorState';
import TeamIdInput from '@/components/optimizer/TeamIdInput';
import { Icon } from '@/components/Icon';

interface Props {
  teamIdInput: string; setTeamIdInput: (val: string) => void; entryLoading: boolean;
  entryError: string | null; entry: FPLEntry | null; picks: FPLPick[]; bank: number;
  chipsPlayed: { name: string; event: number }[]; fetchTeamData: () => void;
  embedded?: boolean; context?: DecisionContext;
}
const descriptions = {
  bboost: 'Bring your bench into play.',
  '3xc': 'Make your captain count three times.',
  freehit: 'Build for a single gameweek.',
  wildcard: 'Reset your squad for the weeks ahead.',
};
export default function ChipAdvisor(props: Props) {
  const data = useFPL();
  const context = useMemo(() => props.context || ({ ...data, picks: props.picks, bank: props.bank, freeTransfers: 1, entry: props.entry }), [props.context, data, props.picks, props.bank, props.entry]);
  const recommendations = useMemo(() => generateAdvancedChipRecommendations(context, props.chipsPlayed), [context, props.chipsPlayed]);
  const currentGW = getCurrentGW(context.gameweeks);
  const horizon = Math.max(1, Math.min(8, 39 - currentGW));
  return <div>
    {!props.embedded && <div className="mb-6"><TeamIdInput {...props} onLoad={props.fetchTeamData} /></div>}
    {!props.picks.length ? <EmptyState title="Load your team to plan your chips" message="Compare opportunities against your squad and published chip history." /> : <div className="squad-layout">
      <section className="surface"><div className="section-heading"><div><span className="eyebrow">TIMING IS EVERYTHING</span><h2>Make each chip count.</h2></div><span className="soft-badge">{horizon}-week outlook</span></div><p className="section-description">A window into the next few weeks. Compare timing signals, then check availability and team news in FPL.</p>
        <div className="chip-ledger">{recommendations.map((rec, index) => <article className="chip-row" key={rec.chip}>
          <div className="chip-row-title"><span className={`chip-symbol chip-symbol-${index}`}><Icon name="chip" size={24} /></span><div><h3>{rec.label}</h3><p>{descriptions[rec.chip]}</p></div><span className="soft-badge">{rec.available ? 'Check availability' : 'Recorded as used'}</span></div>
          {rec.available ? <>
            <div className="chip-window"><div><span className="eyebrow">MODEL'S PREFERRED WINDOW</span><strong>{rec.bestGW && rec.bestValue > 0 ? `Gameweek ${rec.bestGW}` : 'No clear timing signal'}</strong><p>{rec.bestValue <= 0 ? 'Keep the chip in reserve for now' : rec.bestGW === currentGW ? 'Review for this gameweek' : 'Keep this on your radar'}</p></div><div className="week-track" aria-label="Preferred gameweek within forecast horizon">{Array.from({ length: horizon }, (_, i) => currentGW + i).map(gw => <span key={gw} className={gw === rec.bestGW && rec.bestValue > 0 ? 'selected' : ''}><small>{gw === currentGW ? 'NOW' : 'GW'}</small><b>{gw}</b>{gw === rec.bestGW && rec.bestValue > 0 && <span className="sr-only">Preferred</span>}</span>)}</div></div>
            <details className="reason-details"><summary>Why this window?</summary><ul className="chip-evidence">{rec.evidence.map(reason => <li key={reason}>{reason.replace('posterior', 'projection')}</li>)}</ul><div className="comparison-grid"><div><span>Current timing score</span><strong>{rec.currentValue.toFixed(1)}</strong></div><div><span>Best timing score</span><strong>{rec.bestValue.toFixed(1)}</strong></div></div><p className="subtle-copy">Scores are heuristic signals for this chip, not expected extra points or a calibrated confidence percentage. Compare within a chip only.</p></details>
          </> : <p className="chip-used-copy">Your published history includes this chip in the period used by the model. Confirm the current season’s allowance in FPL.</p>}
        </article>)}</div>
      </section>
      <aside className="decision-aside"><section className="captain-note"><span className="eyebrow">THE LONG GAME</span><h2>Keep your options open.</h2><p>Use this outlook to shortlist a window. A fixture change or one injury can shift the decision.</p></section><section className="surface aside-section"><span className="eyebrow">YOUR CHIP HISTORY</span>{props.chipsPlayed.length ? <ol className="chip-history">{props.chipsPlayed.map((chip, i) => <li key={i}><span>GW{chip.event}</span><strong>{({ bboost: 'Bench Boost', '3xc': 'Triple Captain', freehit: 'Free Hit', wildcard: 'Wildcard' } as Record<string, string>)[chip.name] || chip.name}</strong></li>)}</ol> : <p className="subtle-copy mt-4">No chip usage returned by the public history endpoint.</p>}</section><section className="aside-section"><h3>What to check</h3><ul className="checklist"><li><Icon name="calendar" size={18} /><span>Confirmed double and blank fixtures.</span></li><li><Icon name="squad" size={18} /><span>Starting chances across all 15 players.</span></li><li><Icon name="info" size={18} /><span>Chip availability in your FPL account.</span></li></ul></section><p className="model-note">Free Hit and Wildcard use squad weakness signals, not a full replacement-squad simulation. Future transfers are not included.</p></aside>
    </div>}
  </div>;
}
