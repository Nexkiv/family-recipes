"""Load the recipes from the private content repo into the database (db/schema.sql).

  read -s DATABASE_URL && export DATABASE_URL    # paste the connection string; it stays out of history
  python tools/load_db.py

DATABASE_URL lives only in the owner's shell, never in a file. For a database that isn't on this
Mac the connection must verify the server's certificate (sslmode=verify-full): download the
database's CA certificate (Supabase: Database settings > SSL) to ~/.postgresql/root.crt, or point
PGSSLROOTCERT at it.

It loads the build in dist/ (run tools/build_site.py first; deploy.sh does both): it refuses if the
content repo changed since that build, and records the build's version in cookbook.load_state. The
Worker serves database data only while that version matches the deployed site, so a visitor never
sees recipes from one version with images or tabs from another.

Safe to re-run: it all happens in one transaction, so readers see the old data or the new, never
half. Recipes are matched by slug (a renamed recipe lists its old slugs in "formerSlugs" and keeps
its row); their ingredients, steps, search terms, pages, tags and key photo are replaced, and
updated_at moves only when a recipe's JSON changed. Recipes, tags, facets and tabs no longer in the
content repo are deleted. Uploaded photos are never deleted: removing a recipe that still has
uploads stops the load. Nothing in family_data (the search log) is touched.
"""
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from PIL import Image

from build_index import build
from build_site import CONTENT_PATHS
from paths import DIST, SITE, content_dir

LOCAL_HOSTS = {None, "", "localhost", "127.0.0.1", "::1"}


def sections():
    """The binder tabs in site order, from SECTIONS in chrome.js (the one list of tabs)."""
    shared = SITE / "prototypes" / "chrome.js"
    found = re.search(r"SECTIONS = \[(.*?)\];", shared.read_text(), re.S)
    if not found:
        sys.exit(f"SECTIONS not found in {shared}.")
    return re.findall(r'name: "([^"]+)"', found.group(1))


def content_file(content, src):
    """A site path (assets/scans/x-p1.jpg) -> its file in the content repo (scans/x-p1.jpg)."""
    for folder, served in CONTENT_PATHS.items():
        if src.startswith(served + "/"):
            return content / folder / src[len(served) + 1:]
    sys.exit(f"{src} is not under any of {', '.join(CONTENT_PATHS.values())}.")


# family_data tables that point at recipes by slug: (table, column). After a load every value must
# be a current slug. (The search log isn't here: it's history and keeps old names on purpose.
# Family uploads join this list when they move into family_data.)
LINKED = []


def build_version(content):
    """The version of the build in dist/, after checking dist holds exactly the content repo's recipes."""
    stamp = DIST / "recipes" / "build.json"
    if not stamp.exists():
        sys.exit(f"No build at {DIST}. Run tools/build_site.py first (deploy.sh does both).")
    built = {p.name: p.read_bytes() for p in (DIST / "recipes").glob("*.json")
             if p.name not in ("build.json", "index.json", "tags.json", "search.json")}
    source = {p.name: p.read_bytes() for p in (content / "recipes").glob("*.json")}
    if built != source:
        changed = sorted(n for n in built.keys() | source.keys() if built.get(n) != source.get(n))
        sys.exit("The content repo changed since the last build (" + ", ".join(changed[:5]) +
                 (", ..." if len(changed) > 5 else "") + "). Run tools/build_site.py again first.")
    return json.loads(stamp.read_text())["version"]


