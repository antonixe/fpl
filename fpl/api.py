"""Thin client for the public FPL API with an on-disk cache.

Every response is cached as JSON under .cache/ with a time-to-live, so the app
stays fast and polite to the FPL servers when you re-run it.
"""
from __future__ import annotations

import hashlib
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

from .paths import DATA_DIR

BASE = "https://fantasy.premierleague.com/api/"
CACHE_DIR = DATA_DIR / ".cache"
HEADERS = {"User-Agent": "Mozilla/5.0 (fpl-assistant)"}

_session = requests.Session()
_session.headers.update(HEADERS)


class FPLError(RuntimeError):
    pass


def _cache_path(path: str) -> Path:
    key = hashlib.md5(path.encode()).hexdigest()
    return CACHE_DIR / f"{key}.json"


def get(path: str, ttl: int = 3600, retries: int = 3):
    """GET an API path (e.g. 'bootstrap-static/') with caching.

    ttl is in seconds; ttl=0 forces a fresh download.
    """
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cp = _cache_path(path)
    if ttl and cp.exists() and time.time() - cp.stat().st_mtime < ttl:
        return json.loads(cp.read_text(encoding="utf-8"))

    last_err = None
    for attempt in range(retries):
        try:
            r = _session.get(BASE + path, timeout=30)
            if r.status_code == 404:
                raise FPLError(f"Not found: {path}")
            if r.status_code == 503:
                raise FPLError("The FPL API is updating (usually around a deadline). Try again in a few minutes.")
            r.raise_for_status()
            data = r.json()
            cp.write_text(json.dumps(data), encoding="utf-8")
            return data
        except FPLError:
            raise
        except Exception as e:  # network hiccup: back off and retry
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    # fall back to a stale cache rather than failing outright
    if cp.exists():
        return json.loads(cp.read_text(encoding="utf-8"))
    raise FPLError(f"Could not reach the FPL API ({last_err})")


def bootstrap(ttl: int = 1800):
    return get("bootstrap-static/", ttl)


def fixtures(ttl: int = 1800):
    return get("fixtures/", ttl)


def element_summary(pid: int, ttl: int = 6 * 3600):
    return get(f"element-summary/{pid}/", ttl)


FINGERPRINT_INDEX = CACHE_DIR / "summaries_index.json"
MAX_SUMMARY_AGE = 7 * 24 * 3600  # re-check a player at least weekly, to pick up late data corrections


def event_live(gw: int, ttl: int = 1800):
    """Every player's stats for one gameweek, in one request."""
    return get(f"event/{gw}/live/", ttl)


def element_summaries(pids, ttl: int = 6 * 3600, workers: int = 8, progress=None, fingerprints: dict | None = None,
                      patch=None):
    """Fetch many player histories in parallel. Returns {pid: summary}.

    With fingerprints ({pid: str} built from data that changes whenever a player's
    match history does), a cached history is reused for as long as its fingerprint
    is unchanged, however old it is (up to MAX_SUMMARY_AGE). Only players whose
    data moved are downloaded, and a Refresh between matches costs none.

    patch(pid, cached_summary | None) -> summary | None may bring a stale cached history
    up to date, or build a missing one, without downloading it (e.g. from the gameweek
    "live" data); None means download it after all.
    """
    pids = list(pids)
    out = {}
    index: dict = {}
    if fingerprints is not None and FINGERPRINT_INDEX.exists():
        try:
            index = json.loads(FINGERPRINT_INDEX.read_text(encoding="utf-8"))
        except ValueError:
            index = {}
    now = time.time()

    def fresh_enough(pid) -> bool:
        cp = _cache_path(f"element-summary/{pid}/")
        if not cp.exists():
            return False
        if fingerprints is not None:
            return index.get(str(pid)) == fingerprints.get(pid) and now - cp.stat().st_mtime < MAX_SUMMARY_AGE
        return bool(ttl) and now - cp.stat().st_mtime < ttl

    def one(pid):
        try:
            if fresh_enough(pid):
                return pid, element_summary(pid, 10**9), True
            cp = _cache_path(f"element-summary/{pid}/")
            if patch is not None:
                try:
                    patched = patch(pid, json.loads(cp.read_text(encoding="utf-8")) if cp.exists() else None)
                except Exception:
                    patched = None
                if patched is not None:
                    cp.write_text(json.dumps(patched), encoding="utf-8")
                    return pid, patched, True
            data = element_summary(pid, 0)
            # get() falls back to a stale cache when the download fails: don't mark that as current
            current = _cache_path(f"element-summary/{pid}/").stat().st_mtime >= now - 1
            return pid, data, current
        except FPLError:
            return pid, None, False

    with ThreadPoolExecutor(max_workers=workers) as ex:
        for i, (pid, data, current) in enumerate(ex.map(one, pids)):
            if data is not None:
                out[pid] = data
                if fingerprints is not None and pid in fingerprints and current:
                    index[str(pid)] = fingerprints[pid]
            if progress:
                progress((i + 1) / len(pids))
    if fingerprints is not None:
        FINGERPRINT_INDEX.write_text(json.dumps(index), encoding="utf-8")
    return out


def entry(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/", ttl)


def entry_history(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/history/", ttl)


def entry_picks(entry_id: int, event: int, ttl: int = 600):
    return get(f"entry/{entry_id}/event/{event}/picks/", ttl)


def entry_transfers(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/transfers/", ttl)
