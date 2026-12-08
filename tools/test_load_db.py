"""Check the loader's promises against a throwaway local database. Never point this at Supabase:
it rebuilds the schema and adds a fake upload.

  docker run -d --name cookbook-pg -e POSTGRES_PASSWORD=<any> -p 127.0.0.1:54329:5432 postgres:17
  TEST_DATABASE_URL=postgresql://postgres:<any>@127.0.0.1:54329/postgres python tools/test_load_db.py
"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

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


def main():
    url = os.environ.get("TEST_DATABASE_URL") or sys.exit(__doc__)
    if conninfo_to_dict(url).get("host") not in LOCAL_HOSTS:
        sys.exit("TEST_DATABASE_URL must be a local database.")
    content = content_dir()

    def run(content_dir):
        with psycopg.connect(url) as conn:
            return load(conn, content_dir)

    def sql(query, *args):
        with psycopg.connect(url, autocommit=True) as conn:
            cur = conn.execute(query, args or None)
            return cur.fetchall() if cur.description else None

    sql(SCHEMA)
    first = run(content)
    stamps = sql("select slug, updated_at from cookbook.recipe order by slug")
    assert run(content) == first and sql("select slug, updated_at from cookbook.recipe order by slug") == stamps
    print(f"ok  re-running changes nothing, updated_at included ({first['recipe']} recipes)")

    slug, rid = sql("select slug, id from cookbook.recipe order by slug limit 1")[0]
    sql("""insert into cookbook.photo (recipe_id, uploaded_by_role, object_key, sha256)
           values (%s, 'family', 'uploads/test.jpg', 'test')""", rid)
    run(content)
    assert sql("select count(*) from cookbook.photo where uploaded_by_role = 'family'")[0][0] == 1
    print("ok  a family upload survives a reload")

    with tempfile.TemporaryDirectory() as tmp:  # content without that recipe, then with none at all
        partial = Path(tmp)
        for name in ("docs", "scans", "photos", "thumbs"):
            (partial / name).symlink_to(content / name)
        shutil.copytree(content / "recipes", partial / "recipes")
        (partial / "recipes" / f"{slug}.json").unlink()
        fails(lambda: run(partial), "removing a recipe that has uploads stops the load")
        assert sql("select count(*) from cookbook.recipe")[0][0] == first["recipe"]
        print("ok  ...and nothing was changed")
        for f in (partial / "recipes").glob("*.json"):
            f.unlink()
        fails(lambda: run(partial), "an empty recipes folder is refused")

    fails(lambda: sql(SCHEMA), "schema.sql refuses to drop the schema once uploads exist")
    sql("delete from cookbook.photo where uploaded_by_role = 'family'")
    print("All checks passed.")


if __name__ == "__main__":
    main()