def load(conn, content, version):
    """Load every recipe in content into the database and record version as the loaded build."""
    cur = conn.cursor()
    cur.execute("set local search_path = cookbook")
    _, facets, _ = build(content)  # stops on a tag or search term that breaks the rules
    tabs = sections()
    files = sorted((content / "recipes").glob("*.json"))
    if not files:
        sys.exit(f"No recipes in {content / 'recipes'}; nothing loaded.")
    recipes = [(json.loads(p.read_bytes()), hashlib.sha256(p.read_bytes()).hexdigest()) for p in files]
    bad = [f"{r['slug']}: {r['category']}" for r, _ in recipes if r["category"] not in tabs]
    if bad:
        sys.exit("Categories not in SECTIONS:\n  " + "\n  ".join(bad))

    cat = {name: cur.execute("""insert into category (name, sort_order) values (%s, %s)
        on conflict (name) do update set sort_order = excluded.sort_order returning id""", (name, i)).fetchone()[0]
           for i, name in enumerate(tabs, 1)}
    tag, facet_ids = {}, []
    for i, f in enumerate(facets, 1):
        fid = cur.execute("""insert into facet (name, sort_order) values (%s, %s)
            on conflict (name) do update set sort_order = excluded.sort_order returning id""", (f["facet"], i)).fetchone()[0]
        facet_ids.append(fid)
        for j, name in enumerate(f["tags"], 1):
            tag[name] = cur.execute("""insert into tag (name, facet_id, sort_order) values (%s, %s, %s)
                on conflict (name) do update set facet_id = excluded.facet_id, sort_order = excluded.sort_order
                returning id""", (name, fid, j)).fetchone()[0]

    # Renamed recipes keep their row (and so their photos): move an old slug to the new one first.
    for r, _ in recipes:
        for old in r.get("formerSlugs", []):
            cur.execute("""update recipe set slug = %s where slug = %s
                and not exists (select from recipe where slug = %s)""", (r["slug"], old, r["slug"]))
            for table, column in LINKED:
                cur.execute(f"update family_data.{table} set {column} = %s where {column} = %s", (r["slug"], old))

    # Recipes that left the content repo: drop their loaded key photos, then the recipes. A recipe
    # that still has uploaded photos makes this fail (no cascade on photo), and nothing is changed.
    slugs = [r["slug"] for r, _ in recipes]
    cur.execute("""delete from photo where uploaded_by_role = 'owner'
        and recipe_id in (select id from recipe where slug <> all(%s))""", (slugs,))
    cur.execute("delete from recipe where slug <> all(%s)", (slugs,))

    for r, digest in recipes:
        t = r.get("time") or {}
        prep, cook, wait = (t.get(k) or {} for k in ("prep", "cook", "wait"))
        rid = cur.execute("""
            insert into recipe (slug, former_slugs, title, subtitle, category_id, prep_minutes, prep_note, cook_minutes,
                                cook_note, wait_minutes, wait_note, wait_overnight, makes, notes, content_hash)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (slug) do update set former_slugs = excluded.former_slugs, title = excluded.title, subtitle = excluded.subtitle,
              category_id = excluded.category_id, prep_minutes = excluded.prep_minutes, prep_note = excluded.prep_note,
              cook_minutes = excluded.cook_minutes, cook_note = excluded.cook_note, wait_minutes = excluded.wait_minutes,
              wait_note = excluded.wait_note, wait_overnight = excluded.wait_overnight, makes = excluded.makes,
              notes = excluded.notes, content_hash = excluded.content_hash,
              updated_at = case when recipe.content_hash = excluded.content_hash then recipe.updated_at else now() end
            returning id""",
            (r["slug"], r.get("formerSlugs", []), r["title"], r["subtitle"], cat[r["category"]],
             prep.get("minutes"), prep.get("for"), cook.get("minutes"), cook.get("for"),
             wait.get("minutes"), wait.get("for"), bool(wait.get("overnight")), r.get("makes"), r["notes"], digest)).fetchone()[0]

        for table in ("recipe_ingredient", "recipe_step", "recipe_search_term", "scan_page", "recipe_tag"):
            cur.execute(f"delete from {table} where recipe_id = %s", (rid,))
        cur.execute("delete from photo where recipe_id = %s and is_key and uploaded_by_role = 'owner'", (rid,))

        items = [(g["name"], i) for g in r["ingredientGroups"] for i in g["items"]]
        cur.executemany("insert into recipe_ingredient (recipe_id, position, group_name, quantity, item, note) values (%s, %s, %s, %s, %s, %s)",
                        [(rid, n, group, i.get("qty"), i["item"], i.get("note")) for n, (group, i) in enumerate(items, 1)])
        cur.executemany("insert into recipe_step (recipe_id, position, text, note) values (%s, %s, %s, %s)",
                        [(rid, n, s["text"], s.get("note")) for n, s in enumerate(r["steps"], 1)])
        cur.executemany("insert into recipe_search_term (recipe_id, position, term) values (%s, %s, %s)",
                        [(rid, n, term) for n, term in enumerate(r["searchTerms"], 1)])
        pages = []
        for s in r["scans"]:
            with Image.open(content_file(content, s["src"])) as im:
                pages.append((rid, s["page"], s["src"], *im.size))
        cur.executemany("insert into scan_page (recipe_id, page_number, object_key, width, height) values (%s, %s, %s, %s, %s)", pages)
        cur.executemany("insert into recipe_tag (recipe_id, tag_id) values (%s, %s)", [(rid, tag[name]) for name in r["tags"]])
        if r["keyPhoto"]:
            data = content_file(content, r["keyPhoto"]["src"]).read_bytes()
            cur.execute("""insert into photo (recipe_id, uploaded_by_role, object_key, sha256, is_key, alt)
                values (%s, 'owner', %s, %s, true, %s)""",
                (rid, r["keyPhoto"]["src"], hashlib.sha256(data).hexdigest(), r["keyPhoto"]["alt"]))

    # Tags, facets and tabs that left their source lists (recipe_tag was rebuilt above, so a removed
    # tag is no longer referenced; a tab still in use fails the load through its foreign key).
    cur.execute("delete from tag where name <> all(%s)", (list(tag),))
    cur.execute("delete from facet where id <> all(%s)", (facet_ids,))
    cur.execute("delete from category where name <> all(%s)", (list(cat),))

    for table, column in LINKED:
        orphans = [v for (v,) in cur.execute(
            f"select distinct {column} from family_data.{table} where {column} <> all(%s)", (slugs,))]
        if orphans:
            sys.exit(f"family_data.{table} points at recipes that no longer exist: {', '.join(orphans)}. "
                     "Add the old slug to the renamed recipe's \"formerSlugs\".")

    cur.execute("""insert into load_state (build_version) values (%s)
        on conflict (id) do update set build_version = excluded.build_version, loaded_at = now()""", (version,))

    tables = [t for (t,) in cur.execute("select tablename from pg_tables where schemaname = 'cookbook' order by tablename")]
    return {t: cur.execute(f"select count(*) from {t}").fetchone()[0] for t in tables}


def connect(url):
    """Connect, insisting on a verified certificate for any database that isn't on this Mac."""
    info = conninfo_to_dict(url)
    host = info.get("host")
    if host in LOCAL_HOSTS or host.startswith("/"):
        return psycopg.connect(url)
    root = info.get("sslrootcert") or os.environ.get("PGSSLROOTCERT") or Path.home() / ".postgresql" / "root.crt"
    if root != "system" and not Path(root).is_file():
        sys.exit(f"No CA certificate at {root}. Download the database's CA certificate "
                 "(Supabase: Database settings > SSL) and save it there, or set PGSSLROOTCERT.")
    return psycopg.connect(url, sslmode="verify-full", sslrootcert=str(root))


if __name__ == "__main__":
    url = os.environ.get("DATABASE_URL") or sys.exit("Set DATABASE_URL to the database's connection string first.")
    content = content_dir()
    version = build_version(content)
    with connect(url) as conn:  # commits on success, rolls back on any error or exit
        counts = load(conn, content, version)
    print(", ".join(f"{n} {t}" for t, n in counts.items()))
