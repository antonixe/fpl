"""Everything about one manager: squad, selling prices, bank, free transfers, chips."""
from __future__ import annotations

from dataclasses import dataclass, field

import pandas as pd

from . import api
from .data import Season

CHIP_NAMES = {"wildcard": "Wildcard", "freehit": "Free Hit", "bboost": "Bench Boost", "3xc": "Triple Captain"}


@dataclass
class Manager:
    entry_id: int
    name: str
    team_name: str
    squad: list[int]                 # 15 player ids
    sell_price: dict[int, float]     # what each player sells for now (in £m)
    bank: float
    free_transfers: int
    chips_available: list[str]
    overall_rank: int | None
    total_points: int
    last_gw_points: int | None
    history: pd.DataFrame
    notes: list[str] = field(default_factory=list)


def _selling_price(buy: float, now: float, sell_on_fee: float = 0.5) -> float:
    """FPL keeps half of any profit (rounded down to £0.1m); losses are taken in full."""
    buy, now = float(buy), float(now)
    if now <= buy:
        return round(now, 1)
    profit = round((now - buy) * 10)
    return round(buy + int(profit * sell_on_fee) / 10, 1)


def _free_transfers(hist: list[dict], chips: list[dict], max_ft: int) -> int:
    used_chip = {c["event"]: c["name"] for c in chips}
    ft = None
    for row in sorted(hist, key=lambda r: r["event"]):
        e = row["event"]
        if ft is None:  # first gameweek played: unlimited transfers, then 1 FT
            ft = 1
            continue
        if used_chip.get(e) not in ("wildcard", "freehit"):
            ft = max(ft - row["event_transfers"], 0)
        ft = min(ft + 1, max_ft)
    return ft if ft is not None else 1


def load_manager(entry_id: int, season: Season, fresh: bool = False) -> Manager:
    ttl = 0 if fresh else 600
    info = api.entry(entry_id, ttl)
    hist = api.entry_history(entry_id, ttl)
    transfers = api.entry_transfers(entry_id, ttl)
    notes = []

    played = hist.get("current", [])
    chips_used = hist.get("chips", [])
    if not played:
        raise api.FPLError("This team hasn't played a gameweek yet, so there is no squad to analyse.")

    last_event = max(r["event"] for r in played)
    picks = api.entry_picks(entry_id, last_event, ttl)
    if picks.get("active_chip") == "freehit" and last_event > 1:
        # Free Hit squads revert: the real squad is the one from the week before
        picks_prev = api.entry_picks(entry_id, last_event - 1, ttl)
        squad = [p["element"] for p in picks_prev["picks"]]
        notes.append("You used Free Hit last gameweek, so your squad has reverted to the one before it.")
    else:
        squad = [p["element"] for p in picks["picks"]]
    bank = picks["entry_history"]["bank"] / 10

    # selling prices: purchase price is the cost of your latest (non-Free-Hit) transfer in
    fh_events = {c["event"] for c in chips_used if c["name"] == "freehit"}
    pl = season.players.set_index("id")
    sell = {}
    for pid in squad:
        now = pl.at[pid, "now_cost"] / 10
        ins = [t for t in transfers if t["element_in"] == pid and t["event"] not in fh_events]
        if ins:
            buy = max(ins, key=lambda t: t["time"])["element_in_cost"] / 10
        else:
            buy = (pl.at[pid, "now_cost"] - pl.at[pid, "cost_change_start"]) / 10
        sell[pid] = _selling_price(buy, now, season.rules.get("transfers_sell_on_fee", 0.5))

    max_ft = 1 + season.rules.get("max_extra_free_transfers", 4)
    ft = _free_transfers(played, chips_used, max_ft)

    # chips still available in the window containing the next gameweek
    avail = []
    for c in season.chips:
        if not (c["start_event"] <= season.next_gw <= c["stop_event"]):
            continue
        used = any(u["name"] == c["name"] and c["start_event"] <= u["event"] <= c["stop_event"] for u in chips_used)
        if not used and c["name"] not in avail:
            avail.append(c["name"])

    if last_event < season.current_gw:
        notes.append("This team skipped recent gameweeks; data shown is from the last one it played.")
    notes.append("Transfers you've already made for the upcoming gameweek aren't public until the deadline; "
                 "if you've made any, adjust free transfers and bank in Settings.")

    return Manager(
        entry_id=entry_id,
        name=f"{info.get('player_first_name', '')} {info.get('player_last_name', '')}".strip(),
        team_name=info.get("name", ""),
        squad=squad,
        sell_price=sell,
        bank=bank,
        free_transfers=ft,
        chips_available=avail,
        overall_rank=info.get("summary_overall_rank"),
        total_points=info.get("summary_overall_points", 0),
        last_gw_points=info.get("summary_event_points"),
        history=pd.DataFrame(played),
        notes=notes,
    )
