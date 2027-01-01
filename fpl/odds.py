"""Bookmaker odds from The Odds API (the-odds-api.com), turned into FPL inputs.

* Match odds (1X2 + over/under) -> expected goals for each team in each fixture.
* Anytime-goalscorer odds       -> each player's share of their team's goals.

Markets aggregate injury news, team news, tactics and form better than any public
model, so these override (blend with) the xG model where available.

Credit usage (free tier = 500/month): match odds cost 2 per refresh;
goalscorer odds cost 1 per match. Everything is cached on disk to save credits.
"""
from __future__ import annotations

import difflib
import hashlib
import json
import math
import os
import re
import threading
import time
import tomllib
import unicodedata
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import requests
from scipy.optimize import minimize

from .paths import DATA_DIR, ROOT

BASE = "https://api.the-odds-api.com/v4/"
SPORT = "soccer_epl"
CACHE_DIR = DATA_DIR / ".cache" / "odds"
QUOTA_FILE = CACHE_DIR / "quota.json"
_quota_lock = threading.Lock()

TEAM_ALIASES = {
    "brighton and hove albion": "Brighton", "manchester city": "Man City", "manchester united": "Man Utd",
    "tottenham hotspur": "Spurs", "nottingham forest": "Nott'm Forest", "newcastle united": "Newcastle",
    "wolverhampton wanderers": "Wolves", "leeds united": "Leeds", "ipswich town": "Ipswich",
    "hull city": "Hull", "coventry city": "Coventry", "west ham united": "West Ham",
    "leicester city": "Leicester", "sheffield united": "Sheffield Utd", "luton town": "Luton",
    "afc bournemouth": "Bournemouth", "norwich city": "Norwich", "stoke city": "Stoke",
    "west bromwich albion": "West Brom", "cardiff city": "Cardiff", "swansea city": "Swansea",
}


class OddsError(RuntimeError):
    pass


# ---------------------------------------------------------------- key + http
def api_key() -> str | None:
    key = os.environ.get("ODDS_API_KEY")
    if key:
        return key.strip()
    f = ROOT / ".streamlit" / "secrets.toml"
    if f.exists():
        try:
            return tomllib.loads(f.read_text(encoding="utf-8")).get("ODDS_API_KEY")
        except Exception:
            return None
    return None


def quota() -> dict:
    if QUOTA_FILE.exists():
        return json.loads(QUOTA_FILE.read_text())
    return {}


def _get(path: str, params: dict, ttl: int):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    ident = path + json.dumps(params, sort_keys=True)
    cp = CACHE_DIR / (hashlib.md5(ident.encode()).hexdigest() + ".json")
    if ttl and cp.exists() and time.time() - cp.stat().st_mtime < ttl:
        return json.loads(cp.read_text(encoding="utf-8"))
    key = api_key()
    if not key:
        raise OddsError("No Odds API key configured (set ODDS_API_KEY in .streamlit/secrets.toml).")
    r = None
    for attempt in range(3):
        try:
            r = requests.get(BASE + path, params={**params, "apiKey": key}, timeout=30)
            break
        except requests.RequestException:
            time.sleep(2 * (attempt + 1))
    if r is None:
        # never surface the request URL: it contains the API key
        if cp.exists():
            return json.loads(cp.read_text(encoding="utf-8"))
        raise OddsError("Couldn't reach The Odds API (network problem). Using the model without odds.")
    rem, used = r.headers.get("x-requests-remaining"), r.headers.get("x-requests-used")
    if rem is not None:
        now = {"remaining": int(float(rem)), "used": int(float(used or 0)), "checked": time.strftime("%Y-%m-%d %H:%M")}
        with _quota_lock:  # answers to parallel requests can arrive out of order: keep the lowest count
            old = quota()
            if old.get("checked") != now["checked"] or now["remaining"] < old["remaining"]:
                QUOTA_FILE.write_text(json.dumps(now))
    if r.status_code == 401:
        raise OddsError("The Odds API rejected the key (401). Check ODDS_API_KEY.")
    if r.status_code == 429 or (rem is not None and float(rem) <= 0):
        if cp.exists():
            return json.loads(cp.read_text(encoding="utf-8"))
        raise OddsError("Odds API credits are used up for this month.")
    if r.status_code == 422:
        return []  # market not offered for this event
    if r.status_code >= 400:
        if cp.exists():
            return json.loads(cp.read_text(encoding="utf-8"))
        raise OddsError(f"The Odds API returned an error ({r.status_code}).")
    data = r.json()
    cp.write_text(json.dumps(data), encoding="utf-8")
    return data


