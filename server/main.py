"""FPL Assistant web API (FastAPI).

Run:  python -m uvicorn server.main:app --port 8000
The built React app (frontend/dist) is served from the same port.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from fpl import api as fpl_api
from server.engine import ENGINE, Settings

app = FastAPI(title="FPL Assistant API")
DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"


class SettingsIn(BaseModel):
    horizon: int = Field(6, ge=3, le=8)
    decay: float = Field(0.9, ge=0.5, le=1.0)
    risk: str = "Balanced"
    max_transfers: int = Field(3, ge=0, le=5)
    max_hits: int = Field(1, ge=0, le=4)
    free_transfers: int | None = Field(None, ge=0, le=5)
    bank: float | None = Field(None, ge=0, le=100)
    wildcard_gw: int | None = None
    bench_boost_gw: int | None = None
    triple_captain_gw: int | None = None
    locked: list[int] = []
    banned: list[int] = []
    use_odds: bool = True
    use_scorers: bool = True
    made: list[list[int]] = []

    def to(self) -> Settings:
        return Settings(**self.model_dump())


class TeamRequest(BaseModel):
    entry_id: int
    settings: SettingsIn = SettingsIn()
    gw: int | None = None


@app.exception_handler(fpl_api.FPLError)
async def fpl_error(_: Request, exc: fpl_api.FPLError):
    msg = str(exc)
    if msg.startswith("Not found: entry"):
        return JSONResponse(status_code=404, content={"detail": "No FPL team found with that ID. Check the number "
                                                                "in your Points page URL."})
    return JSONResponse(status_code=503, content={"detail": msg})


@app.exception_handler(ValueError)
async def value_error(_: Request, exc: ValueError):
    return JSONResponse(status_code=422, content={"detail": f"Transfers already made: {exc}."})


@app.exception_handler(RuntimeError)
async def runtime_error(_: Request, exc: RuntimeError):
    return JSONResponse(status_code=422, content={"detail": f"{exc}. Try removing some locked players or "
                                                            "allowing more hits."})


@app.get("/api/meta")
async def meta():
    return await run_in_threadpool(ENGINE.meta)


@app.post("/api/dashboard")
async def dashboard(req: TeamRequest):
    return await run_in_threadpool(ENGINE.dashboard, req.entry_id, req.settings.to())


@app.post("/api/robustness")
async def robust(req: TeamRequest):
    return await run_in_threadpool(ENGINE.robustness, req.entry_id, req.settings.to())


@app.post("/api/wildcard")
async def wildcard(req: TeamRequest):
    return await run_in_threadpool(ENGINE.wildcard, req.entry_id, req.settings.to())


@app.post("/api/freehit")
async def freehit(req: TeamRequest):
    if req.gw is None:
        raise HTTPException(400, "gw is required")
    return await run_in_threadpool(ENGINE.free_hit, req.entry_id, req.settings.to(), req.gw)


@app.post("/api/players")
async def players(settings: SettingsIn):
    return await run_in_threadpool(ENGINE.players, settings.to())


@app.post("/api/fixtures")
async def fixtures(settings: SettingsIn):
    return await run_in_threadpool(ENGINE.fixtures, settings.to())


@app.get("/api/review/{entry_id}")
async def review(entry_id: int):
    return await run_in_threadpool(ENGINE.review, entry_id)


@app.post("/api/decision")
async def decision(req: TeamRequest):
    return await run_in_threadpool(ENGINE.save_decision, req.entry_id, req.settings.to())


@app.post("/api/refresh")
async def refresh():
    ENGINE.refresh()
    return {"ok": True}


# ------------------------------------------------------------------ frontend
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    async def spa(path: str):
        f = DIST / path
        if path and f.is_file():
            return FileResponse(f)
        # never cache the shell, so a rebuilt app is picked up on reload (assets are content-hashed)
        return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-cache"})
