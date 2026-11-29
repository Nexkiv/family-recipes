"""Check that this public repo holds no private recipe content. Run it before every push.

  python tools/check_public.py            # the files in the working tree
  python tools/check_public.py --history  # every file in every commit, too

Fails when:
- a name or recipe title from <content>/private-words.txt appears (the list itself stays in the
  private content repo, so this check needs that checkout);
- an image sits outside the allowed folders (recipe scans and photos belong in the content repo);
- the private word list itself has been copied into this repo.
Tzatziki is shared freely, so it isn't on the list.
"""
import re
import subprocess
import sys
from pathlib import Path

from paths import ROOT, content_dir

IMAGE = re.compile(r"\.(jpe?g|png|webp|heic|gif)$", re.IGNORECASE)
IMAGES_ALLOWED = ("docs/images/",)  # design-doc screenshots and diagrams
SKIP = (".git/", ".venv/", "dist/", "tools/__pycache__/", "worker/node_modules/", ".wrangler/", "worker/.wrangler/")


def load_words():
    words = [w.strip() for w in (content_dir() / "private-words.txt").read_text().splitlines()]
    words = [w for w in words if w and not w.startswith("#")]
    # whole words or phrases, any capitalization
    return re.compile("|".join(rf"(?<![A-Za-z0-9]){re.escape(w)}(?![A-Za-z0-9])" for w in sorted(words, key=len, reverse=True)).encode(),
                      re.IGNORECASE)


def problems_in(path: str, data: bytes, words):
    out = []
    if path.endswith("private-words.txt"):
        out.append(f"{path}: the private word list belongs in the content repo")
    if IMAGE.search(path) and not path.startswith(IMAGES_ALLOWED):
        out.append(f"{path}: image outside {', '.join(IMAGES_ALLOWED)}")
    elif not IMAGE.search(path):
        for m in words.finditer(data):
            out.append(f"{path}: \"{m.group().decode(errors='replace')}\"")
    return out


def check_tree(words):
    out = []
    for f in sorted(ROOT.rglob("*")):
        rel = f.relative_to(ROOT).as_posix()
        if f.is_file() and not rel.startswith(SKIP) and rel != "tools/check_public.py":
            out += problems_in(rel, f.read_bytes(), words)
    return out


def check_history(words):
    git = lambda *a, **k: subprocess.run(["git", "-C", str(ROOT), *a], capture_output=True, check=True, **k).stdout
    out, seen = [], set()
    for line in git("rev-list", "--all", "--objects").decode().splitlines():
        sha, _, path = line.partition(" ")
        if not path or sha in seen or path == "tools/check_public.py":
            continue
        seen.add(sha)
        if git("cat-file", "-t", sha).strip() == b"blob":
            out += [f"(history) {p}" for p in problems_in(path, git("cat-file", "-p", sha), words)]
    log = git("log", "--all", "--format=%H %B")
    out += [f"(commit message) \"{m.group().decode()}\"" for m in words.finditer(log)]
    return out


if __name__ == "__main__":
    words = load_words()
    found = check_tree(words) + (check_history(words) if "--history" in sys.argv else [])
    for p in sorted(set(found)):
        print(p)
    print(f"{len(set(found))} problem(s)" if found else "Clean: no private names, titles or recipe images found.")
    sys.exit(1 if found else 0)
