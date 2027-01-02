"""FPL Assistant — enter your FPL ID, get a gameweek plan.

Run with:  streamlit run app.py
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from fpl import advice, api, odds
from fpl.data import load_season
from fpl.my_team import CHIP_NAMES, load_manager
from fpl.optimizer import PlanSettings, free_hit_squad, optimise, robustness
from fpl.projections import build_projections

st.set_page_config(page_title="FPL Assistant", page_icon="⚽", layout="wide")


# ======================================================================= cached loaders
@st.cache_resource(ttl=1800, show_spinner=False)
def get_season(refresh_token: int):
    bar = st.progress(0.0, text="Downloading player match histories (first run takes ~20s)…")
    season = load_season(progress=lambda f: bar.progress(f, text="Downloading player match histories…"),
                         fresh=refresh_token > 0)
    bar.empty()
    return season


@st.cache_resource(ttl=1800, show_spinner=False)
def get_model(horizon: int, refresh_token: int, use_odds: bool, use_scorers: bool):
    season = get_season(refresh_token)
    match, scorers, warn = None, None, None
    if use_odds:
        try:
            match = odds.match_xg(season)
            if use_scorers and not match.empty:
                fx = season.fixtures.set_index("id")["event"]
                nxt = {e: f for e, f in zip(match["event_id"], match["fixture"]) if fx.get(f) == season.next_gw}
                scorers = odds.scorer_odds(season, nxt)
        except odds.OddsError as e:
            warn = str(e)
    proj = build_projections(season, horizon, odds_match=match, odds_scorers=scorers)
    proj["odds_match"], proj["odds_scorers"], proj["odds_warning"] = match, scorers, warn
    return season, proj


@st.cache_data(ttl=600, show_spinner=False)
def get_manager(entry_id: int, _season, refresh_token: int):
    return load_manager(entry_id, _season, fresh=refresh_token > 0)


@st.cache_data(show_spinner=False)
def run_plan(_players, _xp, key, squad, sell, settings_dict):
    return optimise(_players, _xp, list(squad), dict(sell), PlanSettings(**settings_dict))


@st.cache_data(show_spinner=False)
def run_robust(_players, _xp, key, squad, sell, settings_dict):
    return robustness(_players, _xp, list(squad), dict(sell), PlanSettings(**settings_dict), runs=8)


@st.cache_data(show_spinner=False)
def run_free_hit(_players, _xp, key, gw, budget):
    return free_hit_squad(_players, _xp[gw], budget)


# ======================================================================= helpers
def name(pid):
    return P.at[pid, "web_name"]


def fmt(x, d=1):
    return f"{x:.{d}f}"


def flag(pid):
    r = P.loc[pid]
    if r["status"] == "u":
        return "⛔ left club"
    if r["avail"] < 1:
        return f"⚠️ {int(round(r['avail'] * 100))}% – {r['news']}" if r["news"] else f"⚠️ {int(round(r['avail'] * 100))}%"
    if r["p_start"] < 0.6:
        return "🔄 rotation risk"
    return ""


def fixture_str(pid, gw):
    rows = FP[(FP["id"] == pid) & (FP["gw"] == gw)]
    if rows.empty:
        return "BLANK"
    return ", ".join(f"{TEAMS.at[r.opp, 'short_name']}({'H' if r.home else 'A'})" for r in rows.itertuples())


# ======================================================================= sidebar
st.sidebar.title("⚽ FPL Assistant")
entry_input = st.sidebar.text_input(
    "Your FPL ID", value=st.query_params.get("id", ""),
    help="Open the FPL site → Points. The number in the URL after /entry/ is your ID "
         "(e.g. fantasy.premierleague.com/entry/1234567/event/15).")

if "refresh" not in st.session_state:
    st.session_state.refresh = 0

with st.sidebar.expander("Planning settings", expanded=False):
    horizon = st.slider("Plan ahead (gameweeks)", 3, 8, 6,
                        help="How many gameweeks the optimiser plans over. Longer = better at fixture swings, "
                             "but later weeks are less certain.")
    decay = st.slider("Weight on later weeks", 0.70, 1.00, 0.90, 0.05,
                      help="Each week further out counts this much less than the one before.")
    risk_name = st.radio("Your goal", list(advice.RISK_MODES), index=1,
                         help="Protect: maximise expected points. Chase: favour upside the field doesn't own.")
    max_tr = st.slider("Max transfers per week", 1, 5, 3)
    max_hits = st.slider("Max -4 hits across the plan", 0, 4, 1)

has_key = bool(odds.api_key())
with st.sidebar.expander("Bookmaker odds", expanded=False):
    if not has_key:
        st.caption("No Odds API key found. Add `ODDS_API_KEY = \"...\"` to `.streamlit/secrets.toml` "
                   "to blend bookmaker odds into the projections.")
    use_odds = st.toggle("Use match odds", value=has_key, disabled=not has_key,
                         help="Team expected goals and clean-sheet chances come mostly from the betting market "
                              "(75% odds / 25% model). Costs 2 credits per refresh: daily, then more often near the deadline.")
    use_scorers = st.toggle("Use goalscorer odds (next GW)", value=has_key, disabled=not (has_key and use_odds),
                            help="Each player's share of their team's goals comes partly from anytime-scorer "
                                 "odds (60% odds / 40% model). Costs about 1 credit per match, refreshed more often near the deadline.")
    q = odds.quota()
    if q:
        st.caption(f"Odds API credits left this month: **{q['remaining']}** (checked {q['checked']})")

if st.sidebar.button("🔄 Refresh FPL data", help="Re-download everything (prices, injuries, fixtures). "
                                                 "Odds refresh on their own every few hours to save credits."):
    st.session_state.refresh += 1
    st.cache_resource.clear()
    st.cache_data.clear()

if not entry_input.strip():
    st.title("FPL Assistant")
    st.markdown("""
