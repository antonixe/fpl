"""Cached model engine behind the web API.

Wraps the fpl package: loads season data, odds and projections once, caches them,
and turns plans into JSON-friendly dicts for the frontend.
"""
from __future__ import annotations

import hashlib
import json
import math
import threading
import time
from dataclasses import dataclass, field, replace

import numpy as np
import pandas as pd

from fpl import advice, odds
from fpl.data import load_season
from fpl.my_team import CHIP_NAMES, load_manager
from fpl.optimizer import PlanSettings, free_hit_squad, optimise, robustness
from fpl.projections import build_projections

SEASON_TTL = 30 * 60
MANAGER_TTL = 10 * 60


def py(x):
    """Recursively convert numpy/pandas values into plain JSON types."""
    if isinstance(x, dict):
        return {str(k): py(v) for k, v in x.items()}
    if isinstance(x, (list, tuple, set)):
        return [py(v) for v in x]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.floating, float)):
        v = float(x)
        return None if math.isnan(v) or math.isinf(v) else round(v, 3)
    if isinstance(x, (np.bool_,)):
        return bool(x)
    if isinstance(x, pd.Timestamp):
        return x.isoformat()
    return x


@dataclass
class Settings:
    horizon: int = 6
    decay: float = 0.9
    risk: str = "Balanced"
    max_transfers: int = 3
    max_hits: int = 1
    free_transfers: int | None = None
    bank: float | None = None
    wildcard_gw: int | None = None
    bench_boost_gw: int | None = None
    triple_captain_gw: int | None = None
    locked: list[int] = field(default_factory=list)
    banned: list[int] = field(default_factory=list)
    use_odds: bool = True
    use_scorers: bool = True
    made: list[list[int]] = field(default_factory=list)  # [[out_id, in_id], …] already made this week

    def key(self) -> str:
        return hashlib.md5(json.dumps(self.__dict__, sort_keys=True).encode()).hexdigest()


