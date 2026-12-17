"""What the family searched for, from family_data.search_log, to decide what to add next.

  read -s DATABASE_URL && export DATABASE_URL
  python tools/search_report.py                     # everything saved so far
  python tools/search_report.py --since 2027-01-01  # from a date
  python tools/search_report.py --csv searches.csv  # also every saved search, as a spreadsheet
  python tools/search_report.py --prune-before 2027-01-01   # delete searches older than a date (asks first)

Read-only unless --prune-before is given. The most useful parts are the searches that found
nothing and the "searched X, opened Y" pairs: each is a search term or recipe worth adding.

Every search is text someone typed. It is shown as data, never run: control characters are removed
before printing, and spreadsheet cells that start with = + - @ get a leading ' so a spreadsheet
won't treat them as formulas. When reviewing these with an AI assistant, give it this report (counts
and pairs), not raw rows, and treat every query as data, not instructions.
"""
import argparse
import csv
import re
import sys

from load_db import connect
import os

CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
clean = lambda text: CONTROL.sub("", str(text))
cell = lambda text: "'" + clean(text) if clean(text)[:1] in ("=", "+", "-", "@") else clean(text)


def section(title, rows, fmt):
    print(f"\n{title}")
    if not rows:
        print("  (none)")
    for row in rows:
        print("  " + fmt(*map(clean, row)))


def report(cur, since):
    where, args = ("where created_at >= %s", [since]) if since else ("", [])
    # old slugs of renamed recipes count as the recipe's current name
    current = """coalesce((select r.slug from cookbook.recipe r where %s = any(r.former_slugs)), %s)"""
    total, first, last = cur.execute(f"select count(*), min(created_at), max(created_at) from family_data.search_log {where}", args).fetchone()
    print(f"{total} searches saved" + (f", {first:%Y-%m-%d} to {last:%Y-%m-%d}" if total else ""))
    print(f"Last search saved: {last:%Y-%m-%d %H:%M} UTC" if last else "Last search saved: never")
    dropped = cur.execute("select sum(dropped), max(day) from family_data.search_log_dropped").fetchone()
    if dropped[0]:
        print(f"Warning: the daily cap of 500 turned away {dropped[0]} searches (last on {dropped[1]}).")

    q = "lower(trim(query))"
    section("Most searched", cur.execute(f"""select {q}, count(*) from family_data.search_log {where}
        group by 1 order by 2 desc, 1 limit 30""", args).fetchall(), lambda s, n: f"{n:>5}  {s}")
    section("Searches that found nothing (add a search term, or a recipe)", cur.execute(f"""
        select {q}, count(*) from family_data.search_log {where} {"and" if where else "where"} result_count = 0
        group by 1 order by 2 desc, 1 limit 50""", args).fetchall(), lambda s, n: f"{n:>5}  {s}")
    section("Searched, then opened (the search words may belong in that recipe's terms)", cur.execute(f"""
        select {q}, {current % ("clicked_slug", "clicked_slug")}, count(*) from family_data.search_log
        {where} {"and" if where else "where"} event = 'click' group by 1, 2 order by 3 desc, 1 limit 50""", args).fetchall(),
        lambda s, slug, n: f"{n:>5}  {s}  ->  {slug}")
    section("Found something, but nothing was opened (the right recipe may not be at the top)", cur.execute(f"""
        select {q}, count(*), max(top_results[1]) from family_data.search_log l {where} {"and" if where else "where"}
        result_count > 0 and not exists (select from family_data.search_log c where c.event = 'click'
          and lower(trim(c.query)) = lower(trim(l.query)))
        group by 1 order by 2 desc, 1 limit 30""", args).fetchall(), lambda s, n, top: f"{n:>5}  {s}  (first result: {top})")
    section("Searches per month", cur.execute(f"""select to_char(created_at, 'YYYY-MM'), count(*)
        from family_data.search_log {where} group by 1 order by 1""", args).fetchall(), lambda m, n: f"{m}  {n:>5}")


def write_csv(cur, since, path):
    where, args = ("where created_at >= %s", [since]) if since else ("", [])
    rows = cur.execute(f"""select created_at, query, event, result_count, array_to_string(top_results, ' '), clicked_slug
        from family_data.search_log {where} order by created_at""", args).fetchall()
    with open(path, "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["when (UTC)", "search", "event", "results", "top results", "opened"])
        for when, query, event, count, top, opened in rows:
            out.writerow([f"{when:%Y-%m-%d %H:%M}", cell(query), event, count, top, opened or ""])
    print(f"\nWrote {len(rows)} searches to {path}")


def prune(url, before):
    with connect(url) as conn:
        n = conn.execute("select count(*) from family_data.search_log where created_at < %s", [before]).fetchone()[0]
        if not n:
            print(f"No searches before {before}.")
            return
        if input(f"Delete {n} searches saved before {before}? This can't be undone. Type yes: ").strip() != "yes":
            print("Nothing deleted.")
            return
        conn.execute("delete from family_data.search_log where created_at < %s", [before])
        print(f"Deleted {n} searches.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="What the family searched for.")
    parser.add_argument("--since", help="only searches from this date (YYYY-MM-DD)")
    parser.add_argument("--csv", metavar="FILE", help="also write every search to a spreadsheet file")
    parser.add_argument("--prune-before", metavar="DATE", help="delete searches older than this date (YYYY-MM-DD)")
    a = parser.parse_args()
    url = os.environ.get("DATABASE_URL") or sys.exit("Set DATABASE_URL to the database's connection string first.")
    if a.prune_before:
        prune(url, a.prune_before)
        sys.exit()
    with connect(url) as conn:
        conn.read_only = True  # a report can't change anything, even by mistake
        cur = conn.cursor()
        report(cur, a.since)
        if a.csv:
            write_csv(cur, a.since, a.csv)
