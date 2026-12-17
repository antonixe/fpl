"""Load FPL data into tidy pandas tables."""
from __future__ import annotations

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
    summaries = api.element_summaries(played, ttl=0 if fresh else 6 * 3600, progress=progress)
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
