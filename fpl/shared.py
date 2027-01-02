"""A small store shared by every server, so that what one has fetched serves them all.

On Vercel this is the Runtime Cache: it comes with the project, needs no setup and survives new
deployments, but entries can be dropped at any time. Anywhere else, or if it can't be reached, nothing
is shared and each server relies on its own files.
"""
from __future__ import annotations

import os

_store = None
if os.environ.get("VERCEL"):
    os.environ.setdefault("VERCEL_TELEMETRY_DISABLED", "1")  # the package reports usage statistics otherwise
    try:
        from vercel.cache import RuntimeCache
        _store = RuntimeCache(namespace="fpl")
    except ImportError:
        pass


def get(key: str):
    if _store is None:
        return None
    try:
        return _store.get(key)
    except Exception:
        return None


def put(key: str, value, keep: int):
    """keep: seconds to hold on to it."""
    if _store is None:
        return
    try:
        _store.set(key, value, {"ttl": keep})
    except Exception:
        pass
