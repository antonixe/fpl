import { FPLEntry, FPLPick, Fixture, GameWeek, Player, Team } from '@/types/fpl';
import {
  getCurrentGW,
  getFixtureDifficultyScore,
  getUpcomingFixtures,
  isPlayerAvailable,
} from '@/lib/fpl-utils';

export interface PlayerDistribution {
  mean: number;
  p10: number;
  median: number;
  p90: number;
  probabilityOfSixPlus: number;
  uncertainty: number;
  ownershipLeverage: number;
}

export interface DecisionRecommendation {
  playerOut: Player;
  playerIn: Player;
  distributionOut: PlayerDistribution;
  distributionIn: PlayerDistribution;
  expectedGain: number;
  upsideGain: number;
  leverage: number;
  modelScore: number;
  hitCost: number;
  netDecisionValue: number;
  priority: 'urgent' | 'recommended' | 'optional';
  reason: string;
}

export interface StartingXIPlayer {
  player: Player;
  pick: FPLPick;
  distribution: PlayerDistribution;
  lineupScore: number;
}

export interface StartingXIRecommendation {
  formation: string;
  starters: StartingXIPlayer[];
  bench: StartingXIPlayer[];
  captain: StartingXIPlayer;
  viceCaptain: StartingXIPlayer;
}

export interface AdvancedChipRecommendation {
  chip: 'wildcard' | 'freehit' | 'bboost' | '3xc';
  label: string;
  available: boolean;
  score: number;
  verdict: 'strong' | 'moderate' | 'weak';
  bestGW: number | null;
  bestGWReason: string;
  reason: string;
  confidence: number;
  currentValue: number;
  bestValue: number;
  evidence: string[];
}

