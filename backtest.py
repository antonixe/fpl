"""Backtest: does the model predict next-gameweek points better than simple form-based rules?

For each past gameweek G, the model is rebuilt using only matches before G and then scored
against what actually happened in G. Compared against:
  - points per game so far      (a typical "use past data" approach)
  - average points of the last 4 gameweeks ("form")

Run:  python backtest.py
Note: injury flags and prices come from today, so the minutes side has a small hindsight edge;
the xG, team-strength and fixture parts use only past matches.
"""
from __future__ import annotations

import copy
import sys

import numpy as np
import pandas as pd

from fpl.data import load_season
from fpl.projections import build_projections


def main(first: int = 6):
    season = load_season()
    h_all = season.history
    results = []
    for G in range(first, season.current_gw + 1):
        s = copy.copy(season)
        s.history = h_all[h_all["gw"] < G].copy()
        fx = season.fixtures.copy()
        fx.loc[fx["event"] >= G, "finished"] = False
        s.fixtures = fx
        s.current_gw, s.next_gw = G - 1, G
        p = s.players.copy()
        p["status"] = "a"
        p["chance_of_playing_next_round"] = np.nan  # no hindsight on injuries
        s.players = p
        proj = build_projections(s, horizon=1)
        xp = proj["xp"][G] if G in proj["xp"] else None
        if xp is None:
            continue

        actual = h_all[h_all["gw"] == G].groupby("player_id")["total_points"].sum()
        past = h_all[h_all["gw"] < G]
        ppg = past[past["minutes"] > 0].groupby("player_id")["total_points"].mean()
        last4 = past[past["gw"] >= G - 4].groupby("player_id")["total_points"].mean()

        df = pd.DataFrame({"actual": actual}).join(xp.rename("model")).join(ppg.rename("ppg")).join(last4.rename("form"))
        df = df.dropna()
        df = df[df.index.isin(past["player_id"].unique())]
        row = {"GW": G, "n": len(df)}
        for c in ["model", "ppg", "form"]:
            row[f"corr_{c}"] = df["actual"].corr(df[c])
            # how many points the top-30 picks by each method actually scored
            row[f"top30_{c}"] = df.nlargest(30, c)["actual"].mean()
        results.append(row)
        print(f"GW{G}: corr model={row['corr_model']:.3f} ppg={row['corr_ppg']:.3f} form={row['corr_form']:.3f} | "
              f"top-30 avg pts model={row['top30_model']:.2f} ppg={row['top30_ppg']:.2f} form={row['top30_form']:.2f}")
    r = pd.DataFrame(results)
    print("\nAverage over gameweeks:")
    print(r.drop(columns=["GW", "n"]).mean().round(3).to_string())


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 6)
