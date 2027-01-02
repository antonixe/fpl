"""Bookmaker odds from The Odds API (the-odds-api.com), turned into FPL inputs.

* Match odds (1X2 + over/under) -> expected goals for each team in each fixture.
* Anytime-goalscorer odds       -> each player's share of their team's goals.

Markets aggregate injury news, team news, tactics and form better than any public
model, so these override (blend with) the xG model where available.

Credit usage (free tier = 500/month): match odds cost 2 per refresh;
goalscorer odds cost 1 per match. To save credits, answers are kept on disk, shared
between servers (shared.py) and refreshed more often as the deadline gets closer.
"""
from __future__ import annotations

import contextvars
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
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import requests
from scipy.optimize import minimize

from . import shared
from .paths import DATA_DIR, ROOT

BASE = "https://api.the-odds-api.com/v4/"
SPORT = "soccer_epl"
CACHE_DIR = DATA_DIR / ".cache" / "odds"
QUOTA_FILE = CACHE_DIR / "quota.json"
_quota_lock = threading.Lock()

# hours to the deadline (at least), then how many hours to keep match odds and goalscorer odds
MAX_AGE = ((72, 24, 48), (24, 12, 24), (6, 6, 12), (-math.inf, 3, 6))
UNPRICED_AGE = 3 * 3600
KEEP = 7 * 24 * 3600     # older answers are still useful if credits run out
CREDITS_PER_DAY = 16     # the free 500 a month, spread evenly
NO_CREDITS = "Odds API credits are used up for this month."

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
    """Credits left, as of the last request made by this server or (see _sync_quota) any other."""
    try:
        return json.loads(QUOTA_FILE.read_text())
    except (OSError, ValueError):
        return {}


def _save_quota(now: dict):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    QUOTA_FILE.write_text(json.dumps(now))


def _sync_quota():
    """Take over the count from the other servers if theirs is more recent."""
    theirs = shared.get("quota")
    with _quota_lock:
        if theirs and theirs.get("at", 0) > quota().get("at", 0):
            _save_quota(theirs)


def _note_quota(remaining: str, used: str | None):
    now = {"remaining": int(float(remaining)), "used": int(float(used or 0)),
           "checked": time.strftime("%Y-%m-%d %H:%M"), "at": time.time()}
    with _quota_lock:  # answers to parallel requests can arrive out of order: keep the lowest count
        old = quota()
        if now["at"] - old.get("at", 0) > 60 or now["remaining"] < old["remaining"]:
            _save_quota(now)
            shared.put("quota", now, KEEP)


def _credits_this_month() -> int | None:
    """Credits left, or None if not known. They reset on the 1st of the month."""
    q = quota()
    if time.gmtime(q.get("at", 0))[:2] != time.gmtime()[:2]:
        return None
    return q["remaining"]


def _max_age(season, kind: int) -> float:
    """How old match odds (kind 0) or goalscorer odds (kind 1) may be, in seconds.

    Prices matter most close to the deadline, so that is when they are refreshed most often. If credits
    are running out faster than the month is, everything is kept for longer.
    """
    ev = season.events.set_index("id")
    hours = 48.0
    if season.next_gw in ev.index:
        hours = (pd.Timestamp(ev.at[season.next_gw, "deadline_time"]).timestamp() - time.time()) / 3600
    age = next(row[1 + kind] for row in MAX_AGE if hours >= row[0])
    left = _credits_this_month()
    if left is not None:
        now = datetime.fromtimestamp(time.time(), timezone.utc)
        days = monthrange(now.year, now.month)[1] - now.day + 1 - now.hour / 24
        age *= min(max(CREDITS_PER_DAY * days / max(left, 1), 1), 4)
    return age * 3600


def _file(path: str, params: dict):
    return CACHE_DIR / (hashlib.md5((path + json.dumps(params, sort_keys=True)).encode()).hexdigest() + ".json")