export interface DecisionContext {
  players: Player[];
  teams: Team[];
  fixtures: Fixture[];
  gameweeks: GameWeek[];
  picks: FPLPick[];
  bank: number;
  freeTransfers: number;
  entry: FPLEntry | null;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Fast normal CDF approximation. It is sufficient for ranking decisions and keeps
// the model deterministic and dependency-free in both the browser and tests.
function normalCdf(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

function availabilityProbability(player: Player): number {
  if (player.status === 'i' || player.status === 's' || player.status === 'u') return 0;
  if (player.chance_of_playing_next_round !== null) return player.chance_of_playing_next_round / 100;
  return 1;
}

function currentGameweekFixtureCount(player: Player, fixtures: Fixture[], gw: number): number {
  return fixtures.filter(f => f.event === gw && (f.team_h === player.team || f.team_a === player.team)).length;
}

export function estimatePlayerDistribution(
  player: Player,
  fixtures: Fixture[],
  teams: Team[],
  currentGW: number,
): PlayerDistribution {
  const pointsPerGame = parseFloat(player.points_per_game) || 0;
  const recentForm = parseFloat(player.form) || 0;
  const minutesConfidence = clamp(player.minutes / Math.max(currentGW * 90, 90), 0.15, 1);
  const fixtureEase = getFixtureDifficultyScore(fixtures, teams, player.team, currentGW);
  const fixtureMultiplier = clamp(fixtureEase / 3, 0.72, 1.3);
  const fixtureCount = currentGameweekFixtureCount(player, fixtures, currentGW);
  const gameweekMultiplier = fixtureCount === 0 ? 0 : fixtureCount > 1 ? 1.72 : 1;
  const availability = availabilityProbability(player);

  // Bayesian shrinkage: recent form is useful, but low-minute players are pulled
  // back toward their season rate instead of being overreacted to.
  const recentWeight = 0.2 + minutesConfidence * 0.25;
  const posteriorRate = pointsPerGame * (1 - recentWeight) + recentForm * recentWeight;
  const mean = clamp(posteriorRate * fixtureMultiplier * gameweekMultiplier * availability, 0, 25);

  // Uncertainty rises for rotation risk, low samples, and volatile attacking profiles.
  const attackingVolatility = player.element_type >= 3 ? 1.25 : 0.95;
  const uncertainty = Math.max(1.35, (1.35 + mean * 0.42 + (1 - minutesConfidence) * 2.1) * attackingVolatility);
  const p10 = clamp(mean - 1.28 * uncertainty, 0, 30);
  const p90 = clamp(mean + 1.28 * uncertainty, 0, 30);
  const probabilityOfSixPlus = clamp(1 - normalCdf((6 - mean) / uncertainty), 0, 1);
  const ownership = clamp(parseFloat(player.selected_by_percent) || 0, 0, 100) / 100;
  const ownershipLeverage = probabilityOfSixPlus * (1 - ownership);

  return {
    mean,
    p10,
    median: mean,
    p90,
    probabilityOfSixPlus,
    uncertainty,
    ownershipLeverage,
  };
}

function estimateSellingPrice(player: Player): number {
  if (player.cost_change_start <= 0) return player.now_cost;
  return player.now_cost - player.cost_change_start + Math.floor(player.cost_change_start / 2);
}

function managerAggression(entry: FPLEntry | null): number {
  const rank = entry?.summary_overall_rank;
  if (!rank) return 0.85;
  // Later-ranked teams need more upside; highly ranked teams need less variance.
  return clamp(0.55 + rank / 1_500_000, 0.55, 1.45);
}

function buildReason(outPlayer: Player, inPlayer: Player, outDist: PlayerDistribution, inDist: PlayerDistribution): string {
  const reasons: string[] = [];
  if (!isPlayerAvailable(outPlayer)) reasons.push(`${outPlayer.web_name} has availability risk`);
  if (inDist.mean > outDist.mean + 0.3) reasons.push(`posterior +${(inDist.mean - outDist.mean).toFixed(1)} xPts`);
  if (inDist.probabilityOfSixPlus > outDist.probabilityOfSixPlus + 0.05) reasons.push(`${Math.round(inDist.probabilityOfSixPlus * 100)}% chance of 6+`);
  if (inDist.ownershipLeverage > outDist.ownershipLeverage + 0.04) reasons.push('positive rank leverage');
  if (inDist.uncertainty < outDist.uncertainty - 0.25) reasons.push('lower uncertainty');
  return reasons.slice(0, 3).join(' · ') || 'best available posterior decision';
}

export function generateDecisionRecommendations(ctx: DecisionContext): DecisionRecommendation[] {
  const currentGW = getCurrentGW(ctx.gameweeks);
  const ownedIds = new Set(ctx.picks.map(pick => pick.element));
  const owned = ctx.picks
    .map(pick => ({ pick, player: ctx.players.find(player => player.id === pick.element) }))
    .filter((item): item is { pick: FPLPick; player: Player } => Boolean(item.player));
  const teamCounts = owned.reduce<Record<number, number>>((counts, item) => {
    counts[item.player.team] = (counts[item.player.team] || 0) + 1;
    return counts;
  }, {});
  const aggression = managerAggression(ctx.entry);
  const result: DecisionRecommendation[] = [];

  for (const { pick, player: outPlayer } of owned.filter(item => item.pick.position <= 11)) {
    const outDist = estimatePlayerDistribution(outPlayer, ctx.fixtures, ctx.teams, currentGW);
    const sellPrice = estimateSellingPrice(outPlayer);
    const candidates = ctx.players
      .filter(player =>
        player.element_type === outPlayer.element_type &&
        !ownedIds.has(player.id) &&
        isPlayerAvailable(player) &&
        player.minutes > 0 &&
        player.now_cost <= ctx.bank + sellPrice &&
        ((teamCounts[player.team] || 0) < 3 || player.team === outPlayer.team)
      )
      .map(player => {
        const distributionIn = estimatePlayerDistribution(player, ctx.fixtures, ctx.teams, currentGW);
        const expectedGain = distributionIn.mean - outDist.mean;
        const upsideGain = distributionIn.p90 - outDist.p90;
        const leverage = distributionIn.ownershipLeverage - outDist.ownershipLeverage;
        const score = expectedGain + upsideGain * 0.22 * aggression + leverage * 2.4 - distributionIn.uncertainty * 0.08;
        return { player, distributionIn, expectedGain, upsideGain, leverage, score };
      })
      .sort((a, b) => b.score - a.score)[0];

    if (!candidates) continue;
    const priority = !isPlayerAvailable(outPlayer) ? 'urgent' : candidates.score >= 1.1 ? 'recommended' : 'optional';
    if (priority === 'optional' && candidates.score < 0.45) continue;
    result.push({
      playerOut: outPlayer,
      playerIn: candidates.player,
      distributionOut: outDist,
      distributionIn: candidates.distributionIn,
      expectedGain: candidates.expectedGain,
      upsideGain: candidates.upsideGain,
      leverage: candidates.leverage,
      modelScore: candidates.score,
      hitCost: 0,
      netDecisionValue: candidates.score,
      priority,
      reason: buildReason(outPlayer, candidates.player, outDist, candidates.distributionIn),
    });
  }

  return result
    .sort((a, b) => b.modelScore - a.modelScore)
    .filter((recommendation, index, all) => all.findIndex(item => item.playerIn.id === recommendation.playerIn.id) === index)
    .map((recommendation, index) => {
      const hitCost = index < ctx.freeTransfers ? 0 : 4;
      return {
        ...recommendation,
        hitCost,
        modelScore: recommendation.modelScore - hitCost,
        netDecisionValue: recommendation.modelScore - hitCost,
      };
    })
    .filter(recommendation => recommendation.priority === 'urgent' || recommendation.netDecisionValue >= 0.45)
    .slice(0, 6);
}

export function getManagerStrategy(entry: FPLEntry | null): string {
  const rank = entry?.summary_overall_rank;
  if (!rank) return 'balanced';
  if (rank <= 100_000) return 'protecting rank';
  if (rank >= 1_000_000) return 'seeking upside';
  return 'balanced aggression';
}

const FORMATIONS: Record<string, { def: number; mid: number; fwd: number }> = {
  '3-4-3': { def: 3, mid: 4, fwd: 3 },
  '3-5-2': { def: 3, mid: 5, fwd: 2 },
  '4-3-3': { def: 4, mid: 3, fwd: 3 },
  '4-4-2': { def: 4, mid: 4, fwd: 2 },
  '4-5-1': { def: 4, mid: 5, fwd: 1 },
  '5-3-2': { def: 5, mid: 3, fwd: 2 },
  '5-4-1': { def: 5, mid: 4, fwd: 1 },
};

function lineupScore(distribution: PlayerDistribution): number {
  return distribution.mean + distribution.probabilityOfSixPlus * 0.35 - distribution.uncertainty * 0.08;
}

function selectPositionPlayers(
  candidates: StartingXIPlayer[],
  count: number,
  teamCounts: Record<number, number>,
): StartingXIPlayer[] {
  const selected: StartingXIPlayer[] = [];
  for (const candidate of candidates) {
    if (selected.length >= count) break;
    if ((teamCounts[candidate.player.team] || 0) >= 3) continue;
    selected.push(candidate);
    teamCounts[candidate.player.team] = (teamCounts[candidate.player.team] || 0) + 1;
  }
  return selected;
}

export function generateStartingXI(ctx: DecisionContext): StartingXIRecommendation | null {
  const currentGW = getCurrentGW(ctx.gameweeks);
  const squad = ctx.picks
    .map(pick => {
      const player = ctx.players.find(item => item.id === pick.element);
      if (!player) return null;
      const distribution = estimatePlayerDistribution(player, ctx.fixtures, ctx.teams, currentGW);
      return { player, pick, distribution, lineupScore: lineupScore(distribution) };
    })
    .filter(Boolean) as StartingXIPlayer[];
  if (squad.length < 11) return null;

  const byPosition = (position: number) => squad
    .filter(item => item.player.element_type === position)
    .sort((a, b) => b.lineupScore - a.lineupScore);
  let best: { formation: string; starters: StartingXIPlayer[]; score: number } | null = null;

  for (const [formation, requirements] of Object.entries(FORMATIONS)) {
    const teamCounts: Record<number, number> = {};
    const goalkeeper = selectPositionPlayers(byPosition(1), 1, teamCounts);
    const defenders = selectPositionPlayers(byPosition(2), requirements.def, teamCounts);
    const midfielders = selectPositionPlayers(byPosition(3), requirements.mid, teamCounts);
    const forwards = selectPositionPlayers(byPosition(4), requirements.fwd, teamCounts);
    const starters = [...goalkeeper, ...defenders, ...midfielders, ...forwards];
    if (starters.length !== 11) continue;
    const score = starters.reduce((sum, item) => sum + item.lineupScore, 0);
    if (!best || score > best.score) best = { formation, starters, score };
  }

  if (!best) return null;
  const starterIds = new Set(best.starters.map(item => item.player.id));
  const bench = squad
    .filter(item => !starterIds.has(item.player.id))
    .sort((a, b) => b.lineupScore - a.lineupScore);
  const captain = [...best.starters].sort((a, b) =>
    (b.distribution.mean + b.distribution.p90 * 0.12) - (a.distribution.mean + a.distribution.p90 * 0.12)
  )[0];
  const viceCaptain = [...best.starters]
    .filter(item => item.player.id !== captain.player.id)
    .sort((a, b) => b.distribution.mean - a.distribution.mean)[0];

  return { formation: best.formation, starters: best.starters, bench, captain, viceCaptain };
}

function chipIsUsed(chipsPlayed: { name: string; event: number }[], name: string, currentGW: number): boolean {
  if (name !== 'wildcard') return chipsPlayed.some(chip => chip.name === name);
  // Wildcards are split into first- and second-half seasons.
  return chipsPlayed.some(chip => chip.name === name && (currentGW <= 19 ? chip.event <= 19 : chip.event > 19));
}

function futurePlayerDistribution(
  player: Player,
  ctx: DecisionContext,
  gameweek: number,
): PlayerDistribution {
  return estimatePlayerDistribution(player, ctx.fixtures, ctx.teams, gameweek);
}

function scoreLineup(players: StartingXIPlayer[]): number {
  return players.reduce((sum, item) => sum + item.distribution.mean, 0);
}

function futureSquad(ctx: DecisionContext, gameweek: number): StartingXIPlayer[] {
  return ctx.picks
    .map(pick => {
      const player = ctx.players.find(item => item.id === pick.element);
      if (!player) return null;
      const distribution = futurePlayerDistribution(player, ctx, gameweek);
      return { player, pick, distribution, lineupScore: lineupScore(distribution) };
    })
    .filter(Boolean) as StartingXIPlayer[];
}

function bestFutureXI(squad: StartingXIPlayer[]): StartingXIPlayer[] {
  const options = Object.entries(FORMATIONS);
  let best: StartingXIPlayer[] = [];
  let bestScore = -Infinity;
  for (const [, requirements] of options) {
    const teamCounts: Record<number, number> = {};
    const byPosition = (position: number) => squad
      .filter(item => item.player.element_type === position)
      .sort((a, b) => b.distribution.mean - a.distribution.mean);
    const selected = [
      ...selectPositionPlayers(byPosition(1), 1, teamCounts),
      ...selectPositionPlayers(byPosition(2), requirements.def, teamCounts),
      ...selectPositionPlayers(byPosition(3), requirements.mid, teamCounts),
      ...selectPositionPlayers(byPosition(4), requirements.fwd, teamCounts),
    ];
    if (selected.length === 11 && scoreLineup(selected) > bestScore) {
      best = selected;
      bestScore = scoreLineup(selected);
    }
  }
  return best;
}

function formatChipReason(chip: string, gw: number, value: number, evidence: string[]): string {
  const lead = chip === 'bboost' ? `GW${gw} returns ${value.toFixed(1)} extra bench points` :
    chip === '3xc' ? `GW${gw} gives the captain the strongest upside profile` :
    chip === 'freehit' ? `GW${gw} has the largest squad-versus-fixture mismatch` :
    `GW${gw} offers the largest rebuild gap across your squad`;
  return `${lead}. ${evidence.slice(0, 2).join('; ')}.`;
}

export function generateAdvancedChipRecommendations(
  ctx: DecisionContext,
  chipsPlayed: { name: string; event: number }[],
): AdvancedChipRecommendation[] {
  const currentGW = getCurrentGW(ctx.gameweeks);
  const owned = ctx.picks
    .map(pick => ({ pick, player: ctx.players.find(item => item.id === pick.element) }))
    .filter((item): item is { pick: FPLPick; player: Player } => Boolean(item.player));
  const horizon = Math.min(currentGW + 7, 38);
  const recommendations: AdvancedChipRecommendation[] = [];

  const evaluateChip = (chip: AdvancedChipRecommendation['chip'], label: string, evaluator: (gw: number) => { value: number; evidence: string[] }) => {
    const values = Array.from({ length: Math.max(1, horizon - currentGW + 1) }, (_, index) => {
      const gw = currentGW + index;
      return { gw, ...evaluator(gw) };
    });
    const best = values.sort((a, b) => b.value - a.value)[0];
    const now = values.find(item => item.gw === currentGW) || best;
    const available = !chipIsUsed(chipsPlayed, chip, currentGW);
    const confidence = clamp(62 + (best.value > 0 ? Math.min(25, best.value * 2) : 0) - (best.gw - currentGW) * 2, 35, 92);
    const score = Math.round(clamp((best.value / Math.max(best.value + 2, 1)) * 100, 0, 100));
    const verdict: AdvancedChipRecommendation['verdict'] = score >= 65 ? 'strong' : score >= 40 ? 'moderate' : 'weak';
    recommendations.push({
      chip,
      label,
      available,
      score,
      verdict,
      bestGW: available ? best.gw : null,
      bestGWReason: available ? formatChipReason(chip, best.gw, best.value, best.evidence) : 'Already used this season',
      reason: available ? (best.gw === currentGW ? 'Play this week' : `Save for GW${best.gw}`) : 'Unavailable',
      confidence,
      currentValue: now.value,
      bestValue: best.value,
      evidence: best.evidence,
    });
  };

  evaluateChip('bboost', 'Bench Boost', gw => {
    const bench = futureSquad(ctx, gw).filter(item => item.pick.position > 11);
    const fixtures = bench.map(item => fixturesForTeam(ctx.fixtures, item.player.team, gw));
    const value = bench.reduce((sum, item) => sum + item.distribution.mean, 0);
    const doubleCount = fixtures.filter(count => count > 1).length;
    return {
      value: value + doubleCount * 1.4,
      evidence: [`bench posterior ${value.toFixed(1)}`, `${doubleCount} bench player${doubleCount === 1 ? '' : 's'} with a double fixture`],
    };
  });

  evaluateChip('3xc', 'Triple Captain', gw => {
    const squad = futureSquad(ctx, gw);
    const captain = [...squad].sort((a, b) =>
      (b.distribution.mean + b.distribution.p90 * 0.12) - (a.distribution.mean + a.distribution.p90 * 0.12)
    )[0];
    if (!captain) return { value: 0, evidence: ['no captain candidate available'] };
    const doubleFixture = fixturesForTeam(ctx.fixtures, captain.player.team, gw) > 1;
    return {
      value: captain.distribution.mean + captain.distribution.probabilityOfSixPlus * 3 + (doubleFixture ? 3 : 0),
      evidence: [`${captain.player.web_name}: ${captain.distribution.mean.toFixed(1)} mean points`, `${Math.round(captain.distribution.probabilityOfSixPlus * 100)}% chance of 6+${doubleFixture ? ' with a double fixture' : ''}`],
    };
  });

  evaluateChip('freehit', 'Free Hit', gw => {
    const squad = futureSquad(ctx, gw);
    const currentXI = bestFutureXI(squad.filter(item => item.pick.position <= 11));
    const blanks = currentXI.filter(item => fixturesForTeam(ctx.fixtures, item.player.team, gw) === 0).length;
    const unavailable = currentXI.filter(item => !isPlayerAvailable(item.player)).length;
    const gwFixtures = ctx.fixtures.filter(fixture => fixture.event === gw);
    const isBlank = gwFixtures.length < 10;
    return {
      value: blanks * 4 + unavailable * 5 + (isBlank ? 15 : 0),
      evidence: [`${blanks} projected starter${blanks === 1 ? '' : 's'} blank`, isBlank ? 'blank gameweek detected' : `${unavailable} availability risk${unavailable === 1 ? '' : 's'}`],
    };
  });

  evaluateChip('wildcard', 'Wildcard', gw => {
    const squad = futureSquad(ctx, gw);
    const starters = squad.filter(item => item.pick.position <= 11);
    const weak = starters.filter(item => item.distribution.mean < 3 || !isPlayerAvailable(item.player)).length;
    const fixtureSwing = starters.filter(item => getFixtureDifficultyScore(ctx.fixtures, ctx.teams, item.player.team, gw) < 2.4).length;
    const value = weak * 2.8 + fixtureSwing * 1.7;
    return {
      value,
      evidence: [`${weak} starter${weak === 1 ? '' : 's'} below the posterior threshold`, `${fixtureSwing} starter${fixtureSwing === 1 ? '' : 's'} facing difficult fixtures`],
    };
  });

  return recommendations.sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    return b.bestValue - a.bestValue;
  });
}

function fixturesForTeam(fixtures: Fixture[], teamId: number, gameweek: number): number {
  return fixtures.filter(fixture => fixture.event === gameweek && (fixture.team_h === teamId || fixture.team_a === teamId)).length;
}
