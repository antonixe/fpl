"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useFPL } from '@/lib/use-fpl-data';
import { generateStartingXI, type DecisionContext, type StartingXIPlayer } from '@/lib/decision-model';
import { getCurrentGW, getTeamShort, getUpcomingFixtures, getStatusBadge } from '@/lib/fpl-utils';

export function ReadySquad({ context }: { context: DecisionContext }) {
  const { teams, fixtures } = useFPL();
  const lineup = useMemo(() => generateStartingXI(context), [context]);
  const gw = getCurrentGW(context.gameweeks);
  const [view, setView] = useState<'pitch' | 'list'>('pitch');
  if (!lineup) return <div className="empty-panel"><Icon name="squad" size={32} /><h2>Your squad belongs here.</h2><p>Load a complete team above to see your starting XI, captain and bench.</p></div>;
  const outfieldBench = lineup.bench.filter(p => p.player.element_type !== 1);
  const reserveKeeper = lineup.bench.find(p => p.player.element_type === 1);
  const total = lineup.starters.reduce((sum, item) => sum + item.distribution.mean, 0) + lineup.captain.distribution.mean;
  const fixtureLabel = (item: StartingXIPlayer) => {
    const matches = getUpcomingFixtures(fixtures, teams, item.player.team, gw, 5).filter(f => f.gw === gw);
    return matches.length ? matches.map(f => `${f.opponent} (${f.isHome ? 'H' : 'A'})`).join(' · ') : 'No upcoming fixture';
  };
  const changed = lineup.starters.filter(p => p.pick.position > 11);
  return <div className="squad-layout">
    <section className="surface squad-surface" aria-labelledby="xi-heading">
      <div className="section-heading"><div><span className="eyebrow">THE MATCH PLAN</span><h2 id="xi-heading">Your starting eleven<span className="formation-pill">{lineup.formation}</span></h2></div><div className="view-switch" aria-label="Squad display">{(['pitch', 'list'] as const).map(mode => <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>{mode === 'pitch' ? 'Pitch' : 'List'}</button>)}</div></div>
      {view === 'pitch' ? <div className="squad-pitch">
        <div className="pitch-markings" aria-hidden="true"><div className="penalty-area top" /><div className="pitch-half" /><div className="center-circle" /><div className="penalty-area bottom" /></div>
        {[1, 2, 3, 4].map(position => <div className="pitch-row" key={position}>{lineup.starters.filter(p => p.player.element_type === position).map(item => {
          const captain = item.player.id === lineup.captain.player.id;
          const vice = item.player.id === lineup.viceCaptain.player.id;
          const status = getStatusBadge(item.player);
          return <Link href={`/players/${item.player.id}`} className="pitch-player" key={item.player.id} aria-label={`${item.player.web_name}, ${fixtureLabel(item)}, ${item.distribution.mean.toFixed(1)} projected points${captain ? ', captain' : vice ? ', vice captain' : ''}`}>
            <div className={`player-shirt ${position === 1 ? 'keeper-shirt' : ''}`}><svg viewBox="0 0 64 64" aria-hidden="true"><path d="M21 8l-14 9 7 14 8-4v29h20V27l8 4 7-14-14-9c-5 8-17 8-22 0Z" fill="currentColor" /><path d="M26 9q6 9 12 0" fill="none" stroke="rgba(0,0,0,.2)" strokeWidth="2" /></svg><span>{getTeamShort(teams, item.player.team)}</span>{(captain || vice) && <b className="captain-marker">{captain ? 'C' : 'V'}</b>}</div>
            <strong>{item.player.web_name}{status && <span title={status.text} className="availability-marker">!</span>}</strong><small>{fixtureLabel(item)}</small><span className="pitch-points">{item.distribution.mean.toFixed(1)} <span>xPts</span></span>
          </Link>;
        })}</div>)}
      </div> : <div className="overflow-x-auto"><table className="data-table"><caption className="sr-only">Recommended starting eleven</caption><thead><tr><th>Player</th><th>Fixture</th><th className="text-right">Projected points</th></tr></thead><tbody>{lineup.starters.map(item => <tr key={item.player.id}><td><Link href={`/players/${item.player.id}`}>{item.player.web_name}</Link>{item.player.id === lineup.captain.player.id ? ' (C)' : item.player.id === lineup.viceCaptain.player.id ? ' (VC)' : ''}</td><td>{fixtureLabel(item)}</td><td className="text-right font-mono">{item.distribution.mean.toFixed(1)}</td></tr>)}</tbody></table></div>}
      <div className="bench-area"><div className="bench-title"><span className="eyebrow">ON THE BENCH</span><span>Outfield priority, left to right</span></div><div className="bench-players">{[reserveKeeper, ...outfieldBench].filter((p): p is StartingXIPlayer => !!p).map(item => <Link href={`/players/${item.player.id}`} className="bench-player" key={item.player.id}><span className="bench-number">{item.player.element_type === 1 ? 'GK' : outfieldBench.indexOf(item) + 1}</span><div><strong>{item.player.web_name}</strong><small>{getTeamShort(teams, item.player.team)} · {item.distribution.mean.toFixed(1)} xPts</small></div></Link>)}</div></div>
    </section>
    <aside className="decision-aside">
      <section className="captain-note"><span className="eyebrow">GIVE HIM THE ARMBAND</span><div className="captain-heading"><span className="armband">C</span><div><h2>{lineup.captain.player.web_name}</h2><p>{fixtureLabel(lineup.captain)}</p></div></div><p>Top captain choice from your selected XI, based on projected points and upside.</p><div className="captain-detail"><span>Projected, with captaincy</span><strong>{(lineup.captain.distribution.mean * 2).toFixed(1)} pts</strong></div><div className="captain-detail"><span>Vice-captain</span><strong>{lineup.viceCaptain.player.web_name}</strong></div></section>
      <section className="surface aside-section"><span className="eyebrow">AT A GLANCE</span><dl className="decision-facts"><div><dt>XI + captain projection</dt><dd>{total.toFixed(1)} <small>pts</small></dd></div><div><dt>Formation</dt><dd>{lineup.formation}</dd></div><div><dt>Lineup changes</dt><dd>{changed.length}</dd></div></dl><p className="subtle-copy">Projection excludes automatic substitutions and chips.</p></section>
      <section className="aside-section"><span className="eyebrow">BEFORE THE DEADLINE</span><ul className="checklist"><li><Icon name="check" size={17} /><span>{changed.length ? `Move ${changed.map(p => p.player.web_name).join(', ')} into your XI.` : 'Your starting players match the recommendation.'}</span></li><li><Icon name="check" size={17} /><span>Set {lineup.captain.player.web_name} as captain and check the bench order.</span></li><li><Icon name="info" size={17} /><span>Review team news before confirming in FPL.</span></li></ul></section>
      <p className="model-note">Suggested from your last published squad. Projections are experimental estimates; changes here are not submitted to FPL.</p>
    </aside>
  </div>;
}