class Engine:
    def __init__(self):
        self.lock = threading.RLock()
        self._season = None
        self._season_t = 0.0
        self._proj: dict = {}
        self._managers: dict = {}
        self._plans: dict = {}
        self.refresh_token = 0

    # ------------------------------------------------------------ loading
    def season(self):
        with self.lock:
            if self._season is None or time.time() - self._season_t > SEASON_TTL:
                self._season = load_season(fresh=self.refresh_token > 0 and self._season is not None)
                self._season_t = time.time()
                self._proj.clear()
                self._plans.clear()
            return self._season

    def projections(self, horizon: int, use_odds: bool, use_scorers: bool) -> dict:
        s = self.season()
        use_odds = use_odds and bool(odds.api_key())
        key = (horizon, use_odds, use_scorers and use_odds)
        with self.lock:
            if key in self._proj:
                return self._proj[key]
            match, scorers, warn = None, None, None
            if use_odds:
                try:
                    match = odds.match_xg(s)
                    if use_scorers and not match.empty:
                        ev = s.fixtures.set_index("id")["event"]
                        nxt = {e: f for e, f in zip(match["event_id"], match["fixture"]) if ev.get(f) == s.next_gw}
                        scorers = odds.scorer_odds(s, nxt)
                except odds.OddsError as e:
                    warn = str(e)
            pr = build_projections(s, horizon, odds_match=match, odds_scorers=scorers)
            pr.update(odds_match=match, odds_scorers=scorers, odds_warning=warn, use_odds=use_odds)
            self._proj[key] = pr
            return pr

    def manager(self, entry_id: int):
        s = self.season()
        with self.lock:
            hit = self._managers.get(entry_id)
            if hit and time.time() - hit[1] < MANAGER_TTL:
                return hit[0]
        m = load_manager(entry_id, s, fresh=self.refresh_token > 0)
        with self.lock:
            self._managers[entry_id] = (m, time.time())
        return m

    def effective(self, entry_id: int, st: Settings):
        """The manager's squad after transfers already made this week (not public until the deadline)."""
        mgr = self.manager(entry_id)
        if not st.made:
            return mgr
        P = self.season().players.set_index("id")
        squad, sell, bank = list(mgr.squad), dict(mgr.sell_price), mgr.bank
        for out_id, in_id in st.made:
            if out_id not in squad:
                raise ValueError(f"{P.at[out_id, 'web_name'] if out_id in P.index else out_id} isn't in your squad")
            if in_id in squad:
                raise ValueError(f"{P.at[in_id, 'web_name']} is already in your squad")
            if P.at[out_id, "element_type"] != P.at[in_id, "element_type"]:
                raise ValueError(f"{P.at[out_id, 'web_name']} and {P.at[in_id, 'web_name']} play different positions")
            squad[squad.index(out_id)] = in_id
            bank += sell.pop(out_id) - P.at[in_id, "now_cost"] / 10
            sell[in_id] = P.at[in_id, "now_cost"] / 10
        n = len(st.made)
        moves = ", ".join(f"{P.at[o, 'web_name']} → {P.at[i, 'web_name']}" for o, i in st.made)
        note = f"Includes {n} transfer{'s' if n > 1 else ''} you've already made this week: {moves}."
        if bank < -1e-9:
            note += f" These leave you £{-bank:.1f}m over budget, so check the players you entered."
        return replace(mgr, squad=squad, sell_price=sell, bank=round(bank, 1),
                       free_transfers=max(mgr.free_transfers - n, 0), notes=[note] + mgr.notes)

    def refresh(self):
        with self.lock:
            self.refresh_token += 1
            self._season = None
            self._proj.clear()
            self._managers.clear()
            self._plans.clear()

    # ------------------------------------------------------------ helpers
    def _plan_settings(self, st: Settings, mgr) -> PlanSettings:
        return PlanSettings(
            horizon=st.horizon, decay=st.decay, max_transfers_per_week=st.max_transfers,
            max_hits_total=st.max_hits, wildcard_gw=st.wildcard_gw, bench_boost_gw=st.bench_boost_gw,
            triple_captain_gw=st.triple_captain_gw, locked=list(st.locked), banned=list(st.banned),
            free_transfers=mgr.free_transfers if st.free_transfers is None else st.free_transfers,
            bank=mgr.bank if st.bank is None else st.bank,
        )

    def _cached(self, tag: str, entry_id: int, st: Settings, fn):
        key = (tag, entry_id, st.key(), self.refresh_token)
        with self.lock:
            if key in self._plans:
                return self._plans[key]
        val = fn()
        with self.lock:
            self._plans[key] = val
        return val

    @staticmethod
    def fixture_labels(pr: dict, teams: pd.DataFrame) -> dict:
        """{team_id: {gw: [{opp, home}]}}"""
        out: dict = {}
        for r in pr["lam"].itertuples():
            out.setdefault(int(r.team), {}).setdefault(int(r.gw), []).append(
                {"opp": teams.at[r.opp, "short_name"], "home": bool(r.home)})
        return out

    def player_dict(self, pid: int, pr: dict, labels: dict, mgr=None) -> dict:
        P, XP, T = pr["players"], pr["xp"], pr["ratings"]
        r = P.loc[pid]
        gws = pr["gws"]
        flag = None
        if r["status"] == "u":
            flag = "Left club"
        elif r["avail"] < 1:
            flag = f"{int(round(r['avail'] * 100))}% · {r['news']}" if r["news"] else f"{int(round(r['avail'] * 100))}% fit"
        elif r["p_start"] < 0.6:
            flag = "Rotation risk"
        return {
            "id": pid, "name": r["web_name"], "full_name": f"{r['first_name']} {r['second_name']}",
            "pos": r["pos"], "team": int(r["team"]), "team_short": T.at[r["team"], "short_name"],
            "team_code": int(r["team_code"]), "price": r["price"], "owned": r["selected_by_percent"],
            "xp": {str(g): XP.at[pid, g] for g in gws}, "xp_next": r["xp_next"], "xp_total": r["xp_horizon"],
            "p_start": r["p_start"], "avail": r["avail"], "xmins": r["xmins_next"], "flag": flag,
            "xg90": r["xg90"], "xa90": r["xa90"], "p_defcon": r["p_defcon"], "anytime": r["p_anytime_next"],
            "points": int(r["total_points"]), "form": r["form"],
            "fixtures": {str(g): labels.get(int(r["team"]), {}).get(g, []) for g in gws},
            "sell": None if mgr is None else mgr.sell_price.get(pid),
        }

    # ------------------------------------------------------------ endpoints
    def meta(self) -> dict:
        s = self.season()
        ev = s.events.set_index("id")
        deadline = ev.at[s.next_gw, "deadline_time"] if s.next_gw in ev.index else None
        return py({"next_gw": s.next_gw, "current_gw": s.current_gw, "deadline": deadline,
                   "odds_key": bool(odds.api_key()), "quota": odds.quota()})

    def dashboard(self, entry_id: int, st: Settings) -> dict:
        s = self.season()
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        mgr = self.effective(entry_id, st)
        ps = self._plan_settings(st, mgr)
        P, XP, gws = pr["players"], pr["xp"], pr["gws"]

        plan = self._cached("plan", entry_id, st, lambda: optimise(P, XP, mgr.squad, mgr.sell_price, ps))
        hold = self._cached("hold", entry_id, st, lambda: optimise(
            P, XP, mgr.squad, mgr.sell_price,
            PlanSettings(**{**ps.__dict__, "max_transfers_per_week": 0, "wildcard_gw": None})))
        w0 = plan["weeks"][0]
        risk = advice.RISK_MODES.get(st.risk, 0.08)
        cap = advice.captain_table(P, pr["fixtures"], s.scoring, s.next_gw, w0["xi"], risk)
        windows = {c["name"]: c["stop_event"] for c in s.chips if c["start_event"] <= s.next_gw <= c["stop_event"]}
        counts = advice.gw_fixture_counts(s.fixtures, gws)
        chips = advice.chip_report(plan, XP, mgr.chips_available, windows, counts, s.next_gw)

        outs = sorted(w0["transfers_out"], key=lambda p: P.at[p, "element_type"])
        ins = sorted(w0["transfers_in"], key=lambda p: P.at[p, "element_type"])
        moves = [{"out": o, "in": i, "gain": XP.loc[i, gws].sum() - XP.loc[o, gws].sum(),
                  "sell": mgr.sell_price.get(o, P.at[o, "price"]), "buy": P.at[i, "price"]}
                 for o, i in zip(outs, ins)]

        ids = set(mgr.squad) | set(cap["id"]) | {p for pair in st.made for p in pair}
        for w in plan["weeks"]:
            ids |= set(w["squad"])
        labels = self.fixture_labels(pr, pr["ratings"])
        players = {str(p): self.player_dict(p, pr, labels, mgr) for p in ids}

        ev = s.events.set_index("id")
        om, sc = pr.get("odds_match"), pr.get("odds_scorers")
        return py({
            "meta": {
                "next_gw": s.next_gw, "gws": gws,
                "deadline": ev.at[s.next_gw, "deadline_time"] if s.next_gw in ev.index else None,
                "odds": {"used": pr["use_odds"] and om is not None and not om.empty,
                         "fixtures": 0 if om is None else len(om), "players": 0 if sc is None else len(sc),
                         "warning": pr.get("odds_warning"), "quota": odds.quota(), "key": bool(odds.api_key())},
            },
            "manager": {
                "entry_id": entry_id, "name": mgr.name, "team_name": mgr.team_name, "rank": mgr.overall_rank,
                "points": mgr.total_points, "last_points": mgr.last_gw_points,
                "bank": ps.bank, "free_transfers": ps.free_transfers,
                "detected_bank": mgr.bank, "detected_free_transfers": mgr.free_transfers,
                "chips_available": [{"code": c, "name": CHIP_NAMES[c], "expires": windows.get(c)}
                                    for c in mgr.chips_available],
                "notes": mgr.notes, "squad": mgr.squad,
            },
            "players": players,
            "plan": {
                "weeks": plan["weeks"],
                "total": sum(w["xp"] for w in plan["weeks"]),
                "hold_total": sum(w["xp"] for w in hold["weeks"]),
                "gain_weighted": plan["objective"] - hold["objective"],
            },
            "moves": moves,
            "captain": cap.head(8).to_dict(orient="records"),
            "chips": chips,
            # lightweight list of every player, for pickers (e.g. transfers already made)
            "catalog": [{"id": int(pid), "name": r.web_name, "pos": r.pos, "team": pr["ratings"].at[r.team, "short_name"],
                         "price": r.price}
                        for pid, r in P[P["status"] != "u"].sort_values("now_cost", ascending=False).iterrows()],
        })

    def robustness(self, entry_id: int, st: Settings) -> dict:
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        mgr = self.effective(entry_id, st)
        ps = self._plan_settings(st, mgr)
        rb = self._cached("robust", entry_id, st,
                          lambda: robustness(pr["players"], pr["xp"], mgr.squad, mgr.sell_price, ps, runs=8))
        name = pr["players"]["web_name"]
        return py({"runs": rb["runs"], "rolls": rb["rolls"],
                   "ins": [{"id": k, "name": name[k], "count": v} for k, v in sorted(rb["ins"].items(), key=lambda t: -t[1])],
                   "outs": [{"id": k, "name": name[k], "count": v} for k, v in sorted(rb["outs"].items(), key=lambda t: -t[1])]})

    def wildcard(self, entry_id: int, st: Settings) -> dict:
        s = self.season()
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        mgr = self.effective(entry_id, st)
        ps = self._plan_settings(st, mgr)
        base = self._cached("plan", entry_id, st, lambda: optimise(pr["players"], pr["xp"], mgr.squad, mgr.sell_price, ps))
        wc_st = Settings(**{**st.__dict__, "wildcard_gw": s.next_gw})
        wc = self._cached("plan", entry_id, wc_st, lambda: optimise(
            pr["players"], pr["xp"], mgr.squad, mgr.sell_price, PlanSettings(**{**ps.__dict__, "wildcard_gw": s.next_gw})))
        gain = sum(w["xp"] for w in wc["weeks"]) - sum(w["xp"] for w in base["weeks"])
        w0 = wc["weeks"][0]
        return py({"gain": gain, "squad": w0["squad"], "xi": w0["xi"], "captain": w0["captain"],
                   "names": {str(p): pr["players"].at[p, "web_name"] for p in w0["squad"]}})

    def free_hit(self, entry_id: int, st: Settings, gw: int) -> dict:
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        mgr = self.effective(entry_id, st)
        ps = self._plan_settings(st, mgr)
        base = self._cached("plan", entry_id, st, lambda: optimise(pr["players"], pr["xp"], mgr.squad, mgr.sell_price, ps))
        budget = ps.bank + sum(mgr.sell_price.values())
        sq, xi, cap, pts = free_hit_squad(pr["players"], pr["xp"][gw], budget)
        mine = next(w for w in base["weeks"] if w["gw"] == gw)
        return py({"gw": gw, "gain": pts - mine["xp"], "points": pts, "xi": xi, "captain": cap,
                   "names": {str(p): pr["players"].at[p, "web_name"] for p in sq}})

    def players(self, st: Settings) -> dict:
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        P = pr["players"]
        labels = self.fixture_labels(pr, pr["ratings"])
        ids = P.index[(P["status"] != "u") & ((P["minutes"] > 0) | (P["xp_horizon"] > 1))]
        return py({"gws": pr["gws"], "players": [self.player_dict(p, pr, labels) for p in ids]})

    def fixtures(self, st: Settings) -> dict:
        s = self.season()
        pr = self.projections(st.horizon, st.use_odds, st.use_scorers)
        T, lam, gws = pr["ratings"], pr["lam"], pr["gws"]
        cells = []
        for (team, gw), g in lam.groupby(["team", "gw"]):
            cells.append({"team": int(team), "gw": int(gw), "xg": g["lam_for"].sum(),
                          "cs": float(np.exp(-g["lam_against"]).sum()),
                          "opps": [{"opp": T.at[o, "short_name"], "home": bool(h), "odds": bool(od)}
                                   for o, h, od in zip(g["opp"], g["home"], g["odds"])]})
        teams = [{"id": int(t), "name": r["name"], "short": r["short_name"], "attack": r["att"], "defence": 1 / r["def"]}
                 for t, r in T.iterrows()]
        rows = []
        om = pr.get("odds_match")
        if om is not None and not om.empty:
            fxi = s.fixtures.set_index("id")
            hl = lam[lam["home"]].set_index("fixture")
            for r in om.itertuples():
                h, a = fxi.at[r.fixture, "team_h"], fxi.at[r.fixture, "team_a"]
                rows.append({"gw": int(fxi.at[r.fixture, "event"]), "home": T.at[h, "short_name"],
                             "away": T.at[a, "short_name"], "odds_h": r.lam_home, "odds_a": r.lam_away,
                             "model_h": hl.at[r.fixture, "lam_for_model"] if r.fixture in hl.index else None,
                             "model_a": hl.at[r.fixture, "lam_against_model"] if r.fixture in hl.index else None,
                             "p_home": r.p_home, "p_draw": r.p_draw, "p_away": r.p_away,
                             "cs_h": math.exp(-r.lam_away), "cs_a": math.exp(-r.lam_home), "books": r.books})
        return py({"gws": gws, "teams": teams, "cells": cells, "odds": rows, "home_adv": pr["home_adv"]})

    def review(self, entry_id: int) -> dict:
        mgr = self.manager(entry_id)
        h = mgr.history[["event", "points", "event_transfers_cost", "overall_rank", "points_on_bench"]]
        log = advice.load_decisions(entry_id)
        proj = {} if log.empty else dict(zip(log["gw"], log["xp"]))
        caps = {} if log.empty else dict(zip(log["gw"], log["captain"]))
        rows = [{"gw": int(r.event), "points": int(r.points), "hits": int(r.event_transfers_cost),
                 "rank": int(r.overall_rank or 0), "bench": int(r.points_on_bench),
                 "projected": proj.get(int(r.event)), "captain": caps.get(int(r.event))}
                for r in h.itertuples()]
        return py({"rows": rows})

    def save_decision(self, entry_id: int, st: Settings) -> dict:
        d = self.dashboard(entry_id, st)
        w0 = d["plan"]["weeks"][0]
        name = lambda p: d["players"][str(p)]["name"]  # noqa: E731
        advice.log_decision(entry_id, d["meta"]["next_gw"], {
            "xp": w0["xp"], "captain": d["captain"][0]["player"],
            "transfers_in": [name(p) for p in w0["transfers_in"]],
            "transfers_out": [name(p) for p in w0["transfers_out"]],
            "hits": w0["hits"], "xi": [name(p) for p in w0["xi"]]})
        return {"ok": True}


ENGINE = Engine()
