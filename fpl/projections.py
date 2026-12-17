"""Expected-points model.

Pipeline
--------
1. Team ratings: attack/defence strengths fitted to time-weighted match xG
   (blended with real goals), with a home-advantage factor.
2. Player rates: per-90 xG, xA, saves, bonus and cards, time-weighted,
   adjusted for opponent strength, and shrunk toward a price/position prior
   so that short hot streaks don't dominate (regression to the mean).
3. Minutes model: start probability, minutes when starting, chance of a
   sub appearance, times availability (injury/suspension flags).
4. Per-fixture expected points for every player under this season's scoring
   rules (incl. defensive contribution), summed per gameweek so double and
   blank gameweeks are handled naturally.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .data import Season

GOALS_FOR_XG_BLEND = 0.65     # weight on xG vs real goals for team ratings
TEAM_HALF_LIFE = 8            # gameweeks
RATE_HALF_LIFE = 10           # gameweeks, for player per-90 rates
MINS_HALF_LIFE = 3            # matches, for start probability (rotation reacts fast)
PRIOR_MINUTES = 600           # strength of price/position prior on per-90 rates
DEFCON_THRESHOLD = {"GKP": 99, "DEF": 10, "MID": 12, "FWD": 12}


# ---------------------------------------------------------------- utilities
def _poisson_pmf(lam, kmax=12):
    lam = np.asarray(lam, dtype=float)[..., None]
    k = np.arange(kmax + 1)
    logp = -lam + k * np.log(np.maximum(lam, 1e-12)) - np.array([math.lgamma(i + 1) for i in k])
    return np.exp(logp)


def expected_floor_div(lam, d, kmax=15):
    """E[floor(X/d)] for X ~ Poisson(lam), vectorised."""
    p = _poisson_pmf(lam, kmax)
    return (p * (np.arange(kmax + 1) // d)).sum(-1)


def prob_at_least(lam, thr, kmax=40):
    p = _poisson_pmf(lam, kmax)
    return p[..., thr:].sum(-1)


# ---------------------------------------------------------------- team model
def team_ratings(season: Season) -> tuple[pd.DataFrame, float, float]:
    """Return (ratings df indexed by team id with att/def, mu, home_adv)."""
    fx = season.fixtures
    done = fx[fx["finished"] == True].copy()  # noqa: E712
    h = season.history
    team_ids = season.teams["id"].tolist()

    if len(done) == 0 or len(h) == 0:
        r = pd.DataFrame({"att": 1.0, "def": 1.0}, index=team_ids)
        return r, 1.35, 1.1

    xg = h.groupby(["fixture", "team"])["expected_goals"].sum()
    done["xg_h"] = [xg.get((f, t), np.nan) for f, t in zip(done["id"], done["team_h"])]
    done["xg_a"] = [xg.get((f, t), np.nan) for f, t in zip(done["id"], done["team_a"])]
    done["xg_h"] = done["xg_h"].fillna(done["team_h_score"])
    done["xg_a"] = done["xg_a"].fillna(done["team_a_score"])
    b = GOALS_FOR_XG_BLEND
    done["y_h"] = b * done["xg_h"] + (1 - b) * done["team_h_score"]
    done["y_a"] = b * done["xg_a"] + (1 - b) * done["team_a_score"]
    done["w"] = 0.5 ** ((season.current_gw - done["event"]) / TEAM_HALF_LIFE)

    W = done["w"].sum()
    mu = float(((done["y_h"] + done["y_a"]) * done["w"]).sum() / (2 * W))
    home_adv = float((done["y_h"] * done["w"]).sum() / max((done["y_a"] * done["w"]).sum(), 1e-6))
    home_adv = float(np.clip(home_adv, 1.0, 1.4))
    hh, ha = math.sqrt(home_adv), 1 / math.sqrt(home_adv)

    att = {t: 1.0 for t in team_ids}
    dfn = {t: 1.0 for t in team_ids}
    prior_w = 3.0  # pseudo-matches at league average
    for _ in range(60):
        num_a = {t: prior_w * mu for t in team_ids}
        den_a = {t: prior_w * mu for t in team_ids}
        num_d = {t: prior_w * mu for t in team_ids}
        den_d = {t: prior_w * mu for t in team_ids}
        for th, ta, yh, ya, w in done[["team_h", "team_a", "y_h", "y_a", "w"]].itertuples(index=False):
            num_a[th] += w * yh; den_a[th] += w * mu * hh * dfn[ta]
            num_a[ta] += w * ya; den_a[ta] += w * mu * ha * dfn[th]
            num_d[th] += w * ya; den_d[th] += w * mu * ha * att[ta]
            num_d[ta] += w * yh; den_d[ta] += w * mu * hh * att[th]
        att = {t: num_a[t] / den_a[t] for t in team_ids}
        dfn = {t: num_d[t] / den_d[t] for t in team_ids}
        ma, md = np.mean(list(att.values())), np.mean(list(dfn.values()))
        att = {t: v / ma for t, v in att.items()}
        dfn = {t: v / md for t, v in dfn.items()}

    r = pd.DataFrame({"att": att, "def": dfn})
    return r, mu, home_adv


def fixture_lambdas(season: Season, ratings, mu, home_adv, gws) -> pd.DataFrame:
    """One row per (team, fixture) in the given gameweeks with expected goals for/against."""
    fx = season.fixtures
    fx = fx[fx["event"].isin(gws)]
    hh, ha = math.sqrt(home_adv), 1 / math.sqrt(home_adv)
    rows = []
    for f in fx.itertuples():
        th, ta = f.team_h, f.team_a
        lh = mu * hh * ratings.at[th, "att"] * ratings.at[ta, "def"]
        la = mu * ha * ratings.at[ta, "att"] * ratings.at[th, "def"]
        rows.append(dict(fixture=f.id, gw=int(f.event), team=th, opp=ta, home=True, lam_for=lh, lam_against=la,
                         fa=hh * ratings.at[ta, "def"], fd=ha * ratings.at[ta, "att"]))
        rows.append(dict(fixture=f.id, gw=int(f.event), team=ta, opp=th, home=False, lam_for=la, lam_against=lh,
                         fa=ha * ratings.at[th, "def"], fd=hh * ratings.at[th, "att"]))
    # fa: multiplier on a player's neutral attacking rate in this fixture
    # fd: multiplier on opponent shot volume (for goalkeeper saves)
    return pd.DataFrame(rows)


# ---------------------------------------------------------------- player model
def _price_prior(players: pd.DataFrame, col90: str) -> pd.Series:
    """Per-90 prior from a per-position linear fit on price (players with decent minutes)."""
    prior = pd.Series(0.0, index=players.index)
    for pos, g in players.groupby("pos"):
        fit = g[g["w_min"] >= 450]
        if len(fit) >= 8 and fit["price"].std() > 0:
            b, a = np.polyfit(fit["price"], fit[col90], 1, w=np.sqrt(fit["w_min"]))
            prior[g.index] = np.clip(a + b * g["price"], 0.0, None)
        else:
            prior[g.index] = max(fit[col90].mean() if len(fit) else 0.0, 0.0)
    return prior


def player_model(season: Season, ratings, mu, home_adv) -> pd.DataFrame:
    p = season.players.copy().set_index("id")
    h = season.history.copy()
    hh, ha = math.sqrt(home_adv), 1 / math.sqrt(home_adv)

    if len(h):
        h["opp_def"] = h["opponent_team"].map(ratings["def"])
        h["opp_att"] = h["opponent_team"].map(ratings["att"])
        h["fa"] = np.where(h["was_home"], hh, ha) * h["opp_def"]
        h["fd"] = np.where(h["was_home"], ha, hh) * h["opp_att"]
        h["w"] = 0.5 ** ((season.current_gw - h["gw"]) / RATE_HALF_LIFE)
        h["wm"] = h["w"] * h["minutes"]
        # opponent-adjusted contributions
        h["xg_n"] = h["expected_goals"] / h["fa"]
        h["xa_n"] = h["expected_assists"] / h["fa"]
        h["sv_n"] = h["saves"] / h["fd"]
        for c in ["xg_n", "xa_n", "sv_n", "bonus", "yellow_cards", "defensive_contribution"]:
            h["w_" + c] = h["w"] * h[c]
        agg = h.groupby("player_id")[["wm", "w_xg_n", "w_xa_n", "w_sv_n", "w_bonus",
                                      "w_yellow_cards", "w_defensive_contribution"]].sum()
        p = p.join(agg)
    for c in ["wm", "w_xg_n", "w_xa_n", "w_sv_n", "w_bonus", "w_yellow_cards", "w_defensive_contribution"]:
        if c not in p:
            p[c] = 0.0
    p[["wm", "w_xg_n", "w_xa_n", "w_sv_n", "w_bonus", "w_yellow_cards", "w_defensive_contribution"]] = \
        p[["wm", "w_xg_n", "w_xa_n", "w_sv_n", "w_bonus", "w_yellow_cards", "w_defensive_contribution"]].fillna(0.0)
    p["w_min"] = p["wm"]
    safe = p["w_min"].clip(lower=1)
    raw = {
        "xg90": p["w_xg_n"] / safe * 90,
        "xa90": p["w_xa_n"] / safe * 90,
        "sv90": p["w_sv_n"] / safe * 90,
        "bonus90": p["w_bonus"] / safe * 90,
        "yc90": p["w_yellow_cards"] / safe * 90,
        "dc90": p["w_defensive_contribution"] / safe * 90,
    }
    for k, v in raw.items():
        p[k + "_raw"] = v.where(p["w_min"] > 0, 0.0)

    # shrink toward price/position priors (regression to the mean)
    k = PRIOR_MINUTES
    for col in ["xg90", "xa90", "bonus90", "sv90", "dc90"]:
        prior = _price_prior(p.assign(**{col: p[col + "_raw"]}), col)
        p[col] = (p[col + "_raw"] * p["w_min"] + prior * k) / (p["w_min"] + k)
    pos_yc = p.groupby("pos")["yc90_raw"].transform(lambda s: s[p.loc[s.index, "w_min"] > 450].mean())
    p["yc90"] = (p["yc90_raw"] * p["w_min"] + pos_yc.fillna(0.15) * k) / (p["w_min"] + k)

    p = p.join(_minutes_model(season, h if len(h) else None, p))
    p = p.join(_defcon_model(h if len(h) else None, p))
    return p


def _minutes_model(season: Season, h, p) -> pd.DataFrame:
    out = pd.DataFrame(index=p.index)
    out["p_start"] = 0.05
    out["mins_start"] = 80.0
    out["p60"] = 0.85
    out["p_sub"] = 0.2
    out["mins_sub"] = 20.0
    if h is not None:
        h = h.sort_values(["player_id", "kickoff_time"])
        h["k"] = h.groupby("player_id").cumcount(ascending=False)  # 0 = most recent match
        h = h[h["k"] < 10].copy()
        h["mw"] = 0.5 ** (h["k"] / MINS_HALF_LIFE)
        h["is_start"] = (h["starts"] > 0).astype(float)
        h["is_sub"] = ((h["starts"] == 0) & (h["minutes"] > 0)).astype(float)
        g = h.groupby("player_id")
        sw = g["mw"].sum()
        ps = (h["mw"] * h["is_start"]).groupby(h["player_id"]).sum()
        out.loc[sw.index, "p_start"] = ((ps + 0.3 * 0.3) / (sw + 0.3)).clip(0, 0.97)

        st = h[h["is_start"] == 1]
        if len(st):
            gs = st.groupby("player_id")
            msw = gs["mw"].sum()
            out.loc[msw.index, "mins_start"] = ((st["mw"] * st["minutes"]).groupby(st["player_id"]).sum() / msw).clip(30, 90)
            out.loc[msw.index, "p60"] = (((st["mw"] * (st["minutes"] >= 60)).groupby(st["player_id"]).sum() + 0.85)
                                         / (msw + 1)).clip(0.2, 0.99)
        ns = h[h["is_start"] == 0]
        if len(ns):
            nsw = ns.groupby("player_id")["mw"].sum()
            out.loc[nsw.index, "p_sub"] = (((ns["mw"] * ns["is_sub"]).groupby(ns["player_id"]).sum() + 0.2)
                                           / (nsw + 1)).clip(0, 0.95)
            sb = ns[ns["is_sub"] == 1]
            if len(sb):
                out.loc[sb["player_id"].unique(), "mins_sub"] = sb.groupby("player_id")["minutes"].mean().clip(5, 45)

    # availability from injury/suspension flags
    status = p["status"]
    chance = p["chance_of_playing_next_round"]
    avail = pd.Series(1.0, index=p.index)
    avail = avail.where(chance.isna(), chance / 100.0)
    avail = avail.where(~(chance.isna() & status.isin(["i", "s", "n"])), 0.0)
    avail[status == "u"] = 0.0
    out["avail"] = avail
    out["gone"] = (status == "u")
    return out


def _defcon_model(h, p) -> pd.DataFrame:
    """Probability of hitting the defensive-contribution threshold in a start."""
    out = pd.DataFrame(index=p.index)
    thr = p["pos"].map(DEFCON_THRESHOLD)
    # Poisson estimate from the (shrunk) per-90 rate as a prior
    lam = p["dc90"] * p["mins_start"].fillna(80) / 90 if "mins_start" in p else p["dc90"] * 80 / 90
    prior = np.array([prob_at_least(l, int(t)) if t < 50 else 0.0 for l, t in zip(lam, thr)])
    out["p_defcon"] = prior
    if h is not None and "defensive_contribution" in h:
        st = h[h["starts"] > 0].copy()
        st["thr"] = st["player_id"].map(thr)
        st["hit"] = (st["defensive_contribution"] >= st["thr"]).astype(float)
        hits = (st["w"] * st["hit"]).groupby(st["player_id"]).sum()
        n = st.groupby("player_id")["w"].sum()
        emp_prior = pd.Series(prior, index=p.index)
        idx = n.index.intersection(p.index)
        out.loc[idx, "p_defcon"] = (hits[idx] + 3 * emp_prior[idx]) / (n[idx] + 3)
    out.loc[p["pos"] == "GKP", "p_defcon"] = 0.0
    return out


# ---------------------------------------------------------------- expected points
def availability_for(p: pd.DataFrame, offset: int) -> pd.Series:
    """Injured players gradually return over later gameweeks; departed players never do."""
    a = p["avail"]
    recov = min(1.0, 0.35 * offset)
    out = a + (1 - a) * recov
    out[p["gone"]] = 0.0
    return out


def fixture_points(p: pd.DataFrame, lam: pd.DataFrame, scoring: dict, next_gw: int, mu: float,
                   ratings: pd.DataFrame) -> pd.DataFrame:
    """Expected points per player per fixture, with component breakdown."""
    sc = scoring
    goal_pts = {k: v for k, v in sc.get("goals_scored", {"GKP": 10, "DEF": 6, "MID": 5, "FWD": 4}).items()}
    cs_pts = sc.get("clean_sheets", {"GKP": 4, "DEF": 4, "MID": 1, "FWD": 0})
    gc_pts = sc.get("goals_conceded", {"GKP": -1, "DEF": -1, "MID": 0, "FWD": 0})
    dc_pts = sc.get("defensive_contribution", {"GKP": 0, "DEF": 2, "MID": 2, "FWD": 2})
    a_pts = sc.get("assists", 3)
    sv_pts = sc.get("saves", 1)
    yc_pts = sc.get("yellow_cards", -1)

    base = p.reset_index()  # index is the player id
    m = base.merge(lam, on="team", how="inner")
    m["offset"] = m["gw"] - next_gw
    av = pd.Series(1.0, index=m.index)
    for off, g in m.groupby("offset"):
        pp = p.loc[g["id"]]
        av[g.index] = availability_for(pp, int(off)).values
    m["avail_gw"] = av

    m["p_play_start"] = m["avail_gw"] * m["p_start"]
    m["p_sub_app"] = m["avail_gw"] * (1 - m["p_start"]) * m["p_sub"]
    m["xmins"] = m["p_play_start"] * m["mins_start"] + m["p_sub_app"] * m["mins_sub"]
    on = m["xmins"] / 90

    m["pts_app"] = m["p_play_start"] * (2 * m["p60"] + (1 - m["p60"])) + m["p_sub_app"]
    m["xg"] = m["xg90"] * m["fa"] * on
    m["xa"] = m["xa90"] * m["fa"] * on
    m["pts_goals"] = m["xg"] * m["pos"].map(goal_pts)
    m["pts_assists"] = m["xa"] * a_pts
    frac = (m["mins_start"] / 90).clip(upper=1)
    m["p_cs"] = np.exp(-m["lam_against"] * frac)
    m["pts_cs"] = m["p_play_start"] * m["p60"] * m["p_cs"] * m["pos"].map(cs_pts)
    gc = expected_floor_div(m["lam_against"].values * frac.values, 2)
    m["pts_gc"] = m["p_play_start"] * gc * m["pos"].map(gc_pts)
    sv = m["sv90"] * m["fd"] * (m["mins_start"] / 90)
    m["pts_saves"] = m["p_play_start"] * expected_floor_div(sv.values, 3) * sv_pts * (m["pos"] == "GKP")
    m["pts_defcon"] = m["p_play_start"] * m["p_defcon"] * m["pos"].map(dc_pts)
    m["pts_bonus"] = m["bonus90"] * np.sqrt(m["fa"]) * on
    m["pts_cards"] = m["yc90"] * on * yc_pts
    comp = ["pts_app", "pts_goals", "pts_assists", "pts_cs", "pts_gc", "pts_saves", "pts_defcon", "pts_bonus", "pts_cards"]
    m["xp"] = m[comp].sum(axis=1)
    return m


ODDS_TEAM_WEIGHT = 0.75     # share of team expected goals taken from match odds
ODDS_PLAYER_WEIGHT = 0.60   # share of player xG taken from goalscorer odds


def apply_match_odds(lam: pd.DataFrame, match: pd.DataFrame, w: float = ODDS_TEAM_WEIGHT) -> pd.DataFrame:
    """Blend odds-implied team expected goals into the fixture table."""
    lam = lam.copy()
    lam["lam_for_model"], lam["lam_against_model"] = lam["lam_for"], lam["lam_against"]
    lam["odds"] = False
    if match is None or match.empty:
        return lam
    mi = match.set_index("fixture")
    for i, r in lam.iterrows():
        if r["fixture"] not in mi.index:
            continue
        o = mi.loc[r["fixture"]]
        o_for, o_against = (o["lam_home"], o["lam_away"]) if r["home"] else (o["lam_away"], o["lam_home"])
        new_for = w * o_for + (1 - w) * r["lam_for"]
        new_against = w * o_against + (1 - w) * r["lam_against"]
        lam.at[i, "fa"] = r["fa"] * new_for / r["lam_for"]
        lam.at[i, "fd"] = r["fd"] * new_against / r["lam_against"]
        lam.at[i, "lam_for"], lam.at[i, "lam_against"] = new_for, new_against
        lam.at[i, "odds"] = True
    return lam


def apply_scorer_odds(fp: pd.DataFrame, scorers: pd.DataFrame, scoring: dict,
                      w: float = ODDS_PLAYER_WEIGHT) -> pd.DataFrame:
    """Blend anytime-goalscorer odds into player xG.

    Bookmaker prices include a margin and assume the player plays. We convert each price to
    goals-if-playing (-ln(1-p)), weight by our minutes model, then scale each team so the
    listed players account for ~95% of the team's expected goals: that removes the margin.
    """
    fp = fp.copy()
    fp["xg_model"] = fp["xg"]
    fp["p_anytime"] = np.nan
    if scorers is None or scorers.empty:
        return fp
    m = fp.reset_index().merge(scorers[["id", "fixture", "p_anytime_raw"]], on=["id", "fixture"], how="inner")
    if m.empty:
        return fp
    m["g_raw"] = -np.log(1 - m["p_anytime_raw"].clip(upper=0.95))
    m["play_w"] = m["p_play_start"] + m["p_sub_app"] * (m["mins_sub"] / m["mins_start"].clip(lower=30))
    m["g_eff"] = m["g_raw"] * m["play_w"]
    tot = m.groupby(["fixture", "team"]).agg(g=("g_eff", "sum"), lam=("lam_for", "first"))
    tot["k"] = (0.95 * tot["lam"] / tot["g"].clip(lower=1e-6)).clip(0.5, 1.3)
    m = m.join(tot["k"], on=["fixture", "team"])
    m["xg_odds"] = m["k"] * m["g_eff"]
    m["p_fair"] = 1 - np.exp(-m["k"] * m["g_raw"])
    idx = m["index"]
    fp.loc[idx, "xg"] = (w * m["xg_odds"] + (1 - w) * m["xg_model"]).values
    fp.loc[idx, "p_anytime"] = m["p_fair"].values
    goal_pts = scoring.get("goals_scored", {"GKP": 10, "DEF": 6, "MID": 5, "FWD": 4})
    old = fp.loc[idx, "pts_goals"]
    fp.loc[idx, "pts_goals"] = fp.loc[idx, "xg"] * fp.loc[idx, "pos"].map(goal_pts)
    fp.loc[idx, "xp"] += fp.loc[idx, "pts_goals"] - old
    return fp


def build_projections(season: Season, horizon: int = 6, odds_match: pd.DataFrame | None = None,
                      odds_scorers: pd.DataFrame | None = None):
    """Return (player table, per-fixture table, xp matrix [player x gw], team ratings, fixture lambdas)."""
    ratings, mu, home_adv = team_ratings(season)
    gws = list(range(season.next_gw, min(season.next_gw + horizon, 39)))
    lam = fixture_lambdas(season, ratings, mu, home_adv, gws)
    lam = apply_match_odds(lam, odds_match)
    p = player_model(season, ratings, mu, home_adv)
    fp = fixture_points(p, lam, season.scoring, season.next_gw, mu, ratings)
    fp = apply_scorer_odds(fp, odds_scorers, season.scoring)
    xp = fp.pivot_table(index="id", columns="gw", values="xp", aggfunc="sum").reindex(columns=gws).fillna(0.0)
    xp = xp.reindex(p.index).fillna(0.0)
    p["xp_next"] = xp[gws[0]] if gws else 0.0
    p["xp_horizon"] = xp.sum(axis=1)
    nxt = fp[fp["gw"] == season.next_gw]
    p["xmins_next"] = nxt.groupby("id")["xmins"].sum().reindex(p.index).fillna(0)
    p["p_anytime_next"] = nxt.groupby("id")["p_anytime"].max().reindex(p.index)
    ratings = ratings.join(season.teams.set_index("id")[["name", "short_name"]])
    return dict(players=p, fixtures=fp, xp=xp, ratings=ratings, lam=lam, mu=mu, home_adv=home_adv, gws=gws)
