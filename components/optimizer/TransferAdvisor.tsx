"use client";

import { useMemo } from 'react';
import Link from 'next/link';
import { useFPL } from '@/lib/use-fpl-data';
import { generateDecisionRecommendations, type DecisionContext } from '@/lib/decision-model';
import { getPositionLabel, getTeamShort, formatPrice } from '@/lib/fpl-utils';
import { FPLEntry, FPLPick } from '@/types/fpl';
import { EmptyState } from '@/components/ErrorState';
import { Icon } from '@/components/Icon';
import TeamIdInput from '@/components/optimizer/TeamIdInput';

interface Props {
  teamIdInput: string; setTeamIdInput: (val: string) => void;
  entryLoading: boolean; entryError: string | null; entry: FPLEntry | null;
  picks: FPLPick[]; bank: number; freeTransfers: number; fetchTeamData: () => void;
  embedded?: boolean; context?: DecisionContext;
}
export default function TransferAdvisor(props: Props) {
  const data = useFPL();
  const context = useMemo(() => props.context || ({
    ...data, picks: props.picks, bank: props.bank, freeTransfers: props.freeTransfers, entry: props.entry,
  }), [props.context, data, props.picks, props.bank, props.freeTransfers, props.entry]);
  const recommendations = useMemo(() => generateDecisionRecommendations(context), [context]);
  return <div>
    {!props.embedded && <div className="mb-6"><TeamIdInput {...props} onLoad={props.fetchTeamData} /></div>}
    {!props.picks.length ? <EmptyState title="Load your team to find your next move" message="Your squad and bank balance help us find relevant transfer options." /> : <div className="squad-layout">
      <section className="surface"><div className="section-heading"><div><span className="eyebrow">MAKE YOUR NEXT MOVE COUNT</span><h2>Transfer shortlist</h2></div><span className="soft-badge">{recommendations.length} options</span></div>
        <p className="section-description">Compare each move before committing. These suggestions have not been validated as a combined transfer plan.</p>
        {recommendations.length ? <div className="transfer-list">{recommendations.map((rec, index) => <article className="transfer-option" key={`${rec.playerOut.id}-${rec.playerIn.id}`}>
          <div className="transfer-option-heading"><span className="eyebrow">OPTION {String(index + 1).padStart(2, '0')}</span><span className={`soft-badge ${rec.hitCost ? 'warm-badge' : ''}`}>{rec.hitCost ? `${rec.hitCost}-point hit assumed` : 'Free transfer assumed'}</span></div>
          <div className="transfer-pair"><div><span className="transfer-direction">TRANSFER OUT</span><Link href={`/players/${rec.playerOut.id}`}>{rec.playerOut.web_name}</Link><small>{getTeamShort(context.teams, rec.playerOut.team)} · {getPositionLabel(rec.playerOut.element_type)} · {formatPrice(rec.playerOut.now_cost)}m</small></div><span className="transfer-arrow"><Icon name="arrow" /></span><div><span className="transfer-direction in">TRANSFER IN</span><Link href={`/players/${rec.playerIn.id}`}>{rec.playerIn.web_name}</Link><small>{getTeamShort(context.teams, rec.playerIn.team)} · {getPositionLabel(rec.playerIn.element_type)} · {formatPrice(rec.playerIn.now_cost)}m</small></div><div className="transfer-gain"><strong>{rec.expectedGain >= 0 ? '+' : ''}{rec.expectedGain.toFixed(1)}</strong><small>projected points</small></div></div>
          <p className="transfer-reason">{rec.reason.replace('posterior', 'projection').replace('positive rank leverage', 'lower ownership with upside')}</p>
          <details className="reason-details"><summary>See the comparison</summary><div className="comparison-grid"><div><span>Current player</span><strong>{rec.distributionOut.mean.toFixed(1)} xPts</strong></div><div><span>Replacement</span><strong>{rec.distributionIn.mean.toFixed(1)} xPts</strong></div><div><span>Gain after assumed hit</span><strong>{(rec.expectedGain - rec.hitCost).toFixed(1)} pts</strong></div></div><p className="subtle-copy">Player prices shown are buying prices. Selling values and remaining transfers are estimated from public data.</p></details>
        </article>)}</div> : <div className="empty-panel"><Icon name="check" size={30} /><h3>No clear move right now.</h3><p>The current model found no qualifying transfer. Review fixtures and team news before deciding to roll.</p></div>}
      </section>
      <aside className="decision-aside"><section className="captain-note"><span className="eyebrow">ROOM TO MANOEUVRE</span><h2>{formatPrice(props.bank)}m in the bank</h2><p>{props.freeTransfers} estimated free transfer{props.freeTransfers !== 1 ? 's' : ''}. Check your current balance in FPL before making a move.</p></section><section className="aside-section"><h3>Look beyond one week.</h3><p className="subtle-copy">A small projected gain is rarely the whole story. Check minutes, the fixture run and how much flexibility the transfer leaves you.</p><Link href="/fixtures" className="text-link">Explore the fixtures <Icon name="arrow" size={16} /></Link></section><p className="model-note">These are experimental model estimates. The shortlist keeps your budget, position and existing club counts in mind, but several moves together need a fresh budget check.</p></aside>
    </div>}
  </div>;
}
