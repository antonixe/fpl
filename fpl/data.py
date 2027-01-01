"""Load FPL data into tidy pandas tables."""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import pandas as pd

from . import api

POS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}


@dataclass
class Season:
    players: pd.DataFrame      # one row per player (bootstrap elements)
    teams: pd.DataFrame        # one row per club
    fixtures: pd.DataFrame     # all fixtures
    history: pd.DataFrame      # one row per player per match played
    scoring: dict              # this season's scoring rules
    rules: dict                # squad/game rules
    events: pd.DataFrame       # gameweeks
    chips: list                # chip definitions (windows)
    next_gw: int
    current_gw: int


def _num(df, cols):
    for c in cols:
        if c in df:
            df[c] = pd.to_numeric(df[c], errors="coerce").fillna(0.0)
    return df


_FP_FIELDS = ["team", "minutes", "total_points", "bonus", "bps", "starts", "goals_scored", "assists",
              "clean_sheets", "saves", "expected_goals", "expected_assists", "expected_goals_conceded",
              "defensive_contribution"]


def _fingerprints(players: pd.DataFrame, fixtures: pd.DataFrame) -> dict[int, str]:
    """A string per player that changes whenever their match-by-match history would.

    Season totals catch every match they played (and later bonus or xG corrections);
    the count of their team's finished matches catches the ones they sat out, which
    add a 0-minute row that the minutes model needs.
    """
    done = fixtures[fixtures["finished"].astype(bool)] if len(fixtures) else fixtures
    played_by_team = pd.concat([done["team_h"], done["team_a"]]).value_counts() if len(done) else pd.Series(dtype=int)
    cols = [c for c in _FP_FIELDS if c in players.columns]
    return {int(r["id"]): "|".join(str(r[c]) for c in cols) + f"|{int(played_by_team.get(r['team'], 0))}"
            for _, r in players.iterrows()}


_LIVE_EXTRA = ("in_dreamteam", "played", "can_auto_sub_in", "can_auto_sub_out")
_INT_TOTALS = ("minutes", "total_points", "goals_scored", "assists", "bonus", "saves", "starts", "defensive_contribution")
_FLOAT_TOTALS = ("expected_goals", "expected_assists")


def _live_patcher(elements: list, fixtures: list, ttl: int):
    """Bring a cached player history up to date from the gameweek 'live' data (one request per GW)
    instead of downloading each player's history again. With nothing cached (a new server), the
    whole history is built the same way: about 20 requests rather than one per player.

    Only used when it is clearly safe: same club throughout, one match per missing gameweek, and
    the patched history must add up to FPL's season totals exactly (so stat corrections, double
    gameweeks and transfers fall back to a normal download).
    """
    el = {e["id"]: e for e in elements}
    fx_by_id = {f["id"]: f for f in fixtures}
    finished = sorted((f for f in fixtures if f.get("finished") and f.get("event")), key=lambda f: f["kickoff_time"] or "")
    per_team_gw: dict[tuple[int, int], int] = {}
    for f in finished:
        for t in (f["team_h"], f["team_a"]):
            per_team_gw[(t, f["event"])] = per_team_gw.get((t, f["event"]), 0) + 1
    live: dict[int, dict] = {}
    lock = threading.Lock()

    def load_gw(gw: int):
        live[gw] = {e["id"]: e for e in api.event_live(gw, ttl or 1800)["elements"]}

    def live_gw(gw: int) -> dict:
        with lock:
            if gw not in live:
                load_gw(gw)
            return live[gw]

    def load_all():
        with lock:
            todo = {f["event"] for f in finished} - set(live)
            with ThreadPoolExecutor(max_workers=8) as ex:
                list(ex.map(load_gw, todo))

    def patch(pid: int, cached: dict | None):
        e, hist = el.get(pid), (cached or {}).get("history") or []
        if not e or (cached is not None and not hist):
            return None
        if not hist:
            load_all()
        else:
            last = hist[-1]
            lf = fx_by_id.get(last["fixture"])
            if not lf or (lf["team_h"] if last["was_home"] else lf["team_a"]) != e["team"]:
                return None  # changed club since the cached history
        have = {h["fixture"] for h in hist}
        missing = [f for f in finished if e["team"] in (f["team_h"], f["team_a"])
                   and f["id"] not in have and (not hist or f["event"] > last["round"])]
        if not missing:
            return None
        rows = []
        for f in missing:
            if per_team_gw[(e["team"], f["event"])] != 1:
                return None  # double gameweek: live stats are combined across matches
            le = live_gw(f["event"]).get(pid)
            if le is None or [x["fixture"] for x in le.get("explain", [])] != [f["id"]]:
                return None  # wasn't registered for this match (new signing, or at another club)
            home = f["team_h"] == e["team"]
            row = {k: v for k, v in le["stats"].items() if k not in _LIVE_EXTRA}
            row.update(element=pid, fixture=f["id"], opponent_team=f["team_a"] if home else f["team_h"],
                       was_home=home, kickoff_time=f["kickoff_time"], team_h_score=f["team_h_score"],
                       team_a_score=f["team_a_score"], round=f["event"], value=e["now_cost"])
            rows.append(row)
        new = hist + rows
        for k in _INT_TOTALS:
            if k in e and sum(int(h.get(k) or 0) for h in new) != int(e[k] or 0):
                return None
        for k in _FLOAT_TOTALS:
            if k in e and abs(sum(float(h.get(k) or 0) for h in new) - float(e[k] or 0)) > 0.05:
                return None
        return {**(cached or {}), "history": new}

    return patch


