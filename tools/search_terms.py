"""Review every recipe's search terms in one file, then put them back into each recipe's JSON.

  python tools/search_terms.py export   # <content>/search-terms-review.json: every recipe's title and terms
  python tools/search_terms.py import   # check the review file, write each recipe's "searchTerms", delete it

Each recipe's JSON stays the one place its terms live (open the recipe to edit one); the review file
is only for skimming or drafting them all at once: other names, misspellings, Greek spellings and
plain descriptions. import applies the same rules as the build (tools/build_index.py check_terms:
no diet or allergy claims, at most 20 terms of 40 characters, plain characters, no duplicates) and
changes nothing unless every recipe passes. It rewrites only the "searchTerms" line of each recipe
file, right after "tags", so the rest of the file keeps its layout.
"""
import json
import re
import sys

from build_index import check_terms, read_recipes
from paths import content_dir

REVIEW = "search-terms-review.json"
TERMS_LINE = re.compile(r'^  "searchTerms": .*,$', re.M)
TAGS_LINE = re.compile(r'^  "tags": .*,$', re.M)


def export(content):
    out = content / REVIEW
    if out.exists():
        sys.exit(f"{out} already exists: import it or delete it first.")
    recipes = {r["slug"]: {"title": r["title"], "searchTerms": r.get("searchTerms", [])} for r in read_recipes(content)}
    out.write_text("{\n" + ",\n".join(
        f'  {json.dumps(slug)}: {{"title": {json.dumps(v["title"], ensure_ascii=False)}, '
        f'"searchTerms": {json.dumps(v["searchTerms"], ensure_ascii=False)}}}'
        for slug, v in recipes.items()) + "\n}\n")
    print(f"Wrote {out} ({len(recipes)} recipes). Edit the terms, then run: python tools/search_terms.py import")


def with_terms(text, terms):
    """The recipe file's text with its searchTerms line set (replaced, or added after "tags")."""
    line = f'  "searchTerms": {json.dumps(terms, ensure_ascii=False)},'
    new, replaced = TERMS_LINE.subn(lambda _: line, text, count=1)
    if replaced:
        return new
    tags = TAGS_LINE.search(text)
    if not tags:
        raise ValueError('no one-line "tags" entry to put the terms after')
    return text[:tags.end()] + "\n" + line + text[tags.end():]


def rewrite(text, terms):
    """The recipe file's new text, or ValueError if setting the terms would change anything else."""
    new_text = with_terms(text, terms)
    if json.loads(new_text) != json.loads(text) | {"searchTerms": terms}:
        raise ValueError("rewriting the file would change more than its terms")
    return new_text


def import_(content):
    review = content / REVIEW
    if not review.exists():
        sys.exit(f"No {review}: run export first.")
    terms = {slug: v["searchTerms"] for slug, v in json.loads(review.read_text()).items()}
    files = {json.loads(f.read_text())["slug"]: f for f in (content / "recipes").glob("*.json")}
    problems = [f"{slug}: not a recipe" for slug in terms if slug not in files]
    problems += [f"{slug}: missing from the review file" for slug in files if slug not in terms]
    problems += [f"{slug}: {p}" for slug, t in terms.items() if slug in files for p in check_terms(t)]
    updates = {}
    for slug, t in terms.items():
        if slug not in files:
            continue
        old_text = files[slug].read_text()
        try:
            new_text = rewrite(old_text, t)
        except ValueError as e:
            problems.append(f"{slug}: {e}")
            continue
        if new_text != old_text:
            updates[files[slug]] = new_text
    if problems:
        sys.exit("Nothing changed. Fix these in the review file:\n  " + "\n  ".join(problems))
    for f, text in updates.items():
        f.write_text(text)
    review.unlink()
    print(f"Updated {len(updates)} recipe files and removed {review.name}. Review the diff, then commit the content repo.")


if __name__ == "__main__":
    commands = {"export": export, "import": import_}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    commands[sys.argv[1]](content_dir())
