"use client";

import { useMemo, useState } from 'react';
import { useFPL } from '@/lib/use-fpl-data';
import { TableSkeleton } from '@/components/LoadingSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useTeamData } from '@/lib/use-team-data';
import { Icon, type IconName } from '@/components/Icon';
import { ReadySquad } from '@/components/optimizer/ReadySquad';
import { ManagerBar } from '@/components/optimizer/ManagerBar';
import TransferAdvisor from '@/components/optimizer/TransferAdvisor';
import SquadBuilder from '@/components/optimizer/SquadBuilder';
import ChipAdvisor from '@/components/optimizer/ChipAdvisor';

const tabs: { id: string; label: string; icon: IconName }[] = [
  { id: 'lineup', label: 'My starting XI', icon: 'squad' },
  { id: 'transfers', label: 'Transfers', icon: 'swap' },
  { id: 'chips', label: 'Chip strategy', icon: 'chip' },
  { id: 'builder', label: 'Squad builder', icon: 'sliders' },
];

export default function OptimizerPage() {
  const data = useFPL();
  const team = useTeamData();
  const [mode, setMode] = useState('lineup');
  const target = data.gameweeks.find(gw => gw.is_next) || data.gameweeks.find(gw => gw.is_current);
  const context = useMemo(() => ({
    players: data.players, teams: data.teams, fixtures: data.fixtures,
    gameweeks: data.gameweeks.map(gw => ({ ...gw, is_current: gw.id === target?.id })),
    picks: team.picks, bank: team.bank, freeTransfers: team.freeTransfers, entry: team.entry,
  }), [data.players, data.teams, data.fixtures, data.gameweeks, target?.id, team.picks, team.bank, team.freeTransfers, team.entry]);
  const deadline = target ? new Date(target.deadline_time) : null;
  return <main className="workspace-page">
    <div className="page-heading"><div><span className="eyebrow">YOUR WEEKLY GAME PLAN</span><h1>A clearer path to points.</h1><p>Your squad, your next move. Everything in one place.</p></div><div className="deadline-note"><Icon name="calendar" /><div><span>{target ? `GAMEWEEK ${target.id} DEADLINE` : 'NEXT DEADLINE'}</span><strong>{deadline ? deadline.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Awaiting schedule'}</strong><small>Your local time</small></div></div></div>
    <ManagerBar team={team} />
    <div className="workspace-tabs" role="tablist" aria-label="Optimizer modes">{tabs.map((tab, index) => <button key={tab.id} id={`tab-${tab.id}`} role="tab" aria-selected={mode === tab.id} aria-controls="optimizer-panel" tabIndex={mode === tab.id ? 0 : -1} onClick={() => setMode(tab.id)} onKeyDown={e => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      setMode(tabs[next].id); document.getElementById(`tab-${tabs[next].id}`)?.focus();
    }}><Icon name={tab.icon} size={18} />{tab.label}</button>)}</div>
    <div id="optimizer-panel" role="tabpanel" aria-labelledby={`tab-${mode}`} tabIndex={0} className="optimizer-panel">
      {data.error ? <ErrorState message={data.error} retry={data.refresh} /> : data.loading || (team.entryLoading && !team.picks.length && mode !== 'builder') ? <TableSkeleton rows={8} /> : <>
        {mode === 'lineup' && <ReadySquad context={context} />}
        {mode === 'transfers' && <TransferAdvisor {...team} embedded context={context} />}
        {mode === 'chips' && <ChipAdvisor {...team} embedded context={context} />}
        {mode === 'builder' && <SquadBuilder />}
      </>}
    </div>
  </main>;
}