def load_season(progress=None, fresh: bool = False) -> Season:
    ttl = 0 if fresh else 1800
    bs = api.bootstrap(ttl)
    fx = api.fixtures(ttl)

    players = pd.DataFrame(bs["elements"])
    players["pos"] = players["element_type"].map(POS)
    players["price"] = players["now_cost"] / 10
    players = _num(players, ["selected_by_percent", "form", "expected_goals", "expected_assists",
                             "expected_goals_conceded", "points_per_game"])

    teams = pd.DataFrame(bs["teams"])[["id", "name", "short_name"]]
    fixtures = pd.DataFrame(fx)
    events = pd.DataFrame(bs["events"])

    cur = events.loc[events["is_current"], "id"]
    nxt = events.loc[events["is_next"], "id"]
    current_gw = int(cur.iloc[0]) if len(cur) else 0
    next_gw = int(nxt.iloc[0]) if len(nxt) else current_gw + 1

    # match-level history for everyone who has played this season
    played = players.loc[players["minutes"] > 0, "id"].tolist()
    summaries = api.element_summaries(played, progress=progress, fingerprints=_fingerprints(players, fixtures),
                                      patch=_live_patcher(bs["elements"], fx, ttl))
    rows = []
    for pid, s in summaries.items():
        rows.extend(s.get("history", []))
    history = pd.DataFrame(rows)
    if len(history):
        history = _num(history, ["expected_goals", "expected_assists", "expected_goals_conceded",
                                 "minutes", "goals_scored", "assists", "saves", "bonus", "starts",
                                 "defensive_contribution", "yellow_cards"])
        history = history.rename(columns={"element": "player_id", "round": "gw"})
        # the club a player represented in that match (handles mid-season moves)
        fxi = fixtures.set_index("id")
        home = history["fixture"].map(fxi["team_h"])
        away = history["fixture"].map(fxi["team_a"])
        history["team"] = home.where(history["was_home"], away)

    cfg = bs.get("game_config", {})
    return Season(
        players=players,
        teams=teams,
        fixtures=fixtures,
        history=history,
        scoring=cfg.get("scoring", {}),
        rules=bs["game_settings"],
        events=events,
        chips=bs.get("chips", []),
        next_gw=next_gw,
        current_gw=current_gw,
    )