# ---------------------------------------------------------------- matching helpers
def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", s).strip()


def map_team(name: str, teams: pd.DataFrame) -> int | None:
    n = _norm(name)
    target = TEAM_ALIASES.get(n)
    names = {(_norm(r.name)): r.id for r in teams.itertuples()}
    if target and _norm(target) in names:
        return names[_norm(target)]
    if n in names:
        return names[n]
    short = n.replace(" fc", "").replace("afc ", "")
    m = difflib.get_close_matches(short, list(names), n=1, cutoff=0.6)
    return names[m[0]] if m else None


def match_events(events: list, season) -> dict:
    """{odds event id: FPL fixture id} for upcoming fixtures."""
    fx = season.fixtures
    fx = fx[(fx["finished"] == False) & fx["event"].notna()].copy()  # noqa: E712
    fx["kick"] = pd.to_datetime(fx["kickoff_time"], utc=True)
    out = {}
    for e in events:
        h, a = map_team(e["home_team"], season.teams), map_team(e["away_team"], season.teams)
        if h is None or a is None:
            continue
        cand = fx[(fx["team_h"] == h) & (fx["team_a"] == a)]
        if cand.empty:
            continue
        t = pd.Timestamp(e["commence_time"])
        cand = cand.assign(diff=(cand["kick"] - t).abs())
        best = cand.nsmallest(1, "diff").iloc[0]
        if best["diff"] <= pd.Timedelta(days=4):
            out[e["id"]] = int(best["id"])
    return out


# ---------------------------------------------------------------- match odds -> team xG
def _devig(prices: list[float]) -> list[float]:
    inv = [1 / p for p in prices]
    s = sum(inv)
    return [x / s for x in inv]


def _consensus(event) -> dict:
    """Average de-vigged probabilities across bookmakers."""
    h2h, totals = [], {}
    for b in event.get("bookmakers", []):
        for m in b["markets"]:
            if m["key"] == "h2h":
                d = {o["name"]: o["price"] for o in m["outcomes"]}
                if event["home_team"] in d and event["away_team"] in d and "Draw" in d:
                    h2h.append(_devig([d[event["home_team"]], d["Draw"], d[event["away_team"]]]))
            elif m["key"] == "totals":
                o = {x["name"]: x for x in m["outcomes"]}
                if "Over" in o and "Under" in o:
                    line = o["Over"].get("point")
                    if line is None or (line * 4) % 2 == 1:  # skip quarter lines (2.25, 2.75…)
                        continue
                    pov, _ = _devig([o["Over"]["price"], o["Under"]["price"]])
                    totals.setdefault(line, []).append(pov)
    res = {"n_books": len(event.get("bookmakers", []))}
    if h2h:
        res["h2h"] = np.mean(h2h, axis=0)
    res["totals"] = {k: float(np.mean(v)) for k, v in totals.items()}
    return res


def _model_probs(lh, la, lines, kmax=10):
    k = np.arange(kmax + 1)
    ph = np.exp(-lh) * lh ** k / np.array([math.factorial(i) for i in k])
    pa = np.exp(-la) * la ** k / np.array([math.factorial(i) for i in k])
    grid = np.outer(ph, pa)
    home = np.tril(grid, -1).sum()
    draw = np.trace(grid)
    away = np.triu(grid, 1).sum()
    tot = np.add.outer(k, k)
    over = {}
    for line in lines:
        win = grid[tot > line].sum()
        lose = grid[tot < line].sum()
        over[line] = win / max(win + lose, 1e-9)  # pushes on whole lines are refunded
    return np.array([home, draw, away]), over


