"""Fast transfer planning: a beam search steered by the linear-programming relaxation.

The full optimiser (optimizer.py) proves its plan is close to the best possible, and nearly all of its
time goes on that proof. This module finds an equally good plan in a couple of seconds:

1. Solve the relaxed problem, where fractions of a player are allowed. It takes a fraction of a second,
   and its dual values price everything carried into later weeks: each player held, £ in the bank,
   each saved free transfer, each hit still allowed.
2. Go through the gameweeks in order, keeping the most promising few hundred squads. A squad's rank is the
   points it has banked so far plus those prices, which is an upper bound on how well it can finish.

In a Wildcard week any 15 players will do, too many to go through as swaps from the old squad. So step 1 is
solved again with whole players in that week, the prices are worked out around the squad it picks, and the
search goes through the swaps around that squad. Last, whatever the finished plan and the relaxed one
disagree on is solved exactly.
"""
from __future__ import annotations

from itertools import combinations, product

import numpy as np
import scipy.sparse as sp
from scipy.optimize import Bounds, LinearConstraint, linprog, milp

SLOTS = np.array([0] * 2 + [1] * 5 + [2] * 5 + [3] * 3)  # position of each squad slot: GKP, DEF, MID, FWD

# for 2, 3, 4 or 5 transfers in one week: combine this many of the best single swaps, with at most
# so many for any one player sold (or a weak player's many replacements would crowd out everything else)
TOP_SWAPS = {2: (130, 12), 3: (45, 4), 4: (22, 2), 5: (15, 1)}


class NoPlan(RuntimeError):
    """The search found no legal plan; use the full optimiser."""


def week_value(v: np.ndarray, bench: np.ndarray, cap_extra: int) -> np.ndarray:
    """Points from the best XI, captain and (weighted) bench, for squads laid out as in SLOTS. v: (..., 15)."""
    gk = v[..., :2]
    rest = np.concatenate([np.sort(v[..., 2:7])[..., :2], np.sort(v[..., 7:12])[..., :3],
                           np.sort(v[..., 12:])[..., :2]], axis=-1)   # those a formation doesn't force to start
    sat = np.sort(rest)[..., :3].sum(-1)                              # 3 outfielders on the bench
    gk_min = gk.min(-1)
    return v.sum(-1) - (1 - bench[0]) * gk_min - (1 - bench[1]) * sat + cap_extra * v.max(-1)


