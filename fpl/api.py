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

BASE = "https://fantasy.premierleague.com/api/"
CACHE_DIR = Path(__file__).resolve().parent.parent / ".cache"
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
    CACHE_DIR.mkdir(exist_ok=True)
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


def element_summaries(pids, ttl: int = 6 * 3600, workers: int = 8, progress=None):
    """Fetch many player histories in parallel. Returns {pid: summary}."""
    pids = list(pids)
    out = {}

    def one(pid):
        try:
            return pid, element_summary(pid, ttl)
        except FPLError:
            return pid, None

    with ThreadPoolExecutor(max_workers=workers) as ex:
        for i, (pid, data) in enumerate(ex.map(one, pids)):
            if data is not None:
                out[pid] = data
            if progress:
                progress((i + 1) / len(pids))
    return out


def entry(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/", ttl)


def entry_history(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/history/", ttl)


def entry_picks(entry_id: int, event: int, ttl: int = 600):
    return get(f"entry/{entry_id}/event/{event}/picks/", ttl)


def entry_transfers(entry_id: int, ttl: int = 600):
    return get(f"entry/{entry_id}/transfers/", ttl)
