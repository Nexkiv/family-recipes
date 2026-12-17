"""Build the lists the browsing and search pages read, from the private content repo:

- index.json:  one line per recipe (slug, title, subtitle, section, tags, page-1 thumbnail).
- tags.json:   the tag vocabulary in its facets (Dish type, Heritage, ...), read from the tables in
               <content>/docs/tag-vocabulary.md, so that doc stays the one place tags are defined.
- search.json: what the search box searches, one entry per recipe (see search_entry()).

The run stops, naming the recipe, on:
- a tag that isn't in the vocabulary (so a typo can't make a stray tag page);
- a recipe without "searchTerms" (use [] to say it needs none) or with terms that break the rules in
  check_terms(): no diet or allergy claims (those are tags a person confirms), at most 20 terms of
  at most 40 characters, plain letters, digits, spaces and hyphens, no duplicates.

tools/build_site.py writes these into dist/; the Worker answers the same paths from the database
when it's in step with the deploy, and tools/serve.py builds them fresh on each request while previewing.

  python tools/build_index.py OUT_DIR     # writes OUT_DIR/index.json, tags.json and search.json
"""
import json
import re
import sys
from pathlib import Path

from paths import content_dir

MAX_TERMS, MAX_TERM_LENGTH = 20, 40
# Diet and allergy claims stay out of search terms: they're tags, always confirmed by a person.
# Whole words, so "nutmeg" or "walnut" are fine; a word ending in "free" is a claim.
DIET_WORDS = re.compile(
    r"\b(gluten|dairy|lactose|vegan|vegetarian|veggie|keto|paleo|allerg\w*|celiac|coeliac|diabetic|"
    r"kosher|halal|whole30|plant-based|low-carb|low carb|low-fat|low fat|low-sugar|sugar-free|\w+-free|\w+ free)\b")
TERM_CHARS = re.compile(r"^(?:[^\W_]|[ -])+$")  # letters (Greek too) and digits, spaces, hyphens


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


def check_terms(terms):
    """The problems with one recipe's searchTerms, as short phrases (empty when they're fine)."""
    if not isinstance(terms, list):
        return ["searchTerms is missing (use [] if the recipe needs none)"]
    problems = []
    if len(terms) > MAX_TERMS:
        problems.append(f"{len(terms)} terms (at most {MAX_TERMS})")
    seen = set()
    for t in terms:
        if not isinstance(t, str) or not t.strip():
            problems.append(f"empty or non-text term {t!r}")
            continue
        if len(t) > MAX_TERM_LENGTH:
            problems.append(f'"{t}" is longer than {MAX_TERM_LENGTH} characters')
        if t != t.strip().lower() or "  " in t:
            problems.append(f'"{t}" should be lowercase, single-spaced and trimmed')
        if not TERM_CHARS.match(t):
            problems.append(f'"{t}" has characters other than letters, digits, spaces and hyphens')
        if DIET_WORDS.search(t):
            problems.append(f'"{t}" is a diet or allergy claim (use a confirmed tag instead)')
        if t in seen:
            problems.append(f'"{t}" is listed twice')
        seen.add(t)
    return problems


def search_entry(r, thumb):
    """One recipe as the search box sees it: the fields it searches, plus what a result shows."""
    return {
        "slug": r["slug"], "title": r["title"], "subtitle": r["subtitle"], "category": r["category"],
        "tags": r["tags"], "searchTerms": r["searchTerms"],
        "ingredients": [i["item"] for g in r["ingredientGroups"] for i in g["items"]],
        "steps": " ".join(s["text"] for s in r["steps"]),
        "notes": " ".join(r["notes"]),
        "thumb": thumb,
    }


def read_recipes(content=None):
    content = content or content_dir()
    return [json.loads(f.read_text()) for f in sorted((content / "recipes").glob("*.json"))]


def build(content=None):
    """Return (recipe entries, tag facets, search entries), or exit naming every problem found."""
    content = content or content_dir()
    facets = read_vocabulary(content)
    known = {t for f in facets for t in f["tags"]}
    entries, search, problems = [], [], []
    for r in read_recipes(content):
        problems += [f"{r['slug']}: tag {t!r} isn't in docs/tag-vocabulary.md" for t in r["tags"] if t not in known]
        problems += [f"{r['slug']}: {p}" for p in check_terms(r.get("searchTerms"))]
        thumb = f"assets/thumbs/{r['slug']}.jpg" if (content / "thumbs" / f"{r['slug']}.jpg").exists() else None
        entries.append({"slug": r["slug"], "title": r["title"], "subtitle": r["subtitle"],
                        "category": r["category"], "tags": r["tags"], "thumb": thumb})
        if not problems:
            search.append(search_entry(r, thumb))
    if problems:
        sys.exit("Fix these in the content repo first:\n  " + "\n  ".join(problems))
    return entries, facets, search


def as_lines(items):
    """A JSON array with one item per line, so diffs and reviews stay readable."""
    return "[\n" + ",\n".join("  " + json.dumps(e, ensure_ascii=False) for e in items) + "\n]\n"


def write(out_dir: Path, content=None):
    entries, facets, search = build(content)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "index.json").write_text(as_lines(entries))
    (out_dir / "tags.json").write_text(as_lines(facets))
    (out_dir / "search.json").write_text(as_lines(search))
    print(f"{len(entries)} recipes, {sum(len(f['tags']) for f in facets)} tags in {len(facets)} facets, "
          f"{sum(len(s['searchTerms']) for s in search)} search terms -> {out_dir}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    write(Path(sys.argv[1]))