def _model(X, pos, team, buy, sell, in0, wt, bench, cap_extra, st, can_buy, can_sell, wild):
    """The whole plan as a linear programme: (gain per variable, A_ub, b_ub, A_eq, b_eq, low, high)."""
    n, W = X.shape
    N = 5 * n + 4                                                     # s, xi, cap, in, out | bank, ft, paid, carry
    I, one = sp.identity(n, format="csr"), np.ones((1, n))
    Z = lambda r, c: sp.csr_matrix((r, c))  # noqa: E731
    P4 = np.array([(pos == k) for k in range(4)], float)
    T = np.array([(team == t) for t in np.unique(team)], float)
    cost, eq, eqb, ub, ubb = [], [], [], [], []

    def row(w, blocks, extra=None):
        """Place this week's block (and last week's, if any) into the full-width matrix."""
        m = blocks.shape[0]
        parts = [Z(m, N * (w - (extra is not None)))]
        if extra is not None:
            parts.append(extra)
        parts += [blocks, Z(m, N * (W - w - 1))]
        return sp.hstack(parts, format="csr")

    for w in range(W):
        bw = bench[w][np.where(pos == 0, 0, 1)]
        cost.append(np.concatenate([wt[w] * bw * X[:, w], wt[w] * (1 - bw) * X[:, w], wt[w] * cap_extra[w] * X[:, w],
                                    np.zeros(2 * n), [0, 0, -4 * wt[w], 0]]))
        o4 = Z(n, 4)
        prev = w > 0
        eq.append(row(w, sp.hstack([I, Z(n, n), Z(n, n), -I, I, o4]),
                      sp.hstack([-I, Z(n, 4 * n + 4)]) if prev else None)); eqb.append(np.zeros(n) if prev else in0)
        eq.append(row(w, sp.csr_matrix(np.concatenate([np.zeros(3 * n), buy, -sell, [1, 0, 0, 0]])[None]),
                      sp.csr_matrix(([-1.0], ([0], [5 * n])), shape=(1, N)) if prev else None)); eqb.append([0 if prev else st.bank])
        cnt = np.zeros((7, N)); cnt[0, 2 * n:3 * n] = 1; cnt[1, n:2 * n] = 1; cnt[2:6, :n] = P4
        cnt[6, 3 * n:4 * n] = 1; cnt[6, 5 * n + 1:5 * n + 4] = (-1, -1, 1)  # carry = ft - transfers + paid
        if w == wild:
            cnt[6, 3 * n:4 * n] = 0                                   # transfers are free and use nothing up
        eq.append(row(w, sp.csr_matrix(cnt))); eqb.append([1, 11, 2, 5, 5, 3, 0])
        ub.append(row(w, sp.vstack([sp.hstack([-I, I, Z(n, 3 * n + 4)]), sp.hstack([Z(n, n), -I, I, Z(n, 2 * n + 4)])])))
        ubb.append(np.zeros(2 * n))
        lim = np.zeros((9 + len(T), N)); lim[:4, n:2 * n] = P4; lim[4:8, n:2 * n] = -P4; lim[8, 3 * n:4 * n] = 1; lim[9:, :n] = T
        ub.append(row(w, sp.csr_matrix(lim)))
        ubb.append([1, 5, 5, 3, -1, -3, -2, -1, 15 if w == wild else st.max_transfers_per_week] + [3] * len(T))
    for w in range(1, W):                                             # ft[w] <= carry[w-1] + 1
        r = sp.lil_matrix((1, N * W)); r[0, N * w + 5 * n + 1] = 1; r[0, N * (w - 1) + 5 * n + 3] = -1
        ub.append(r.tocsr()); ubb.append([1])
    r = sp.lil_matrix((1, N * W)); r[0, [N * w + 5 * n + 2 for w in range(W)]] = 1
    ub.append(r.tocsr()); ubb.append([st.max_hits_total])

    lo, hi = np.zeros(N * W), np.ones(N * W)
    for w in range(W):
        hi[N * w + 5 * n:N * (w + 1)] = (np.inf, st.max_free_transfers, 0 if w == wild else np.inf, np.inf)
        hi[N * w + 3 * n:N * w + 4 * n][~can_buy] = 0
        lo[N * w:N * w + n][~can_sell] = 1
    lo[5 * n + 1] = hi[5 * n + 1] = st.free_transfers
    return (np.concatenate(cost), sp.vstack(ub, format="csr"), np.concatenate(ubb),
            sp.vstack(eq, format="csr"), np.concatenate(eqb), lo, hi)


def _prices(model, n, W, st, week: int | None = None, squad=None):
    """Solve the relaxation; return, per week after the first, the value of each thing carried into it.

    With week and squad given, that week's squad is fixed, so the values hold for plans that go through it.
    """
    c, A_ub, b_ub, A_eq, b_eq, lo, hi = model
    N = 5 * n + 4
    if squad is not None:
        lo, hi = lo.copy(), hi.copy()
        here = np.zeros(n); here[squad] = 1
        lo[N * week:N * week + n] = hi[N * week:N * week + n] = here
    res = linprog(-c, A_ub=A_ub, b_ub=b_ub, A_eq=A_eq, b_eq=b_eq, bounds=np.column_stack([lo, hi]), method="highs")
    if res.status != 0:
        raise NoPlan(res.message)
    x, ye, yu = res.x.reshape(W, N), -res.eqlin.marginals.reshape(W, n + 8), -res.ineqlin.marginals
    hit_price = yu[-1]
    first = (len(b_ub) - W) // W * W                                  # where the free-transfer rows start
    gain = (c * res.x).reshape(W, N).sum(1)
    out = []
    for w in range(1, W):
        pi, mu, nu = ye[w, :n], ye[w, n], yu[first + w - 1]
        s0, b0, c0, used = x[w - 1, :n], x[w - 1, 5 * n], x[w - 1, 5 * n + 3], x[:w, 5 * n + 2].sum()
        const = gain[w:].sum() - (pi @ s0 + mu * b0 + nu * c0 + hit_price * (st.max_hits_total - used))
        out.append((pi, mu, nu, hit_price, const))
    return out, -res.fun, x[:, :n]


