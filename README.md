# FPL Assistant

Enter your FPL ID and get a full plan for the next gameweek: transfers (planned over several weeks),
captain, starting XI and bench order, and chip timing.

## Run it

Double-click `run.bat`. On first run it builds the web app (needs Node.js), then opens http://127.0.0.1:8000.
Or run it by hand:

```
pip install -r requirements.txt
cd frontend && npm install && npm run build && cd ..
python -m uvicorn server.main:app --port 8000
```

Enter your FPL ID on the start screen. To find it, open your *Points* page on the FPL site; the number after
`/entry/` in the URL is your ID. The app remembers it, and `http://127.0.0.1:8000/?id=YOURID` works as a bookmark.

**Frontend development:** run the API as above, then `cd frontend && npm run dev`. Vite serves on port 5173 with hot reload and
proxies `/api` to port 8000.

### Structure
- `server/`: FastAPI. `engine.py` caches season data, odds and projections, and turns plans into JSON. `main.py` holds the routes and serves the built frontend.
- `frontend/`: React, TypeScript, Vite, Tailwind v4, Lucide icons and Recharts, in the card, table, segmented-control and progress-ring style of
  [opensourceui.in](https://opensourceui.in). Pages are in `src/pages`, shared pieces in `src/components`.
- `fpl/`: the model (unchanged; used by both UIs).
- `app.py`: the original Streamlit version, kept as a fallback (`pip install -r requirements-streamlit.txt`, then
  `python -m streamlit run app.py`).

### Deploy on Vercel
`vercel.json` defines one project with two services on one domain:

| Service | Root | Public path |
|---|---|---|
| `api` (FastAPI, `server.main:app`) | `.` | `/api/*` |
| `frontend` (Vite) | `frontend` | everything else |

The browser calls `/api/...` on the same domain and neither service calls the other, so there are no bindings.

- Add `ODDS_API_KEY` under the project's environment variables to use bookmaker odds.
- Functions can only write to a temporary folder (see `fpl/paths.py`), so caches start empty on each new instance.
  Instances share the odds they fetch through Vercel's Runtime Cache, so a new one normally costs no credits.
- To run both services together locally: `cd frontend && npm install && cd ..`, then `vercel dev`.

## Weekly routine

1. Open it a day or two before the deadline, then press **Refresh** after the press conferences.
2. If you've already made transfers this week, correct **Free transfers** and **Bank** under **Settings**
   (FPL only makes them public after the deadline).
3. Follow the **Gameweek plan** page. Press **How solid?** when a transfer looks marginal.
4. Click **Save this plan**, and compare projected with actual points on the **Review** page after the gameweek.
   Plans are saved in the browser you use, so they don't follow you to another device.
5. Press **Share** on the plan page for a picture of your plan to send to friends. It's drawn in your browser; nothing is uploaded.

## How it works

| Layer | File | What it does |
|---|---|---|
| Data | `fpl/api.py`, `fpl/data.py` | Public FPL API with a disk cache; match-level history for every player |
| Projections | `fpl/projections.py` | Team attack/defence from match xG; opponent-adjusted per-90 rates shrunk to a price prior; minutes model; this season's scoring incl. defensive contributions |
| Your team | `fpl/my_team.py` | Squad, selling prices (50% profit rule), free-transfer count, chips left |
| Planning | `fpl/optimizer.py` | Multi-week mixed-integer plan: transfers, hits, FT rollover, XI, captain, chips; robustness re-solves; Free Hit squad |
| Advice | `fpl/advice.py` | Captain simulation (haul/blank chances), ownership-aware risk modes, chip timing, decision log |

## Does it beat "use past points"?

`python backtest.py` rebuilds the model for each past gameweek using only earlier matches, then checks
what actually happened. On GW6–15 of 2026/27:

| Method | Correlation with next-GW points | Avg next-GW points of its top 30 picks |
|---|---|---|
| **This model** | **0.43** | **4.50** |
| Recent form (last 4 GWs) | 0.36 | 3.68 |
| Points per game | 0.30 | 2.91 |

Injury flags are switched off in the backtest to avoid hindsight. Single gameweeks remain noisy: the edge
shows up across many decisions, not every week.

## Bookmaker odds (The Odds API)

Your key lives in `.streamlit/secrets.toml` as `ODDS_API_KEY = "..."`. Keep that file private.
You can also set the `ODDS_API_KEY` environment variable instead.

- **Match odds** (1X2 plus over/under from about 20 UK bookmakers, margin removed) → each team's expected goals,
  blended 75% odds / 25% xG model. Covers roughly the next 2 gameweeks.
- **Anytime-goalscorer odds** for the next gameweek → each player's share of their team's goals
  (60% odds / 40% model), scaled so the bookmaker margin is removed.
- **Credits:** about 2 per match-odds refresh plus up to 10 per goalscorer refresh. Early in the week they
  are refreshed every 1–2 days, rising to every 3–6 hours near the deadline, and less often if credits run low.
  Even with constant visitors that is designed to fit the free 500 per month. Credits left are shown in the sidebar.
- Turn either source off under **Bookmaker odds** in the sidebar. If the API is unreachable, the app falls back
  to cached odds, then to the model alone.

## Not included yet
Confirmed line-ups and price-change prediction.
