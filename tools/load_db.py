"""Load the recipes from the private content repo into the database (db/schema.sql).

  DATABASE_URL=postgresql://... python tools/load_db.py

Safe to re-run: it all happens in one transaction, so readers see the old data or the new, never
half. Recipes are matched by slug; their ingredients, steps, pages, tags and key photo are replaced,
and recipes no longer in the content repo are deleted. Uploaded family photos are left alone.
DATABASE_URL is set by the owner in their shell; it is never written into a file.
"""
import hashlib
import json
import os
import re
import sys

import psycopg
from PIL import Image

from build_index import build, read_vocabulary
from paths import SITE, content_dir


def sections():
    """The binder tabs in site order, from SECTIONS in shared.js (the one list of tabs)."""
    block = re.search(r"SECTIONS = \[(.*?)\];", (SITE / "prototypes" / "shared.js").read_text(), re.S).group(1)
    return re.findall(r'name: "([^"]+)"', block)


def wait_note(wait):
    """{"overnight": true, "for": "chilling"} -> "overnight, for chilling"."""
    parts = (["overnight"] if wait.get("overnight") else []) + ([f"for {wait['for']}"] if wait.get("for") else [])
    return ", ".join(parts) or None


def load(conn, content):
    build(content)  # stops on a tag that isn't in the vocabulary
    cur = conn.cursor()
    cat = {}
    for i, name in enumerate(sections(), 1):
        cat[name] = cur.execute("""insert into category (name, sort_order) values (%s, %s)
            on conflict (name) do update set sort_order = excluded.sort_order returning id""", (name, i)).fetchone()[0]
    tag = {}
    for f in read_vocabulary(content):
        for i, name in enumerate(f["tags"], 1):
            tag[name] = cur.execute("""insert into tag (name, facet, sort_order) values (%s, %s, %s)
                on conflict (name) do update set facet = excluded.facet, sort_order = excluded.sort_order
                returning id""", (name, f["facet"], i)).fetchone()[0]

    recipes = [json.loads(p.read_text()) for p in sorted((content / "recipes").glob("*.json"))]
    cur.execute("delete from recipe where slug <> all(%s)", ([r["slug"] for r in recipes],))
    for r in recipes:
        t = r.get("time") or {}
        rid = cur.execute("""
            insert into recipe (slug, title, subtitle, category_id, prep_minutes, cook_minutes, wait_minutes, wait_note, makes, notes)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (slug) do update set title = excluded.title, subtitle = excluded.subtitle,
              category_id = excluded.category_id, prep_minutes = excluded.prep_minutes, cook_minutes = excluded.cook_minutes,
              wait_minutes = excluded.wait_minutes, wait_note = excluded.wait_note, makes = excluded.makes,
              notes = excluded.notes, updated_at = now()
            returning id""",
            (r["slug"], r["title"], r["subtitle"], cat[r["category"]],
             t.get("prep", {}).get("minutes"), t.get("cook", {}).get("minutes"), t.get("wait", {}).get("minutes"),
             wait_note(t.get("wait", {})), r.get("makes"), r["notes"])).fetchone()[0]

        for table in ("recipe_ingredient", "recipe_step", "scan_page", "recipe_tag"):
            cur.execute(f"delete from {table} where recipe_id = %s", (rid,))
        cur.execute("delete from photo where recipe_id = %s and is_key and uploaded_by_role = 'owner'", (rid,))

        items = [(g["name"], i) for g in r["ingredientGroups"] for i in g["items"]]
        cur.executemany("insert into recipe_ingredient (recipe_id, position, group_name, quantity, item, note) values (%s, %s, %s, %s, %s, %s)",
                        [(rid, n, group, i.get("qty"), i["item"], i.get("note")) for n, (group, i) in enumerate(items, 1)])
        cur.executemany("insert into recipe_step (recipe_id, position, text, note) values (%s, %s, %s, %s)",
                        [(rid, n, s["text"], s.get("note")) for n, s in enumerate(r["steps"], 1)])
        pages = []
        for s in r["scans"]:
            with Image.open(content / "scans" / s["src"].rsplit("/", 1)[1]) as im:
                pages.append((rid, s["page"], s["src"], *im.size))
        cur.executemany("insert into scan_page (recipe_id, page_number, object_key, width, height) values (%s, %s, %s, %s, %s)", pages)
        cur.executemany("insert into recipe_tag (recipe_id, tag_id) values (%s, %s)", [(rid, tag[name]) for name in r["tags"]])
        if r["keyPhoto"]:
            data = (content / "photos" / r["keyPhoto"]["src"].rsplit("/", 1)[1]).read_bytes()
            cur.execute("""insert into photo (recipe_id, uploaded_by_role, object_key, sha256, is_key, alt)
                values (%s, 'owner', %s, %s, true, %s)""",
                (rid, r["keyPhoto"]["src"], hashlib.sha256(data).hexdigest(), r["keyPhoto"]["alt"]))

    counts = {t: cur.execute(f"select count(*) from {t}").fetchone()[0]
              for t in ("category", "tag", "recipe", "recipe_ingredient", "recipe_step", "scan_page", "recipe_tag", "photo")}
    print(", ".join(f"{n} {t}" for t, n in counts.items()))


if __name__ == "__main__":
    url = os.environ.get("DATABASE_URL") or sys.exit("Set DATABASE_URL to the database's connection string first.")
    with psycopg.connect(url, options="-c search_path=cookbook") as conn:  # commits on success, rolls back on error
        load(conn, content_dir())