def _whole_squad(model, n, W, week, limit=3.0):
    """The best squad for one week when its players must be whole but later weeks are still relaxed."""
    c, A_ub, b_ub, A_eq, b_eq, lo, hi = model
    N = 5 * n + 4
    whole = np.zeros(len(c)); whole[N * week:N * week + n] = 1
    res = milp(-c, integrality=whole, bounds=Bounds(lo, hi), options=dict(time_limit=limit, mip_rel_gap=5e-4),
               constraints=[LinearConstraint(A_ub.tocsc(), -np.inf, b_ub), LinearConstraint(A_eq.tocsc(), b_eq, b_eq)])
    if res.x is None:
        raise NoPlan(res.message)
    return np.flatnonzero(res.x[N * week:N * week + n] > 0.5)


def search(X, pos, team, buy, sell, squad, wt, bench, cap_extra, st, can_buy, can_sell, wild: int | None = None,
           rounds: int = 2):
    """Best plan found: [(squad as pool indices, hits taken, bank afterwards) per week], its objective, upper bound.

    X: expected points (players x weeks); pos 0-3; buy/sell in £m; squad: pool indices of the current 15;
    wt: weight of each week; bench: (goalkeeper, outfield) bench weight per week; cap_extra: 1, or 2 for
    Triple Captain; st: PlanSettings; can_buy/can_sell: masks for banned and locked players;
    wild: which week (0, 1, …) the Wildcard is played.
    """
    n, W = X.shape
    in0 = np.zeros(n); in0[squad] = 1
    model = _model(X, pos, team, buy, sell, in0, wt, bench, cap_extra, st, can_buy, can_sell, wild)
    prices, bound, relaxed = _prices(model, n, W, st)
    args = (X, pos, team, buy, sell, squad, wt, bench, cap_extra, st, can_buy, can_sell)
    if wild is None:
        return *_beam(prices, *args), bound
    best = None
    centre = _whole_squad(model, n, W, wild)
    for _ in range(rounds):                                           # again around the best squad found so far
        path, total = _beam(_prices(model, n, W, st, wild, centre)[0], *args, wild, centre, width=30, tries=30, exact=500)
        if best is None or total > best[1]:
            best = path, total
        if set(path[wild][0]) == set(centre):
            break
        centre = path[wild][0]
    better = _improve(model, relaxed, *best, *args, wild)
    return *(better or best), bound


def _improve(model, relaxed, path, target, X, pos, team, buy, sell, squad, wt, bench, cap_extra, st, can_buy, can_sell,
             wild, limit=5.0):
    """Keep whatever the plan and the relaxed solution agree on, and solve the rest exactly.

    Returns None if that doesn't find a better plan (or not in time).
    """
    c, A_ub, b_ub, A_eq, b_eq, lo, hi = model
    n, W = X.shape
    N = 5 * n + 4
    lo, hi = lo.copy(), hi.copy()
    for w in range(W):
        here = np.zeros(n); here[path[w][0]] = 1
        same = N * w + np.flatnonzero(np.abs(relaxed[w] - here) < 1e-6)
        lo[same] = hi[same] = here[same - N * w]
    whole = np.tile(np.concatenate([np.ones(n), np.zeros(4 * n + 4)]), W)  # whole squads make the rest whole too
    res = milp(-c, integrality=whole, bounds=Bounds(lo, hi), options=dict(time_limit=limit, mip_rel_gap=2e-4),
               constraints=[LinearConstraint(A_ub.tocsc(), -np.inf, b_ub), LinearConstraint(A_eq.tocsc(), b_eq, b_eq),
                            LinearConstraint(c[None], target, np.inf)])
    if res.x is None:
        return None
    # read off the squads and work everything else out again from the rules
    path, total = [], 0.0
    sq, bank, ft, hits = np.array(squad), st.bank, st.free_transfers, 0
    for w in range(W):
        ns = np.flatnonzero(res.x[N * w:N * w + n] > 0.5)
        ns = ns[np.argsort(pos[ns], kind="stable")]
        come, go = np.setdiff1d(ns, sq), np.setdiff1d(sq, ns)
        paid = 0 if w == wild else max(len(come) - ft, 0)
        ft = min((ft if w == wild else max(ft - len(come), 0)) + 1, st.max_free_transfers)
        bank += sell[go].sum() - buy[come].sum()
        hits += paid
        total += wt[w] * (week_value(X[ns, w], bench[w], cap_extra[w]) - 4 * paid)
        path.append((ns, paid, bank))
        sq = ns
    if min(p[2] for p in path) < -1e-6 or hits > st.max_hits_total or total <= target:
        return None
    return path, total


