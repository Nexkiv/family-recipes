"""Assemble dist/, the folder the Cloudflare Worker serves: the site code plus the private content.

  python tools/build_site.py

dist/ is rebuilt from scratch each time and is never committed (.gitignore). The content lands at the
paths the pages already use: recipes/, assets/scans/, assets/thumbs/, assets/photos/.
"""
import hashlib
import json
import shutil

import build_index
from paths import DIST, SITE, content_dir

# content folder -> where the pages expect it in dist/
CONTENT_PATHS = {"recipes": "recipes", "scans": "assets/scans", "thumbs": "assets/thumbs", "photos": "assets/photos"}
JUNK = shutil.ignore_patterns(".DS_Store", "__pycache__")


def main():
    content = content_dir()
    leftovers = [p for p in CONTENT_PATHS.values() if any((SITE / p).glob("*"))]
    if leftovers:
        raise SystemExit(f"Recipe content found in site/ ({', '.join(leftovers)}). It belongs in {content}.")

    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(SITE, DIST, ignore=JUNK)
    for src, dest in CONTENT_PATHS.items():
        if (content / src).is_dir():
            shutil.copytree(content / src, DIST / dest, ignore=JUNK, dirs_exist_ok=True)
    try:
        build_index.write(DIST / "recipes", content)
    except build_index.BuildProblems as e:
        raise SystemExit(str(e))

    # Stamp script, style and font links with a hash of this build, so browsers never mix old and new files.
    digest = hashlib.sha256()
    for f in sorted(p for p in DIST.rglob("*") if p.is_file()):
        digest.update(f.relative_to(DIST).as_posix().encode())
        digest.update(f.read_bytes())
    version = digest.hexdigest()[:8]
    for f in [*DIST.rglob("*.html"), *DIST.rglob("*.js"), *DIST.rglob("*.css")]:
        text = f.read_text()
        if "?v=dev" in text:
            f.write_text(text.replace("?v=dev", f"?v={version}"))
    # The same version tells the Worker whether the database holds this build's recipes: tools/load_db.py
    # records it, and deploy.sh passes it to the Worker, which only serves database data when they match.
    (DIST / "recipes" / "build.json").write_text(json.dumps({"version": version}) + "\n")

    files = sum(1 for p in DIST.rglob("*") if p.is_file())
    print(f"Built {DIST} ({files} files, version {version}) from {content}")


if __name__ == "__main__":
    main()
