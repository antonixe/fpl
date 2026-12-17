"""Captaincy simulation, ownership-aware picks, chip timing and the decision log."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

LOG_DIR = Path(__file__).resolve().parent.parent / "decisions"

RISK_MODES = {
    "Protect rank": 0.0,   # pure expected points: follow the template, avoid big swings
    "Balanced": 0.08,      # expected points, with low-owned upside as a tie-breaker
    "Chase rank": 0.3,     # reward upside the field doesn't own
}
# Why ownership is only a tie-breaker: in expectation, captaining X instead of Y gains
# xP(X) - xP(Y) against everyone, whoever owns them. Ownership changes the *spread* of
# your rank outcome, which only matters when you need to take on variance to climb.


# ---------------------------------------------------------------- simulation
def simulate(fp: pd.DataFrame, pid: int, gw: int, scoring: dict, n: int = 8000, seed: int = 1) -> np.ndarray:
    """Monte-Carlo points distribution for one player in one gameweek (sums double gameweeks)."""
    rng = np.random.default_rng(seed + pid)
    rows = fp[(fp["id"] == pid) & (fp["gw"] == gw)]
    total = np.zeros(n)
    goal_pts = scoring.get("goals_scored", {}); cs_pts = scoring.get("clean_sheets", {})
    gc_pts = scoring.get("goals_conceded", {}); dc_pts = scoring.get("defensive_contribution", {})
    for r in rows.itertuples():
        start = rng.random(n) < r.p_play_start
        sub = (~start) & (rng.random(n) < (r.p_sub_app / max(1 - r.p_play_start, 1e-9)))
        full = start & (rng.random(n) < r.p60)
        mins = np.where(full, np.maximum(r.mins_start, 60), np.where(start, 45, np.where(sub, r.mins_sub, 0)))
        on = mins / 90
        # per-90 rates implied by the (odds-blended) fixture expectations, so the mean matches xg/xa
        per90 = 90 / max(r.xmins, 1e-6)
        g = rng.poisson(r.xg * per90 * on)
        a = rng.poisson(r.xa * per90 * on)
        conc = rng.poisson(r.lam_against * np.minimum(on, 1))
        pts = np.where(mins >= 60, 2, np.where(mins > 0, 1, 0)).astype(float)
        pts += g * goal_pts.get(r.pos, 4) + a * scoring.get("assists", 3)
        pts += ((conc == 0) & (mins >= 60)) * cs_pts.get(r.pos, 0)
        pts += np.where(mins > 0, (conc // 2) * gc_pts.get(r.pos, 0), 0)
        if r.pos == "GKP":
            sv = rng.poisson(r.sv90 * r.fd * on)
            pts += sv // 3
        pts += (start & (rng.random(n) < r.p_defcon)) * dc_pts.get(r.pos, 0)
        # bonus follows returns: allocate expected bonus in proportion to attacking/defensive output
        raw = 1.0 * g + 0.6 * a + 0.5 * ((conc == 0) & (mins >= 60)) * (r.pos in ("GKP", "DEF"))
        mean_raw = raw.mean()
        pts += np.minimum(3, raw * (r.pts_bonus / mean_raw)) if mean_raw > 0 else 0
        pts -= (rng.random(n) < r.yc90 * on) * 1
        total += pts
    return total


def captain_table(players, fp, scoring, gw: int, candidates: list[int], risk: float) -> pd.DataFrame:
    rows = []
    for pid in candidates:
        sims = simulate(fp, pid, gw, scoring)
        own = players.at[pid, "selected_by_percent"] / 100
        mean = sims.mean()
        p90 = np.percentile(sims, 90)
        rows.append(dict(
            id=pid, player=players.at[pid, "web_name"], pos=players.at[pid, "pos"],
            xp=mean, haul_pct=100 * (sims >= 10).mean(), blank_pct=100 * (sims <= 2).mean(),
            ceiling=p90, owned_pct=100 * own,
            score=mean + risk * (p90 - mean) * (1 - own),
        ))
    t = pd.DataFrame(rows).sort_values("score", ascending=False).reset_index(drop=True)
    return t


def differentials(players: pd.DataFrame, max_owned: float = 10.0, n: int = 12) -> pd.DataFrame:
    d = players[(players["selected_by_percent"] < max_owned) & (players["xmins_next"] > 45)].copy()
    d["xp_per_m"] = d["xp_horizon"] / d["price"]
    return d.sort_values("xp_horizon", ascending=False).head(n)


# ---------------------------------------------------------------- fixtures
def gw_fixture_counts(fixtures: pd.DataFrame, gws) -> pd.DataFrame:
    """Number of fixtures each team has per gameweek (0 = blank, 2 = double)."""
    f = fixtures[fixtures["event"].isin(gws)]
    rows = pd.concat([f[["event", "team_h"]].rename(columns={"team_h": "team"}),
                      f[["event", "team_a"]].rename(columns={"team_a": "team"})])
    return rows.groupby(["team", "event"]).size().unstack(fill_value=0).reindex(columns=gws, fill_value=0)


# ---------------------------------------------------------------- chips
def chip_report(plan: dict, xp: pd.DataFrame, chips_available: list[str], chip_window_end: dict,
                counts: pd.DataFrame, next_gw: int) -> list[dict]:
    """Rank the weeks in the horizon for each chip still available."""
    out = []

    def usable(code):  # weeks in the horizon before this chip's window closes
        end = chip_window_end.get(code, 38)
        return [w for w in plan["weeks"] if w["gw"] <= end]

    if "3xc" in chips_available and usable("3xc"):
        best = max(usable("3xc"), key=lambda w: xp.at[w["captain"], w["gw"]])
        out.append(dict(chip="Triple Captain", gw=best["gw"],
                        value=xp.at[best["captain"], best["gw"]], player_id=best["captain"],
                        why="Highest single-player projection in your planned squad"))
    if "bboost" in chips_available and usable("bboost"):
        bb = [(w["gw"], sum(xp.at[p, w["gw"]] for p in w["bench"])) for w in usable("bboost")]
        g, v = max(bb, key=lambda t: t[1])
        out.append(dict(chip="Bench Boost", gw=g, value=v, player_id=None,
                        why="Most bench points in your planned squad"))
    for c in out:
        end = chip_window_end.get({"Triple Captain": "3xc", "Bench Boost": "bboost"}[c["chip"]])
        c["expires"] = end
        doubles = int((counts[c["gw"]] >= 2).sum()) if c["gw"] in counts else 0
        c["doubles"] = doubles
    return out


# ---------------------------------------------------------------- decision log
def log_decision(entry_id: int, gw: int, record: dict):
    LOG_DIR.mkdir(exist_ok=True)
    path = LOG_DIR / f"{entry_id}.jsonl"
    record = {**record, "entry": entry_id, "gw": gw, "saved_at": datetime.now(timezone.utc).isoformat()}
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")


def load_decisions(entry_id: int) -> pd.DataFrame:
    path = LOG_DIR / f"{entry_id}.jsonl"
    if not path.exists():
        return pd.DataFrame()
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    df = pd.DataFrame(rows)
    return df.sort_values("saved_at").groupby("gw").tail(1)  # latest plan saved per gameweek
