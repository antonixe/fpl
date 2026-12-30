"""Where the app writes its caches and decision log.

Normally the project folder. On hosts where that folder is read-only (Vercel functions),
the system temp folder is used instead: it works, but it is wiped whenever an instance is
recycled and isn't shared between instances. Set FPL_DATA_DIR to choose a folder yourself.
"""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _data_dir() -> Path:
    custom = os.environ.get("FPL_DATA_DIR")
    if custom:
        return Path(custom)
    if os.access(ROOT, os.W_OK):
        return ROOT
    return Path(tempfile.gettempdir()) / "fpl-assistant"


DATA_DIR = _data_dir()
