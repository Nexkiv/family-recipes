"""Where the code and the private content live, shared by the tools.

The recipes, scans and photos are private, so they live in a separate private repo checked out
next to this one (../family-recipes-content). Set CONTENT_DIR to use a different folder.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
DIST = ROOT / "dist"
CONTENT = Path(os.environ.get("CONTENT_DIR") or ROOT.parent / "family-recipes-content").expanduser().resolve()


def content_dir() -> Path:
    """The content folder, or exit with a clear message if it isn't there."""
    if not (CONTENT / "recipes").is_dir():
        sys.exit(f"No recipe content at {CONTENT}. Clone family-recipes-content next to this repo, "
                 "or set CONTENT_DIR to its folder.")
    return CONTENT