Enter your **FPL ID** in the sidebar to get a full plan for the next gameweek:

1. **What to transfer**, planned over several weeks at once (when to roll, when a hit is worth it).
2. **Who to captain**, using a simulation of each player's range of outcomes, not just the average.
3. **Your best XI and bench order.**
4. **When to play your chips.**

The projections use expected goals and assists adjusted for opponent strength, a minutes model
(rotation and injuries), defensive-contribution points and team strength from match xG.
Hot streaks get pulled back toward the long-run average. See the *How it works* tab once you've loaded a team.
""")
    st.stop()

try:
    entry_id = int(entry_input.strip())
except ValueError:
    st.error("Your FPL ID is a number, e.g. 1234567.")
    st.stop()
st.query_params["id"] = str(entry_id)

try:
    with st.spinner("Building projections…"):
        season, proj = get_model(horizon, st.session_state.refresh, use_odds, use_scorers)
    with st.spinner("Loading your team…"):
        mgr = get_manager(entry_id, season, st.session_state.refresh)
except api.FPLError as e:
    msg = str(e)
    if msg.startswith("Not found: entry"):
        msg = f"No FPL team found with ID {entry_id}. Check the number in your Points page URL."
    st.error(msg)
    st.stop()

P = proj["players"]
XP = proj["xp"]
FP = proj["fixtures"]
TEAMS = proj["ratings"]
GWS = proj["gws"]
if not GWS:
    st.info("The season is over: there are no upcoming gameweeks to plan.")
    st.stop()
NEXT = GWS[0]

# ------------------------------------------------ manager-specific settings
with st.sidebar.expander("Your situation", expanded=True):
    ft = st.number_input("Free transfers available", 0, 5, int(mgr.free_transfers),
                         help="Worked out from your transfer history. Change it if you've already made "
                              "transfers this week or had a special allocation.")
    bank = st.number_input("Money in the bank (£m)", 0.0, 100.0, float(mgr.bank), 0.1, format="%.1f")
    chip_opts = {}
    chip_end = {c_["name"]: c_["stop_event"] for c_ in season.chips if c_["start_event"] <= NEXT <= c_["stop_event"]}
    for code in ["wildcard", "bboost", "3xc"]:
        label = CHIP_NAMES[code]
        if code in mgr.chips_available:
            weeks_ok = [g for g in GWS if g <= chip_end.get(code, 38)]
            chip_opts[code] = st.selectbox(f"Plan {label} in", ["Don't plan it"] + [f"GW{g}" for g in weeks_ok],
                                           key=f"chip_{code}",
                                           help=f"This half's {label} must be used by GW{chip_end.get(code)}.")
        else:
            st.caption(f"{label}: used or not available in this half of the season")
    squad_names = {pid: name(pid) for pid in mgr.squad}
    all_names = P.sort_values("xp_horizon", ascending=False)
    all_names = {pid: f"{r.web_name} ({r.pos}, £{r.price})" for pid, r in all_names.iterrows()}
    locked = st.multiselect("Must have / keep", list(all_names), format_func=all_names.get)
    banned = st.multiselect("Never buy", list(all_names), format_func=all_names.get)


def chip_gw(code):
    v = chip_opts.get(code, "Don't plan it")
    return int(v[2:]) if v.startswith("GW") else None


settings = dict(horizon=horizon, decay=decay, max_transfers_per_week=max_tr, max_hits_total=max_hits,
                wildcard_gw=chip_gw("wildcard"), bench_boost_gw=chip_gw("bboost"),
                triple_captain_gw=chip_gw("3xc"), locked=locked, banned=banned,
                free_transfers=int(ft), bank=float(bank))
cache_key = (season.current_gw, st.session_state.refresh, use_odds, use_scorers, horizon)
squad_t = tuple(mgr.squad)
sell_t = tuple(sorted(mgr.sell_price.items()))

with st.spinner("Optimising your transfers over the next few gameweeks…"):
    try:
        plan = run_plan(P, XP, cache_key, squad_t, sell_t, settings)
        hold = run_plan(P, XP, cache_key, squad_t, sell_t, {**settings, "max_transfers_per_week": 0,
                                                             "wildcard_gw": None, "locked": []})
    except RuntimeError as e:
        st.error(f"{e}. Try removing some 'must have' players or raising the hit limit.")
        st.stop()

W0 = plan["weeks"][0]
risk = advice.RISK_MODES[risk_name]
cap_tab = advice.captain_table(P, FP, season.scoring, NEXT, W0["xi"], risk)
counts = advice.gw_fixture_counts(season.fixtures, GWS)
deadline = season.events.set_index("id").at[NEXT, "deadline_time"]
deadline = pd.Timestamp(deadline).tz_convert(None).strftime("%a %d %b, %H:%M UTC")

# ======================================================================= header
st.title(f"{mgr.team_name}")
st.caption(f"Manager: {mgr.name}  ·  FPL ID {entry_id}")
c = st.columns(5)
c[0].metric("Overall rank", f"{mgr.overall_rank:,}" if mgr.overall_rank else "—")
c[1].metric("Total points", mgr.total_points)
c[2].metric("Bank", f"£{bank:.1f}m")
c[3].metric("Free transfers", int(ft))
c[4].metric("Chips left", ", ".join(CHIP_NAMES[x] for x in mgr.chips_available) or "None")
for n_ in mgr.notes:
    st.caption("ℹ️ " + n_)
if proj.get("odds_warning"):
    st.warning(f"Bookmaker odds unavailable: {proj['odds_warning']}")
elif use_odds and proj.get("odds_match") is not None:
    n_fx = len(proj["odds_match"])
    n_pl = 0 if proj.get("odds_scorers") is None else len(proj["odds_scorers"])
    st.caption(f"📊 Using bookmaker odds for {n_fx} upcoming fixtures"
               + (f" and goalscorer prices for {n_pl} players in GW{season.next_gw}" if n_pl else "") + ".")

# ======================================================================= action checklist
st.subheader(f"✅ Your plan for Gameweek {NEXT}  ·  deadline {deadline}")
gain = plan["objective"] - hold["objective"]
box = st.container(border=True)
with box:
    # 1. transfers
    if W0["transfers_in"]:
        hits_txt = f" — **takes a -{4 * W0['hits']} hit**" if W0["hits"] else ""
        st.markdown(f"**1. Transfers** ({len(W0['transfers_in'])} of {int(ft)} free){hits_txt}")
        outs = sorted(W0["transfers_out"], key=lambda p: P.at[p, "element_type"])
        ins = sorted(W0["transfers_in"], key=lambda p: P.at[p, "element_type"])
        for o, i in zip(outs, ins):
            d = XP.loc[i, GWS].sum() - XP.loc[o, GWS].sum()
            st.markdown(f"&nbsp;&nbsp;&nbsp;🔴 **{name(o)}** (sell £{mgr.sell_price.get(o, P.at[o, 'price']):.1f}m) "
                        f"→ 🟢 **{name(i)}** (£{P.at[i, 'price']:.1f}m) · "
                        f"{'+' if d >= 0 else ''}{d:.1f} xP over {len(GWS)} GWs · next: {fixture_str(i, NEXT)}")
    else:
        nxt_ft = min(int(ft) + 1, 5)
        st.markdown(f"**1. Transfers:** **Roll your transfer.** No move beats saving it; "
                    f"you'll have **{nxt_ft} free transfers** next week.")
    st.caption(f"The full plan is worth **{gain:+.1f}** weighted expected points over {len(GWS)} gameweeks "
               f"compared with making no transfers.")

    # 2. captain
    top = cap_tab.iloc[0]
    vice = cap_tab.iloc[1]
    st.markdown(f"**2. Captain:** ©️ **{top.player}** ({top.xp:.1f} xP, {top.haul_pct:.0f}% chance of 10+ points, "
                f"{top.owned_pct:.0f}% owned) · Vice: **{vice.player}**")
    if risk > 0 and cap_tab.sort_values("xp", ascending=False).iloc[0]["id"] != top.id:
        safe = cap_tab.sort_values("xp", ascending=False).iloc[0]
        st.caption(f"The highest expected-points pick is {safe.player} ({safe.xp:.1f}). "
                   f"With your '{risk_name}' goal, {top.player}'s upside at lower ownership gives the better rank value.")

    # 3. lineup
    xi_txt = " · ".join(f"{name(p)}{' ©' if p == top.id else ''}" for p in W0["xi"])
    st.markdown(f"**3. Starting XI:** {xi_txt}")
    st.markdown("**Bench order:** " + " → ".join(f"{i}. {name(p)}" for i, p in enumerate(W0["bench"], 1)))
    risky = [p for p in W0["xi"] if flag(p)]
    if risky:
        st.caption("Check team news before the deadline for: " + ", ".join(f"{name(p)} ({flag(p)})" for p in risky))

    # 4. chips
    chip_now = W0["chip"]
    if chip_now:
        st.markdown(f"**4. Chip:** play **{chip_now}** this week (as you planned).")
    else:
        st.markdown("**4. Chip:** none this week. See the *Chips* tab for the best weeks to play them.")
    st.markdown(f"**Projected points this week:** {W0['xp']:.1f}")

    if st.button("💾 Save this plan to my decision log",
                 help="Saves the projection so the Review tab can later compare it with what actually happened."):
        advice.log_decision(entry_id, NEXT, dict(
            xp=W0["xp"], captain=name(top.id), transfers_in=[name(p) for p in W0["transfers_in"]],
            transfers_out=[name(p) for p in W0["transfers_out"]], hits=W0["hits"],
            xi=[name(p) for p in W0["xi"]]))
        st.success("Saved. Come back after the gameweek to review it.")

# ======================================================================= tabs
tabs = st.tabs(["📅 Transfer plan", "🧢 Captain & lineup", "👕 Your squad", "🎴 Chips",
                "🔎 Players", "🗓️ Fixtures", "📈 Review", "📘 How it works"])

# ----------------------------------------------------------------------- transfer plan
with tabs[0]:
    st.markdown("The optimiser plans **every week at once**. Only **this week's** moves need acting on now; "
                "later weeks show the direction of travel and will change as new information arrives.")
    rows = []
    for w in plan["weeks"]:
        rows.append({
            "GW": w["gw"],
            "Chip": w["chip"] or "",
            "Free transfers": w["free_transfers"],
            "Out": ", ".join(name(p) for p in w["transfers_out"]) or "— (roll)",
            "In": ", ".join(name(p) for p in w["transfers_in"]) or "",
            "Hit": f"-{4 * w['hits']}" if w["hits"] else "",
            "Captain": name(w["captain"]),
            "Projected pts": round(w["xp"], 1),
            "Bank after": f"£{w['bank']:.1f}m",
        })
    st.dataframe(pd.DataFrame(rows), hide_index=True, width="stretch")
    hold_pts = sum(w["xp"] for w in hold["weeks"])
    plan_pts = sum(w["xp"] for w in plan["weeks"])
    c1, c2, c3 = st.columns(3)
    c1.metric("Plan total (unweighted)", f"{plan_pts:.1f}")
    c2.metric("If you make no transfers", f"{hold_pts:.1f}")
    c3.metric("Gain", f"{plan_pts - hold_pts:+.1f}")

    st.markdown("#### How confident is this week's move?")
    st.caption("Projections are estimates. This re-solves the plan 8 times with projections randomly varied by about "
               "±18% and counts how often each move survives. A move that appears in 7 or 8 of 8 runs is solid; "
               "one in 2 or 3 of 8 is close to a coin flip.")
    if st.button("Run robustness check (≈1–2 min)"):
        with st.spinner("Re-solving under uncertainty…"):
            rb = run_robust(P, XP, cache_key, squad_t, sell_t, settings)
        r1, r2 = st.columns(2)
        r1.markdown("**Most-bought**")
        r1.dataframe(pd.DataFrame([{"Player": name(p), "Runs": f"{n}/{rb['runs']}"}
                                   for p, n in sorted(rb["ins"].items(), key=lambda t: -t[1])]),
                     hide_index=True)
        r2.markdown("**Most-sold**")
        r2.dataframe(pd.DataFrame([{"Player": name(p), "Runs": f"{n}/{rb['runs']}"}
                                   for p, n in sorted(rb["outs"].items(), key=lambda t: -t[1])]),
                     hide_index=True)
        st.info(f"Rolled the transfer in {rb['rolls']}/{rb['runs']} runs.")

# ----------------------------------------------------------------------- captain & lineup
with tabs[1]:
    st.markdown(f"#### Captain options for GW{NEXT}")
    st.caption("Each option is simulated 8,000 times. **Haul** = chance of 10+ points; **Ceiling** = the "
               "90th-percentile score. The ranking uses your goal setting: *Protect* ranks by expected points, "
               "while *Chase* rewards upside the field doesn't own.")
    show = cap_tab.head(8).copy()
    show["anytime"] = (show["id"].map(P["p_anytime_next"]) * 100).round(0)
    show = show[["player", "pos", "xp", "haul_pct", "blank_pct", "ceiling", "anytime", "owned_pct"]]
    show.columns = ["Player", "Pos", "xP", "Haul %", "Blank %", "Ceiling", "Bookies: scores %", "Owned %"]
    st.dataframe(show.round(1), hide_index=True, width="stretch")

    st.markdown(f"#### Best XI for GW{NEXT}")
    xi_rows = []
    for p in W0["xi"] + W0["bench"]:
        xi_rows.append({"": "XI" if p in W0["xi"] else "Bench", "Player": name(p), "Pos": P.at[p, "pos"],
                        "Fixture": fixture_str(p, NEXT), "xP": round(XP.at[p, NEXT], 2),
                        "xMins": int(P.at[p, "xmins_next"]), "Start %": int(100 * P.at[p, "p_start"]),
                        "Flag": flag(p)})
    st.dataframe(pd.DataFrame(xi_rows), hide_index=True, width="stretch")

# ----------------------------------------------------------------------- squad
with tabs[2]:
    st.markdown("Your current squad, with projected points for each upcoming gameweek.")
    rows = []
    for p in sorted(mgr.squad, key=lambda p: (P.at[p, "element_type"], -XP.loc[p, GWS].sum())):
        r = {"Player": name(p), "Pos": P.at[p, "pos"], "Team": TEAMS.at[P.at[p, "team"], "short_name"],
             "Sell £": mgr.sell_price.get(p), "Owned %": P.at[p, "selected_by_percent"]}
        for g in GWS:
            r[f"GW{g}"] = round(XP.at[p, g], 1)
        r["Total"] = round(XP.loc[p, GWS].sum(), 1)
        r["Flag"] = flag(p)
        rows.append(r)
    st.dataframe(pd.DataFrame(rows), hide_index=True, width="stretch")
    st.caption("BLANK weeks show 0. Double gameweeks add both fixtures together.")

# ----------------------------------------------------------------------- chips
with tabs[3]:
    windows = {c_["name"]: c_["stop_event"] for c_ in season.chips
               if c_["start_event"] <= NEXT <= c_["stop_event"]}
    if not mgr.chips_available:
        st.info("You have no chips left in this half of the season.")
    else:
        st.markdown("Chips are worth most in **double gameweeks** and **blank gameweeks**. Here are the best weeks "
                    "inside your planning horizon, based on your *planned* squad.")
        rep = advice.chip_report(plan, XP, mgr.chips_available, windows, counts, NEXT)
        for r in rep:
            txt = f"**{r['chip']}: best in GW{r['gw']}** · {r['why']}: {r['value']:.1f} xP"
            if r["player_id"]:
                txt += f" ({name(r['player_id'])})"
            if r["doubles"]:
                txt += f" · {r['doubles']} teams double that week"
            st.markdown(txt)
            if r.get("expires"):
                st.caption(f"Must be used by GW{r['expires']} or it's lost.")
        st.markdown("To commit to a chip week, set it under **Your situation** in the sidebar. "
                    "The transfer plan then builds toward it, for example lining up a strong bench for a Bench Boost.")

        if "wildcard" in mgr.chips_available:
            st.markdown("#### Wildcard check")
            if st.button("Compare: Wildcard this week vs. no Wildcard"):
                with st.spinner("Solving with a Wildcard…"):
                    wc = run_plan(P, XP, cache_key, squad_t, sell_t, {**settings, "wildcard_gw": NEXT})
                d = sum(w["xp"] for w in wc["weeks"]) - sum(w["xp"] for w in plan["weeks"])
                st.metric(f"Gain from a GW{NEXT} Wildcard over {len(GWS)} GWs", f"{d:+.1f} xP")
                st.caption("Rule of thumb: a Wildcard is worth playing when it gains roughly 15 or more points over "
                           "6 weeks, or when you have 3 or more problem players.")
                if d > 0:
                    st.write("Wildcard squad: " + ", ".join(name(p) for p in wc["weeks"][0]["squad"]))
        if "freehit" in mgr.chips_available:
            st.markdown("#### Free Hit check")
            fh_gw = st.selectbox("Gameweek", [g for g in GWS if g <= windows.get("freehit", 38)], format_func=lambda g: f"GW{g}  ({int((counts[g] == 0).sum())} "
                                 f"teams blank, {int((counts[g] >= 2).sum())} double)")
            if st.button("Value of a Free Hit that week"):
                budget = bank + sum(mgr.sell_price.values())
                with st.spinner("Building the best one-week squad…"):
                    sq, xi, cap, pts = run_free_hit(P, XP, cache_key, fh_gw, budget)
                mine = next(w for w in plan["weeks"] if w["gw"] == fh_gw)
                st.metric("Free Hit gain that week", f"{pts - mine['xp']:+.1f} xP")
                st.caption("Rule of thumb: a Free Hit should gain 10 or more points; save it for big blank gameweeks.")
                st.write("Free Hit XI: " + ", ".join(name(p) + (" ©" if p == cap else "") for p in xi))

# ----------------------------------------------------------------------- players
with tabs[4]:
    f1, f2, f3, f4 = st.columns(4)
    pos_f = f1.multiselect("Position", ["GKP", "DEF", "MID", "FWD"], default=["GKP", "DEF", "MID", "FWD"])
    max_price = f2.slider("Max price", 3.5, 16.0, 16.0, 0.5)
    max_own = f3.slider("Max ownership %", 0, 100, 100)
    min_start = f4.slider("Min start probability %", 0, 100, 50)
    t = P[P["pos"].isin(pos_f) & (P["price"] <= max_price) & (P["selected_by_percent"] <= max_own)
          & (P["p_start"] * 100 >= min_start) & (P["status"] != "u")].copy()
    t = t.sort_values("xp_horizon", ascending=False).head(150)
    view = pd.DataFrame({
        "Player": t["web_name"], "Pos": t["pos"], "Team": t["team"].map(TEAMS["short_name"]),
        "£": t["price"], "Owned %": t["selected_by_percent"],
        f"xP GW{NEXT}": t["xp_next"].round(2), f"xP next {len(GWS)}": t["xp_horizon"].round(1),
        "xP per £m": (t["xp_horizon"] / t["price"]).round(2),
        "Start %": (t["p_start"] * 100).round(0), "xG/90": t["xg90"].round(2), "xA/90": t["xa90"].round(2),
        "DefCon %": (t["p_defcon"] * 100).round(0),
        f"Scores GW{NEXT} % (odds)": (t["p_anytime_next"] * 100).round(0), "Pts": t["total_points"],
        "Next": [fixture_str(p, NEXT) for p in t.index], "In squad": ["✔" if p in mgr.squad else "" for p in t.index],
    })
    st.dataframe(view, hide_index=True, width="stretch", height=560)
    st.caption("xG/90 and xA/90 are adjusted for opponent strength and blended with a price-based prior, so a "
               "few lucky games don't inflate them. DefCon % = chance of earning defensive-contribution points "
               "in a start.")
    st.markdown("#### Differentials (under 10% owned)")
    dif = advice.differentials(P)
    st.dataframe(pd.DataFrame({"Player": dif["web_name"], "Pos": dif["pos"], "£": dif["price"],
                               "Owned %": dif["selected_by_percent"],
                               f"xP next {len(GWS)}": dif["xp_horizon"].round(1)}), hide_index=True)

# ----------------------------------------------------------------------- fixtures
with tabs[5]:
    metric = st.radio("Show", ["Expected goals scored", "Clean sheet chance"], horizontal=True)
    lam = proj["lam"]
    if metric == "Expected goals scored":
        val = lam.groupby(["team", "gw"])["lam_for"].sum().unstack()
        scale, fmt_s = "RdYlGn", ".2f"
    else:
        val = lam.assign(cs=np.exp(-lam["lam_against"])).groupby(["team", "gw"])["cs"].sum().unstack() * 100
        scale, fmt_s = "RdYlGn", ".0f"
    val = val.reindex(columns=GWS).fillna(0)
    val["sum"] = val.sum(axis=1)
    val = val.sort_values("sum", ascending=True).drop(columns="sum")
    labels = []
    for t_id in val.index:
        row = []
        for g in GWS:
            r = lam[(lam["team"] == t_id) & (lam["gw"] == g)]
            row.append("BLANK" if r.empty else "<br>".join(
                f"{TEAMS.at[o, 'short_name']}{'' if h else ' (a)'}" for o, h in zip(r["opp"], r["home"])))
        labels.append(row)
    fig = go.Figure(go.Heatmap(z=val.values, x=[f"GW{g}" for g in GWS], y=TEAMS.loc[val.index, "name"],
                               colorscale=scale, text=labels, texttemplate="%{text}",
                               hovertemplate="%{y} %{x}: %{z:" + fmt_s + "}<extra></extra>", showscale=False))
    fig.update_layout(height=760, margin=dict(l=10, r=10, t=10, b=10))
    st.plotly_chart(fig, width="stretch")
    st.caption("Model-based fixture difficulty: expected goals come from team attack and defence ratings fitted to "
               "this season's match xG, weighted toward recent games, with a home-advantage factor. "
               "Teams with the best runs are at the top.")
    om = proj.get("odds_match")
    if om is not None and not om.empty:
        st.markdown("#### Bookmakers vs. the xG model")
        st.caption("Where these disagree, the market usually knows something (team news, injuries, motivation). "
                   "The projections use 75% odds / 25% model.")
        fxi = season.fixtures.set_index("id")
        hl = proj["lam"][proj["lam"]["home"]].set_index("fixture")
        rows = []
        for r in om.itertuples():
            h, a = fxi.at[r.fixture, "team_h"], fxi.at[r.fixture, "team_a"]
            row = {"GW": int(fxi.at[r.fixture, "event"]),
                   "Match": f"{TEAMS.at[h, 'short_name']} v {TEAMS.at[a, 'short_name']}",
                   "Odds xG": f"{r.lam_home:.2f} – {r.lam_away:.2f}"}
            if r.fixture in hl.index:
                row["Model xG"] = f"{hl.at[r.fixture, 'lam_for_model']:.2f} – {hl.at[r.fixture, 'lam_against_model']:.2f}"
            row.update({"Home win %": round(100 * r.p_home), "Draw %": round(100 * r.p_draw),
                        "Away win %": round(100 * r.p_away),
                        "Home CS %": round(100 * np.exp(-r.lam_away)), "Away CS %": round(100 * np.exp(-r.lam_home)),
                        "Books": r.books})
            rows.append(row)
        st.dataframe(pd.DataFrame(rows), hide_index=True, width="stretch")
    rt = TEAMS.copy()
    rt = rt.assign(Attack=rt["att"].round(2), Defence=(1 / rt["def"]).round(2))[["name", "Attack", "Defence"]]
    st.dataframe(rt.sort_values("Attack", ascending=False).rename(columns={"name": "Team"}), hide_index=True)
    st.caption("1.00 = league average. Higher is better for both: Defence is shown inverted so higher means fewer "
               "goals conceded.")

# ----------------------------------------------------------------------- review
with tabs[6]:
    st.markdown("Judge decisions by their **expected value**, not by a single result. A good move can still blank. "
                "Track whether you beat your projections over many weeks.")
    hist = mgr.history[["event", "points", "event_transfers_cost", "overall_rank", "points_on_bench"]].copy()
    hist.columns = ["GW", "Points", "Hit cost", "Overall rank", "Bench pts"]
    log = advice.load_decisions(entry_id)
    if not log.empty:
        hist = hist.merge(log[["gw", "xp", "captain"]].rename(columns={"gw": "GW", "xp": "Projected", "captain": "Captain"}),
                          on="GW", how="left")
        hist["Projected"] = hist["Projected"].round(1)
    fig = go.Figure()
    fig.add_trace(go.Bar(x=hist["GW"], y=hist["Points"], name="Points"))
    if "Projected" in hist:
        fig.add_trace(go.Scatter(x=hist["GW"], y=hist["Projected"], name="Projected", mode="markers+lines"))
    fig.update_layout(height=320, margin=dict(l=10, r=10, t=10, b=10), xaxis_title="Gameweek")
    st.plotly_chart(fig, width="stretch")
    st.dataframe(hist.sort_values("GW", ascending=False), hide_index=True, width="stretch")
    if log.empty:
        st.caption("Save your plan each week (the button in the plan box) to build up a projected-vs-actual record.")

# ----------------------------------------------------------------------- how it works
with tabs[7]:
    st.markdown(f"""