def _get(path: str, params: dict, max_age: float):
    """Fetch from The Odds API, unless this server or another one has an answer that is recent enough."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cp = _file(path, params)
    name = cp.stem

    def save(data, when):
        cp.write_text(json.dumps(data), encoding="utf-8")
        os.utime(cp, (when, when))

    def recent(data, when):
        # a match nobody has priced yet costs nothing to ask about, so look again soon
        priced = data.get("bookmakers") if isinstance(data, dict) else data
        return time.time() - when < (max_age if priced else min(max_age, UNPRICED_AGE))

    have = None  # (answer, when it was fetched)
    if cp.exists():
        have = json.loads(cp.read_text(encoding="utf-8")), cp.stat().st_mtime
    if have is None or not recent(*have):
        theirs = shared.get(name)
        if theirs and (have is None or theirs["at"] > have[1]):
            have = theirs["data"], theirs["at"]
            save(*have)
    if have and recent(*have):
        return have[0]

    def fall_back(problem: str):
        """Older odds are better than none."""
        if have:
            return have[0]
        raise OddsError(problem)

    key = api_key()
    if not key:
        raise OddsError("No Odds API key configured (set ODDS_API_KEY in .streamlit/secrets.toml).")
    if _credits_this_month() == 0:
        return fall_back(NO_CREDITS)
    r = None
    for attempt in range(3):
        try:
            r = requests.get(BASE + path, params={**params, "apiKey": key}, timeout=30)
            break
        except requests.RequestException:
            time.sleep(2 * (attempt + 1))
    if r is None:
        # never surface the request URL: it contains the API key
        return fall_back("Couldn't reach The Odds API (network problem). Using the model without odds.")
    rem = r.headers.get("x-requests-remaining")
    if rem is not None:
        _note_quota(rem, r.headers.get("x-requests-used"))
    if r.status_code == 401:
        if rem is not None and float(rem) <= 0:
            return fall_back(NO_CREDITS)
        raise OddsError("The Odds API rejected the key (401). Check ODDS_API_KEY.")
    if r.status_code == 429:
        return fall_back(NO_CREDITS if rem is not None and float(rem) <= 0 else
                         "The Odds API is busy. Using the model without odds.")
    if r.status_code == 422:
        data = []  # market not offered for this event
    elif r.status_code >= 400:
        return fall_back(f"The Odds API returned an error ({r.status_code}).")
    else:
        data = r.json()
    now = time.time()
    save(data, now)
    shared.put(name, {"data": data, "at": now}, KEEP)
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


MATCH_ODDS = (f"sports/{SPORT}/odds", {"regions": "uk", "markets": "h2h,totals", "oddsFormat": "decimal"})


def updated() -> float | None:
    """When the match odds in use were fetched."""
    f = _file(*MATCH_ODDS)
    return f.stat().st_mtime if f.exists() else None


def match_xg(season) -> pd.DataFrame:
    """One row per matched upcoming fixture with odds-implied expected goals."""
    _sync_quota()
    events = _get(*MATCH_ODDS, _max_age(season, 0))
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


def scorer_odds(season, event_ids: dict) -> pd.DataFrame:
    """Anytime-goalscorer probabilities for the given {event_id: fixture_id}.

    Returns rows (id, fixture, p_anytime_raw) with bookmaker margin still included;
    the projection step removes the margin by scaling each team's total to the match odds.
    """
    pl = season.players.set_index("id")
    fx = season.fixtures.set_index("id")
    rows = []
    max_age = _max_age(season, 1)

    def prices(eid):
        return _get(f"sports/{SPORT}/events/{eid}/odds",
                    {"regions": "uk", "markets": "player_goal_scorer_anytime", "oddsFormat": "decimal"}, max_age)

    with ThreadPoolExecutor(max_workers=5) as ex:  # one request per match
        # the shared store belongs to the request being handled, so take its context along
        jobs = [ex.submit(contextvars.copy_context().run, prices, eid) for eid in event_ids]
        answers = [j.result() for j in jobs]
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