def _beam(prices, X, pos, team, buy, sell, squad, wt, bench, cap_extra, st, can_buy, can_sell,
          wild=None, centre=None, width=60, tries=60, exact=60):
    """Go through the weeks keeping the best few squads; return the best plan's path and objective.

    width: squads kept per week; tries: ways on from each one, per number of transfers; exact: how many
    combinations of transfers to work out exactly rather than by adding up single swaps.
    """
    n, W = X.shape
    by_pos = [np.flatnonzero((pos == k) & can_buy) for k in range(4)]
    combo = {k: np.array(list(combinations(range(TOP_SWAPS[k][0]), k))) for k in TOP_SWAPS}

    needed = np.setdiff1d(np.flatnonzero(~can_sell), squad)           # "must have" players to buy in the first week

    start = np.array(sorted(squad, key=lambda p: pos[p]))
    # a state: (upper bound, points so far, squad, bank, free transfers, hits left, path)
    beam = [(0.0, 0.0, start, st.bank, st.free_transfers, st.max_hits_total, ())]
    for w in range(W):
        xw = X[:, w]
        pi, mu, nu, eta, const = prices[w] if w + 1 < W else (np.zeros(n), 0.0, 0.0, 0.0, 0.0)
        nxt: dict = {}
        if w == wild:                                                 # rebuild: start from the chosen squad
            fresh = []
            for _, g, sq, bank, ft, hl, path in beam:
                price = buy.copy(); price[sq] = sell[sq]              # keeping a player costs what selling would bring in
                ns = np.array(sorted(centre, key=lambda p: pos[p]))
                # this can be over budget; the swaps below then have to bring it back
                fresh.append((0.0, g, ns, bank + sell[sq].sum() - price[ns].sum(), ft, hl, path, price))
            beam = fresh
        most = 3 if w == wild else min(st.max_transfers_per_week, 5)
        for _, g, sq, bank, ft, hl, path, *own in beam:
            gets, costs = (own[0], own[0]) if own else (sell, buy)
            here = np.zeros(n, bool); here[sq] = True
            # every legal one-for-one swap, with this week's points worked out exactly
            slot, inn = [], []
            for k in range(4):
                cand = by_pos[k][~here[by_pos[k]]]
                sl = np.flatnonzero((SLOTS == k) & can_sell[sq])
                slot.append(np.repeat(sl, len(cand))); inn.append(np.tile(cand, len(sl)))
            slot, inn = np.concatenate(slot), np.concatenate(inn)
            out = sq[slot]
            v0 = xw[sq]
            V = np.repeat(v0[None], len(slot), 0); V[np.arange(len(slot)), slot] = xw[inn]
            now = wt[w] * week_value(v0, bench[w], cap_extra[w])
            one = wt[w] * week_value(V, bench[w], cap_extra[w])
            cash = gets[out] - costs[inn]
            later = pi[inn] - pi[out] + mu * cash
            order = np.argsort(-(one - now + later))
            nth = np.full(len(order), 99)  # 0 for the best swap for its slot, 1 for the next best, …
            worth = one - now + later - mu * cash
            for k in range(15):
                mine = np.flatnonzero(slot[order] == k)
                a, b = worth[order[mine]], cash[order[mine]]
                # skip a swap if two others for this slot are at least as good and leave at least as much money
                mine = mine[((a[:, None] <= a) & (b[:, None] <= b)).sum(1) <= 2]
                nth[mine] = np.arange(len(mine))
            hold_later = pi[sq].sum() + mu * bank
            club = np.bincount(team[sq], minlength=team.max() + 1)

            must = needed if w == 0 and w != wild else []
            sets = []
            if not len(must):
                sets.append((np.zeros((1, 0), int), np.array([now]), np.array([hold_later])))
                if most >= 1 and len(slot):
                    sets.append((np.arange(len(slot))[:, None], one, hold_later + later))
            for k in range(len(must) or 2, most + 1):
                if w != wild and k > ft + hl:
                    continue
                free = k - len(must)                                  # transfers left to choose
                top, each = TOP_SWAPS.get(free, (150, 12))
                few = order[(nth < each) & ~np.isin(inn[order], must)][:top if len(must) else None]
                c = combo[free] if free in combo else np.arange(min(top, len(few)))[:, None] if free else np.zeros((1, 0), int)
                if len(few) < top:
                    c = c[(c < len(few)).all(1)]
                c = few[c] if free else c
                if len(must):                                         # each way of fitting them in, with each choice of the rest
                    fit = np.array(list(product(*(np.flatnonzero(inn == p) for p in must))), int).reshape(-1, len(must))
                    c = np.hstack([np.repeat(fit, len(c), 0), np.tile(c, (len(fit), 1))])
                ok = bank + cash[c].sum(1) >= -1e-9
                s_, i_ = slot[c], inn[c]
                for a, b in combinations(range(k), 2):
                    ok &= (s_[:, a] != s_[:, b]) & (i_[:, a] != i_[:, b])
                if len(must):                                         # few ways may fit, so check clubs before choosing
                    here = np.repeat(club[None], len(c), 0)
                    rows = np.arange(len(c))[:, None]
                    np.subtract.at(here, (rows, team[out[c]]), 1); np.add.at(here, (rows, team[inn[c]]), 1)
                    ok &= here.max(1) <= 3
                c = c[ok]
                if not len(c):
                    continue
                rough = (one[c] - now).sum(1) + later[c].sum(1)
                some = 2000 if len(must) else exact
                if len(c) > some:                                     # the rest are worked out exactly
                    c = c[np.argpartition(-rough, some)[:some]]
                V = np.repeat(v0[None], len(c), 0)
                V[np.arange(len(c))[:, None], slot[c]] = xw[inn[c]]
                sets.append((c, wt[w] * week_value(V, bench[w], cap_extra[w]), hold_later + later[c].sum(1)))

            for c, pts, lat in sets:
                k = c.shape[1]
                paid = 0 if w == wild else max(k - ft, 0)
                if paid > hl:
                    continue
                carry = ft if w == wild else ft - k + paid
                total = g + pts - 4 * wt[w] * paid
                ub = total + lat + nu * carry + eta * (hl - paid) + const
                for j in np.argsort(-ub)[:tries]:
                    nb = bank + cash[c[j]].sum()
                    if nb < -1e-9:
                        continue
                    if k:
                        cl = club.copy(); np.subtract.at(cl, team[out[c[j]]], 1); np.add.at(cl, team[inn[c[j]]], 1)
                        if cl.max() > 3:
                            continue
                    ns = sq.copy(); ns[slot[c[j]]] = inn[c[j]]
                    nft = min(carry + 1, st.max_free_transfers)
                    key = (frozenset(ns.tolist()), nft, hl - paid)
                    old = nxt.get(key)
                    if old is None or ub[j] > old[0]:
                        nxt[key] = (ub[j], total[j], ns, nb, nft, hl - paid, path + ((ns, paid, nb),))
        if not nxt:
            raise NoPlan("no legal squad")
        beam = sorted(nxt.values(), key=lambda s: -s[0])[:width]
    best = beam[0]
    return best[6], best[1]