def implied_xg(event) -> dict | None:
    c = _consensus(event)
    if "h2h" not in c and not c["totals"]:
        return None
    lines = list(c["totals"])

    def loss(x):
        lh, la = np.exp(x)
        p, ov = _model_probs(lh, la, lines)
        err = 0.0
        if "h2h" in c:
            err += ((p - c["h2h"]) ** 2).sum()
        for line in lines:
            err += 1.5 * (ov[line] - c["totals"][line]) ** 2
        return err

    best = minimize(loss, x0=np.log([1.4, 1.2]), method="Nelder-Mead", options={"xatol": 1e-4, "fatol": 1e-8})
    lh, la = np.exp(best.x)
    out = {"lam_home": float(lh), "lam_away": float(la), "books": c["n_books"]}
    if "h2h" in c:
        out["p_home"], out["p_draw"], out["p_away"] = map(float, c["h2h"])
    return out


def match_xg(season, ttl: int = 3 * 3600) -> pd.DataFrame:
    """One row per matched upcoming fixture with odds-implied expected goals."""
    events = _get(f"sports/{SPORT}/odds", {"regions": "uk", "markets": "h2h,totals", "oddsFormat": "decimal"}, ttl)
    m = match_events(events, season)
    rows = []
    for e in events:
        if e["id"] not in m:
            continue
        x = implied_xg(e)
        if x:
            rows.append({"event_id": e["id"], "fixture": m[e["id"]], "commence": e["commence_time"], **x})
    return pd.DataFrame(rows)


# ---------------------------------------------------------------- goalscorer odds -> player share
def _player_lookup(players: pd.DataFrame, team_ids):
    pl = players[players["team"].isin(team_ids)]
    keys = {}
    for pid, r in pl.iterrows():
        first, second = _norm(str(r["first_name"])), _norm(str(r["second_name"]))
        for k in {f"{first} {second}", _norm(str(r["web_name"])), _norm(str(r.get("known_name") or "")),
                  second, f"{first.split(' ')[0]} {second.split(' ')[-1]}" if first and second else ""}:
            if k:
                keys.setdefault(k, set()).add(pid)
    return keys


def _match_player(name: str, keys: dict) -> int | None:
    n = _norm(name)
    for cand in (n, n.split(" ")[-1]):
        ids = keys.get(cand)
        if ids and len(ids) == 1:
            return next(iter(ids))
    close = difflib.get_close_matches(n, list(keys), n=1, cutoff=0.82)
    if close and len(keys[close[0]]) == 1:
        return next(iter(keys[close[0]]))
    return None


def scorer_odds(season, event_ids: dict, ttl: int = 6 * 3600) -> pd.DataFrame:
    """Anytime-goalscorer probabilities for the given {event_id: fixture_id}.

    Returns rows (id, fixture, p_anytime_raw) with bookmaker margin still included;
    the projection step removes the margin by scaling each team's total to the match odds.
    """
    pl = season.players.set_index("id")
    fx = season.fixtures.set_index("id")
    rows = []

    def prices(eid):
        return _get(f"sports/{SPORT}/events/{eid}/odds",
                    {"regions": "uk", "markets": "player_goal_scorer_anytime", "oddsFormat": "decimal"}, ttl)

    with ThreadPoolExecutor(max_workers=5) as ex:  # one request per match
        answers = list(ex.map(prices, event_ids))
    for fid, data in zip(event_ids.values(), answers):
        if not data or not isinstance(data, dict):
            continue
        keys = _player_lookup(pl, [fx.at[fid, "team_h"], fx.at[fid, "team_a"]])
        probs = {}
        for b in data.get("bookmakers", []):
            for m in b["markets"]:
                if m["key"] != "player_goal_scorer_anytime":
                    continue
                for o in m["outcomes"]:
                    if o.get("name", "Yes") != "Yes" or not o.get("description"):
                        continue
                    probs.setdefault(o["description"], []).append(1 / o["price"])
        for nm, ps in probs.items():
            pid = _match_player(nm, keys)
            if pid is not None:
                rows.append({"id": pid, "fixture": fid, "p_anytime_raw": float(np.median(ps)), "odds_name": nm})
    df = pd.DataFrame(rows)
    if len(df):
        df = df.sort_values("p_anytime_raw", ascending=False).drop_duplicates(["id", "fixture"])
    return df