**Why most approaches fall short:** last week's points are mostly noise. A striker with 0.6 xG blanks about
half the time. This tool predicts the *process* (chances, minutes, opponent) and plans over several weeks.

**1. Team strength.** Attack and defence ratings are fitted to every match this season, using expected goals
blended with actual goals ({int(100 * 0.65)}/{int(100 * 0.35)}). Recent games weigh more (8-gameweek half-life),
and there is a home-advantage factor (currently ×{proj['home_adv']:.2f}). This gives each fixture's
expected goals for and against.

**2. Player rates.** Per-90 xG, xA, saves, bonus and defensive actions, with each match adjusted for the opponent
it came against. Rates are then **shrunk toward a price-and-position baseline** (worth 600 minutes of data), so a
three-game hot streak can't fool it.

**3. Minutes.** Start probability from the last 10 matches (recent ones weigh most), typical minutes when starting,
chance of a sub appearance, and FPL's injury and suspension flags. Injured players recover gradually in later weeks.

**4. Points.** Everything is converted to this season's scoring: appearance, goals by position, assists,
clean sheets (needs 60+ minutes), goals conceded, saves, **defensive contribution** (the chance of reaching the
threshold in a start), bonus and cards. Double gameweeks add both fixtures; blanks score 0.

**5. Transfer plan.** A mixed-integer optimiser picks transfers, XI and captain for **all {len(GWS)} weeks at once**,
with the real rules: budget with selling prices (you keep half the profit), 3-per-club, formations, free-transfer
rollover (up to 5), -4 hits and chip weeks. Later weeks count a bit less (×{decay:.2f} per week).

**6. Uncertainty.** The robustness check re-solves with perturbed projections. The captain pick uses a full
simulation of outcomes, so you see haul and blank chances, not just an average. Your goal setting decides whether
to play safe or chase.

**7. Bookmaker odds** (when enabled). Match odds (1X2 plus over/under, averaged across about 20 UK bookmakers
with the margin removed) are converted to each team's expected goals and blended 75/25 with the xG model.
This drives clean-sheet chances, goals conceded and attacking returns. For the next gameweek, anytime-goalscorer
odds set each player's share of their team's goals (60% odds / 40% model). The bookmaker margin is removed by
scaling each team's players to the team's expected goals. Odds arrive about a week ahead, so later
gameweeks use the model alone.

**Not included (yet):** confirmed line-ups and price-change prediction. When the model and late team news
disagree, trust the team news.
""")
