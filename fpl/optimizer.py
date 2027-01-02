"""Multi-gameweek squad optimiser (mixed-integer linear program, solved with CBC via PuLP).

It chooses transfers, starting XI and captain for every week in the horizon at once,
so it naturally weighs: rolling vs using free transfers, when a -4 hit pays off,
fixture swings, double/blank gameweeks and chip weeks.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
import pulp

from . import plansearch

SQUAD_COUNT = {"GKP": 2, "DEF": 5, "MID": 5, "FWD": 3}
XI_MIN = {"GKP": 1, "DEF": 3, "MID": 2, "FWD": 1}
XI_MAX = {"GKP": 1, "DEF": 5, "MID": 5, "FWD": 3}
BENCH_WEIGHT = {"GKP": 0.03, "DEF": 0.12, "MID": 0.12, "FWD": 0.12}
HIT = 4


@dataclass
class PlanSettings:
    horizon: int = 6
    decay: float = 0.9               # weight of week k = decay**k (future is less certain)
    max_transfers_per_week: int = 3
    max_hits_total: int = 2          # cap on -4 hits across the horizon
    wildcard_gw: int | None = None
    bench_boost_gw: int | None = None
    triple_captain_gw: int | None = None
    locked: list[int] = field(default_factory=list)   # must keep / must have
    banned: list[int] = field(default_factory=list)   # never buy / sell now
    free_transfers: int = 1
    bank: float = 0.0
    max_free_transfers: int = 5
    time_limit: int = 40


def _pool(players: pd.DataFrame, xp: pd.DataFrame, squad, locked, banned, sizes=None):
    sizes = sizes or {"GKP": 10, "DEF": 32, "MID": 38, "FWD": 22}
    keep = set(squad) | set(locked)
    tot = xp.sum(axis=1)
    pl = players.assign(tot=tot)
    pl = pl[~pl.index.isin(banned) | pl.index.isin(squad)]
    pl = pl[(pl["status"] != "u") | pl.index.isin(squad)]
    for pos, g in pl.groupby("pos"):
        keep |= set(g.nlargest(sizes[pos], "tot").index)
        keep |= set((g["tot"] / g["price"]).nlargest(8).index)  # cheap enablers
    return sorted(keep)


def optimise(players: pd.DataFrame, xp: pd.DataFrame, squad: list[int], sell_price: dict,
             st: PlanSettings, noise: np.ndarray | None = None) -> dict:
    gws = list(xp.columns)[: st.horizon]
    P = _pool(players, xp[gws], squad, st.locked, st.banned)
    X = xp.loc[P, gws].copy()
    if noise is not None:
        X = X.mul(noise[: len(P)], axis=0)
    pos = players.loc[P, "pos"].to_dict()
    team = players.loc[P, "team"].to_dict()
    buy = (players.loc[P, "now_cost"] / 10).to_dict()
    sell = {p: sell_price.get(p, buy[p]) for p in P}
    in0 = {p: int(p in squad) for p in P}
    W = range(len(gws))

    # the quick search covers everything but "must have" players who still have to be bought without a Wildcard
    if st.wildcard_gw == gws[0] or set(st.locked) <= set(squad):
        try:
            return _quick_plan(X, pos, team, buy, sell, squad, st, gws)
        except plansearch.NoPlan:
            pass

    m = pulp.LpProblem("fpl", pulp.LpMaximize)
    B = pulp.LpVariable.dicts
    s = B("squad", (P, W), cat="Binary")
    l = B("xi", (P, W), cat="Binary")
    c = B("cap", (P, W), cat="Binary")
    ti = B("tin", (P, W), cat="Binary")
    to = B("tout", (P, W), cat="Binary")
    bank = B("bank", W, lowBound=0)
    ft = B("ft", W, lowBound=0, upBound=st.max_free_transfers, cat="Integer")
    pt = B("paid", W, lowBound=0, cat="Integer")
    carry = B("carry", W, lowBound=0)

    obj = []
    for w in W:
        gw = gws[w]
        wt = st.decay ** w
        is_wc = gw == st.wildcard_gw
        cap_extra = 2 if gw == st.triple_captain_gw else 1
        for p in P:
            v = float(X.at[p, gw])
            bw = 1.0 if gw == st.bench_boost_gw else BENCH_WEIGHT[pos[p]]
            obj += [wt * v * l[p][w], wt * v * cap_extra * c[p][w], wt * bw * v * (s[p][w] - l[p][w])]
        obj.append(-wt * HIT * pt[w])

        # squad flow
        for p in P:
            prev = in0[p] if w == 0 else s[p][w - 1]
            m += s[p][w] == prev + ti[p][w] - to[p][w]
            m += l[p][w] <= s[p][w]
            m += c[p][w] <= l[p][w]
            if p in st.locked:
                m += s[p][w] == 1
            if p in st.banned:
                m += ti[p][w] == 0
        m += pulp.lpSum(c[p][w] for p in P) == 1
        m += pulp.lpSum(l[p][w] for p in P) == 11
        for ps, n in SQUAD_COUNT.items():
            m += pulp.lpSum(s[p][w] for p in P if pos[p] == ps) == n
            m += pulp.lpSum(l[p][w] for p in P if pos[p] == ps) >= XI_MIN[ps]
            m += pulp.lpSum(l[p][w] for p in P if pos[p] == ps) <= XI_MAX[ps]
        for t in set(team.values()):
            m += pulp.lpSum(s[p][w] for p in P if team[p] == t) <= 3

        # budget
        prev_bank = st.bank if w == 0 else bank[w - 1]
        m += bank[w] == prev_bank + pulp.lpSum(sell[p] * to[p][w] - buy[p] * ti[p][w] for p in P)

        # free transfers and hits
        n = pulp.lpSum(ti[p][w] for p in P)
        if w == 0:
            m += ft[w] == st.free_transfers
        if is_wc:
            m += pt[w] == 0
            m += carry[w] == ft[w]
        else:
            m += pt[w] >= n - ft[w]
            m += carry[w] == ft[w] - n + pt[w]
            m += n <= st.max_transfers_per_week
        if w + 1 < len(gws):
            m += ft[w + 1] <= carry[w] + 1
        # don't buy and sell the same player in one week
        for p in P:
            m += ti[p][w] + to[p][w] <= 1
    m += pulp.lpSum(pt[w] for w in W) <= st.max_hits_total
    m += pulp.lpSum(obj)

    solver = pulp.PULP_CBC_CMD(msg=False, timeLimit=st.time_limit, gapRel=0.002)
    m.solve(solver)
    if pulp.LpStatus[m.status] not in ("Optimal", "Not Solved") or m.objective.value() is None:
        raise RuntimeError(f"Optimiser failed: {pulp.LpStatus[m.status]}")

    def val(x):
        return round(x.value() or 0)

    picks = []
    for w in W:
        sq = [p for p in P if val(s[p][w])]
        xi = [p for p in sq if val(l[p][w])]
        picks.append((sq, xi, next(p for p in xi if val(c[p][w])), val(pt[w]), bank[w].value()))
    return dict(weeks=_describe(picks, squad, X, pos, st, gws), objective=m.objective.value(), gws=gws)


def _quick_plan(X, pos, team, buy, sell, squad, st, gws) -> dict:
    """The same plan from plansearch: as good to within a fraction of a point, and many times faster."""
    P = list(X.index)
    ix = {p: i for i, p in enumerate(P)}
    kind = list(SQUAD_COUNT)
    V = X.to_numpy()
    path, objective, _ = plansearch.search(
        V, np.array([kind.index(pos[p]) for p in P]), np.array([team[p] for p in P]),
        np.array([buy[p] for p in P]), np.array([sell[p] for p in P]), [ix[p] for p in squad],
        wt=st.decay ** np.arange(len(gws)),
        bench=np.array([(1.0, 1.0) if g == st.bench_boost_gw else (BENCH_WEIGHT["GKP"], BENCH_WEIGHT["DEF"]) for g in gws]),
        cap_extra=[2 if g == st.triple_captain_gw else 1 for g in gws], st=st,
        can_buy=np.array([p not in st.banned for p in P]), can_sell=np.array([p not in st.locked for p in P]),
        wild=gws.index(st.wildcard_gw) if st.wildcard_gw in gws else None)
    picks = []
    for w, (idx, hits, bank) in enumerate(path):
        sq = sorted(P[i] for i in idx)
        xi = _pick_xi(sq, X[gws[w]], pos)
        picks.append((sq, xi, max(xi, key=lambda p: X.at[p, gws[w]]), hits, bank))
    return dict(weeks=_describe(picks, squad, X, pos, st, gws), objective=float(objective), gws=gws)


def _pick_xi(squad, xp_col, pos) -> list[int]:
    """Best legal XI from 15: the formation minimums first, then the best of the rest."""
    ranked = sorted(squad, key=lambda p: -xp_col[p])
    xi = [p for ps, n in XI_MIN.items() for p in [q for q in ranked if pos[q] == ps][:n]]
    spare = [p for p in ranked if p not in xi and pos[p] != "GKP"]
    return xi + spare[:11 - len(xi)]


def _describe(picks, squad, X, pos, st, gws) -> list[dict]:
    """Week-by-week details of a plan. picks: (squad, xi, captain, hits, bank) per week."""
    weeks = []
    free = st.free_transfers
    before = set(squad)
    for gw, (sq, xi, cap, hits, bank) in zip(gws, picks):
        ins = sorted(set(sq) - before)
        outs = sorted(before - set(sq))
        before = set(sq)
        mult = 3 if gw == st.triple_captain_gw else 2
        bench = sorted([p for p in sq if p not in xi], key=lambda p: (pos[p] != "GKP", -X.at[p, gw]))
        # bench order: GK first slot is fixed by FPL; outfield by expected points
        gk_b = [p for p in bench if pos[p] == "GKP"]
        out_b = sorted([p for p in bench if pos[p] != "GKP"], key=lambda p: -X.at[p, gw])
        xi_sorted = sorted(xi, key=lambda p: (["GKP", "DEF", "MID", "FWD"].index(pos[p]), -X.at[p, gw]))
        vice = sorted([p for p in xi if p != cap], key=lambda p: -X.at[p, gw])[0]
        pts = sum(X.at[p, gw] for p in xi) + (mult - 1) * X.at[cap, gw]
        if gw == st.bench_boost_gw:
            pts += sum(X.at[p, gw] for p in bench)
        weeks.append(dict(
            gw=gw, transfers_in=ins, transfers_out=outs, hits=hits, free_transfers=free,
            squad=sq, xi=xi_sorted, bench=gk_b + out_b, captain=cap, vice=vice,
            xp=pts - HIT * hits, bank=round(bank, 1),
            chip=("Wildcard" if gw == st.wildcard_gw else "Bench Boost" if gw == st.bench_boost_gw
                  else "Triple Captain" if gw == st.triple_captain_gw else None),
        ))
        if gw == st.wildcard_gw:
            free = min(free + 1, st.max_free_transfers)
        else:
            free = min(max(free - len(ins), 0) + 1, st.max_free_transfers)
    return weeks


def best_xi(players: pd.DataFrame, xp_col: pd.Series, squad: list[int]):
    """Best legal XI + captain from a fixed 15 for one gameweek (small MILP)."""
    pos = players.loc[squad, "pos"].to_dict()
    m = pulp.LpProblem("xi", pulp.LpMaximize)
    l = pulp.LpVariable.dicts("l", squad, cat="Binary")
    c = pulp.LpVariable.dicts("c", squad, cat="Binary")
    m += pulp.lpSum(xp_col[p] * (l[p] + c[p]) for p in squad)
    m += pulp.lpSum(l.values()) == 11
    m += pulp.lpSum(c.values()) == 1
    for p in squad:
        m += c[p] <= l[p]
    for ps in SQUAD_COUNT:
        m += pulp.lpSum(l[p] for p in squad if pos[p] == ps) >= XI_MIN[ps]
        m += pulp.lpSum(l[p] for p in squad if pos[p] == ps) <= XI_MAX[ps]
    m.solve(pulp.PULP_CBC_CMD(msg=False))
    xi = [p for p in squad if l[p].value() > 0.5]
    cap = next(p for p in squad if c[p].value() > 0.5)
    return xi, cap, pulp.value(m.objective)


def free_hit_squad(players: pd.DataFrame, xp_col: pd.Series, budget: float):
    """Best possible 15 for a single gameweek under a budget (for Free Hit value)."""
    P = list(players.index[players["status"] != "u"])
    pos = players.loc[P, "pos"].to_dict()
    team = players.loc[P, "team"].to_dict()
    price = (players.loc[P, "now_cost"] / 10).to_dict()
    m = pulp.LpProblem("fh", pulp.LpMaximize)
    s = pulp.LpVariable.dicts("s", P, cat="Binary")
    l = pulp.LpVariable.dicts("l", P, cat="Binary")
    c = pulp.LpVariable.dicts("c", P, cat="Binary")
    m += pulp.lpSum(xp_col.get(p, 0) * (l[p] + c[p] + BENCH_WEIGHT[pos[p]] * (s[p] - l[p])) for p in P)
    m += pulp.lpSum(price[p] * s[p] for p in P) <= budget
    m += pulp.lpSum(l.values()) == 11
    m += pulp.lpSum(c.values()) == 1
    for p in P:
        m += l[p] <= s[p]
        m += c[p] <= l[p]
    for ps, n in SQUAD_COUNT.items():
        m += pulp.lpSum(s[p] for p in P if pos[p] == ps) == n
        m += pulp.lpSum(l[p] for p in P if pos[p] == ps) >= XI_MIN[ps]
        m += pulp.lpSum(l[p] for p in P if pos[p] == ps) <= XI_MAX[ps]
    for t in set(team.values()):
        m += pulp.lpSum(s[p] for p in P if team[p] == t) <= 3
    m.solve(pulp.PULP_CBC_CMD(msg=False, timeLimit=20))
    sq = [p for p in P if s[p].value() > 0.5]
    xi = [p for p in P if l[p].value() > 0.5]
    cap = next(p for p in P if c[p].value() > 0.5)
    return sq, xi, cap, sum(xp_col[p] for p in xi) + xp_col[cap]


def robustness(players, xp, squad, sell_price, st: PlanSettings, runs: int = 8, sigma: float = 0.18, seed: int = 7):
    """Re-solve with noisy projections; count how often each first-week move survives.

    A transfer that appears in most runs is robust; one that appears rarely is a coin flip
    that depends on tiny projection differences.
    """
    rng = np.random.default_rng(seed)
    gws = list(xp.columns)[: st.horizon]
    P = _pool(players, xp[gws], squad, st.locked, st.banned)
    counts_in, counts_out, rolls = {}, {}, 0
    quick = PlanSettings(**{**st.__dict__, "time_limit": 15})
    for _ in range(runs):
        noise = rng.lognormal(0, sigma, size=len(P))
        res = optimise(players, xp, squad, sell_price, quick, noise=noise)
        w0 = res["weeks"][0]
        if not w0["transfers_in"]:
            rolls += 1
        for p in w0["transfers_in"]:
            counts_in[p] = counts_in.get(p, 0) + 1
        for p in w0["transfers_out"]:
            counts_out[p] = counts_out.get(p, 0) + 1
    return dict(runs=runs, ins=counts_in, outs=counts_out, rolls=rolls)
