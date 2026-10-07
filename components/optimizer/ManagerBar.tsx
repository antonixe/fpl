"use client";

import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { useTeamData } from '@/lib/use-team-data';
import { formatPrice } from '@/lib/fpl-utils';

export function ManagerBar({ team }: { team: ReturnType<typeof useTeamData> }) {
  const [editing, setEditing] = useState(false);
  return <section className="manager-bar" aria-label="Your FPL team">
    <div className="manager-identity"><span className="manager-avatar"><Icon name="squad" size={22} /></span><div><span className="eyebrow">YOUR TEAM</span><h2>{team.entry?.name || (team.entryLoading ? 'Finding your team…' : 'Connect your team')}</h2><p>{team.entry ? `Last published squad · GW${team.entry.current_event}` : `FPL ID ${team.teamIdInput || '7234731'}`}</p></div></div>
    {team.entry && <dl className="manager-stats"><div><dt>Overall rank</dt><dd>{team.entry.summary_overall_rank?.toLocaleString() ?? '—'}</dd></div><div><dt>Total points</dt><dd>{team.entry.summary_overall_points.toLocaleString()}</dd></div><div><dt>In the bank</dt><dd>{formatPrice(team.bank)}<small>m</small></dd></div><div><dt>Est. free transfers</dt><dd>{team.freeTransfers}</dd></div></dl>}
    <div className="manager-actions"><button className="icon-button" disabled={team.entryLoading} onClick={team.fetchTeamData} aria-label="Refresh your team"><Icon name="refresh" className={team.entryLoading ? 'spin-slow' : ''} size={18} /></button><button className="text-button" aria-expanded={editing} onClick={() => setEditing(!editing)}>Change ID</button></div>
    {editing && <form className="manager-form" onSubmit={e => { e.preventDefault(); team.fetchTeamData(); setEditing(false); }}><label htmlFor="manager-id">FPL Team ID</label><input id="manager-id" className="input" inputMode="numeric" value={team.teamIdInput} onChange={e => team.setTeamIdInput(e.target.value.replace(/\D/g, ''))} required /><button className="btn btn-primary" disabled={team.entryLoading}>Load team</button></form>}
    {team.entryError && <p className="manager-error" role="alert">{team.entryError} Use refresh to try again, or check your team ID.</p>}
  </section>;
}
