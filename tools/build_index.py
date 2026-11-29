"""Build the two lists the browsing pages read, from the private content repo:

- index.json: one line per recipe (slug, title, subtitle, section, tags, page-1 thumbnail).
- tags.json: the tag vocabulary in its facets (Dish type, Heritage, ...), read from the tables in
  <content>/docs/tag-vocabulary.md, so that doc stays the one place tags are defined.

A recipe tag that isn't in the vocabulary stops the run, so a typo can't make a stray tag page.
The site has no database yet; these files stand in for its queries. tools/build_site.py writes them
into dist/, and tools/serve.py builds them fresh on each request while previewing.

  python tools/build_index.py OUT_DIR     # writes OUT_DIR/index.json and OUT_DIR/tags.json
"""
import json
import re
import sys
from pathlib import Path

from paths import content_dir


def read_vocabulary(content):
    """Facets in document order: each "## Heading" whose table starts with a "Tag" column."""
    facets, facet, in_table = [], None, False
    for line in (content / "docs" / "tag-vocabulary.md").read_text().splitlines():
        if line.startswith("## "):
            # "Diet and allergy (always confirmed by a person)" -> "Diet and allergy"
            facet = {"facet": re.sub(r"\s*\(.*\)$", "", line[3:]).strip(), "tags": []}
            in_table = False
        elif facet and line.startswith("| Tag |"):
            in_table = True
            facets.append(facet)
        elif in_table and line.startswith("|") and not line.startswith("|---"):
            facet["tags"].append(line.split("|")[1].strip())
        elif not line.startswith("|"):
            in_table = False
    return facets


def build(content=None):
    """Return (recipe entries, tag facets), or exit naming any tag that isn't in the vocabulary."""
    content = content or content_dir()
    facets = read_vocabulary(content)
    known = {t for f in facets for t in f["tags"]}
    entries, unknown = [], []
    for f in sorted((content / "recipes").glob("*.json")):
        r = json.loads(f.read_text())
        unknown += [f"{r['slug']}: {t}" for t in r["tags"] if t not in known]
        entries.append({
            "slug": r["slug"],
            "title": r["title"],
            "subtitle": r["subtitle"],
            "category": r["category"],
            "tags": r["tags"],
            "thumb": f"assets/thumbs/{r['slug']}.jpg" if (content / "thumbs" / f"{r['slug']}.jpg").exists() else None,
        })
    if unknown:
        sys.exit("Tags not in docs/tag-vocabulary.md:\n  " + "\n  ".join(unknown))
    return entries, facets


def as_lines(items):
    """A JSON array with one item per line, so diffs and reviews stay readable."""
    return "[\n" + ",\n".join("  " + json.dumps(e, ensure_ascii=False) for e in items) + "\n]\n"


def write(out_dir: Path, content=None):
    entries, facets = build(content)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "index.json").write_text(as_lines(entries))
    (out_dir / "tags.json").write_text(as_lines(facets))
    print(f"{len(entries)} recipes, {sum(len(f['tags']) for f in facets)} tags in {len(facets)} facets -> {out_dir}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    write(Path(sys.argv[1]))
