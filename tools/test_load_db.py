"""Check the database's promises against a throwaway local database. Never point this at Supabase:
it rebuilds the schema, adds a fake upload and fake searches, and sets cookbook_worker's password.

  docker run -d --name cookbook-pg -e POSTGRES_PASSWORD=<any> -p 127.0.0.1:54329:5432 postgres:17
  TEST_DATABASE_URL=postgresql://postgres:<any>@127.0.0.1:54329/postgres python tools/test_load_db.py
"""
import os
import secrets
import shutil
import sys
import tempfile
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from load_db import LOCAL_HOSTS, load
from paths import ROOT, content_dir

SCHEMA = (ROOT / "db" / "schema.sql").read_text()


def fails(fn, why):
    """Run fn and require it to fail (an error or a sys.exit)."""
    try:
        fn()
    except (psycopg.Error, SystemExit) as e:
        print(f"ok  {why} ({str(e).splitlines()[0]})")
        return
    sys.exit(f"FAIL  {why}: it went through")


def check(ok, why):
    if not ok:
        sys.exit(f"FAIL  {why}")
    print(f"ok  {why}")


def main():
    url = os.environ.get("TEST_DATABASE_URL") or sys.exit(__doc__)
    if conninfo_to_dict(url).get("host") not in LOCAL_HOSTS:
        sys.exit("TEST_DATABASE_URL must be a local database.")
    content = content_dir()

    def run(content_dir, version="test-1"):
        with psycopg.connect(url) as conn:
            return load(conn, content_dir, version)

    def sql(query, *args, conninfo=url):
        with psycopg.connect(conninfo, autocommit=True) as conn:
            cur = conn.execute(query, args or None)
            return cur.fetchall() if cur.description else None

    sql(SCHEMA)
    first = run(content)
    stamps = sql("select slug, updated_at from cookbook.recipe order by slug")
    check(run(content) == first and sql("select slug, updated_at from cookbook.recipe order by slug") == stamps,
          f"re-running changes nothing, updated_at included ({first['recipe']} recipes)")
    check(sql("select build_version from cookbook.load_state") == [("test-1",)], "the loaded build version is recorded")
    check(first["recipe_search_term"] > 0, f"search terms are loaded ({first['recipe_search_term']})")

    # The Worker's role: it may read recipes, add searches, ask for the activity count; nothing else.
    password = secrets.token_hex(16)
    sql(f"alter role cookbook_worker login password '{password}'")
    worker = make_conninfo(url, user="cookbook_worker", password=password)
    check(sql("select count(*) from cookbook.recipe", conninfo=worker)[0][0] == first["recipe"], "the Worker can read recipes")
    sql("""insert into family_data.search_log (query, result_count, top_results, event)
           values ('yogurt sauce', 1, '{tzatziki}', 'pause')""", conninfo=worker)
    check(sql("select count(*) from family_data.search_log")[0][0] == 1, "the Worker can add a search")
    fails(lambda: sql("select * from family_data.search_log", conninfo=worker), "the Worker can't read searches")
    fails(lambda: sql("delete from family_data.search_log", conninfo=worker), "the Worker can't delete searches")
    fails(lambda: sql("delete from cookbook.tag", conninfo=worker), "the Worker can't change recipes")
    check(sql("select last_7_days from family_data.search_log_activity()", conninfo=worker) == [(1,)],
          "the Worker can read the 7-day search count")
    fails(lambda: sql("""insert into family_data.search_log (query, result_count, event)
                         values (E'bad\\u0007', 0, 'pause')""", conninfo=worker), "the database rejects a control character")
    fails(lambda: sql("""insert into family_data.search_log (query, result_count, top_results, event)
                         values ('x', 0, '{"<b>"}', 'pause')""", conninfo=worker), "the database rejects a result that isn't a slug")

    sql(SCHEMA)  # rebuild the content; family data must survive
    check(sql("select count(*) from family_data.search_log")[0][0] == 1, "searches survive re-running schema.sql")
    run(content)

    sql("""insert into family_data.search_log (query, result_count, event)
           select 'cap test ' || n, 0, 'pause' from generate_series(1, 505) n""")
    check(sql("select count(*) from family_data.search_log where created_at >= date_trunc('day', now())")[0][0] == 500
          and sql("select dropped from family_data.search_log_dropped where day = current_date") == [(6,)],
          "the daily cap keeps 500 searches and counts the rest as dropped")
    sql("delete from family_data.search_log; delete from family_data.search_log_dropped")

    # A renamed recipe keeps its row (and its photos) through "formerSlugs".
    with tempfile.TemporaryDirectory() as tmp:
        renamed = Path(tmp)
        for name in ("docs", "scans", "photos", "thumbs"):
            (renamed / name).symlink_to(content / name)
        shutil.copytree(content / "recipes", renamed / "recipes")
        f = renamed / "recipes" / "tzatziki.json"
        old_id = sql("select id from cookbook.recipe where slug = 'tzatziki'")[0][0]
        f.write_text(f.read_text().replace('"slug": "tzatziki"', '"slug": "tzatziki-sauce",\n  "formerSlugs": ["tzatziki"]', 1))
        run(renamed)
        check(sql("select id from cookbook.recipe where slug = 'tzatziki-sauce'") == [(old_id,)],
              "a renamed recipe keeps its row through formerSlugs")
    run(content)

    slug, rid = sql("select slug, id from cookbook.recipe where slug <> 'tzatziki' order by slug limit 1")[0]
    sql("""insert into cookbook.photo (recipe_id, uploaded_by_role, object_key, sha256)
           values (%s, 'family', 'uploads/test.jpg', 'test')""", rid)
    run(content)
    check(sql("select count(*) from cookbook.photo where uploaded_by_role = 'family'")[0][0] == 1, "a family upload survives a reload")

    with tempfile.TemporaryDirectory() as tmp:  # content without that recipe, then with none at all
        partial = Path(tmp)
        for name in ("docs", "scans", "photos", "thumbs"):
            (partial / name).symlink_to(content / name)
        shutil.copytree(content / "recipes", partial / "recipes")
        (partial / "recipes" / f"{slug}.json").unlink()
        fails(lambda: run(partial), "removing a recipe that has uploads stops the load")
        check(sql("select count(*) from cookbook.recipe")[0][0] == first["recipe"], "...and nothing was changed")
        for f in (partial / "recipes").glob("*.json"):
            f.unlink()
        fails(lambda: run(partial), "an empty recipes folder is refused")

    fails(lambda: sql(SCHEMA), "schema.sql refuses to rebuild while family uploads are in cookbook.photo")
    sql("delete from cookbook.photo where uploaded_by_role = 'family'")
    print("All checks passed.")


if __name__ == "__main__":
    main()
