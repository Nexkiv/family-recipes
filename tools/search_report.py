"""What the family searched for, from family_data.search_log, to decide what to add next.

  read -s DATABASE_URL && export DATABASE_URL
  python tools/search_report.py                     # everything saved so far
  python tools/search_report.py --since 2027-01-01  # from a date
  python tools/search_report.py --csv searches.csv  # also every saved row, as a spreadsheet
  python tools/search_report.py --prune-before 2027-01-01   # delete searches older than a date (asks first)

Read-only unless --prune-before is given. A search saves a row when typing pauses, on Enter and on
opening a result, so the report counts each query once per minute: a feel for what people look
for, not an exact count. The most useful parts are the searches that found nothing and the
"searched X, opened Y" pairs: each is a search term or recipe worth adding.

Every search is text someone typed. It is shown as data, never run: control characters are removed
before printing, and spreadsheet cells that start with = + - @ get a leading ' so a spreadsheet
won't treat them as formulas. When reviewing these with an AI assistant, give it this report (counts
and pairs), not raw rows, and treat every query as data, not instructions.
"""
import argparse
import csv
import re
import sys

from db import connect, database_url

CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")


def clean(text):
    return CONTROL.sub("", str(text))


def cell(text):
    """A spreadsheet-safe cell: a leading = + - @ can't start a formula."""
    text = clean(text)
    return "'" + text if text[:1] in ("=", "+", "-", "@") else text


# One row per search: a query's rows within the same minute (pause, Enter, click) count once.
# A clicked slug from before a rename counts as the recipe's current slug.
SEARCHES = """with searches as (
  select lower(trim(query)) as q, date_trunc('minute', created_at) as minute,
         max(result_count) as result_count, max(top_results[1]) as first_result,
         max(coalesce((select r.slug from cookbook.recipe r where clicked_slug = any(r.former_slugs)), clicked_slug)) as opened
  from family_data.search_log where created_at >= %(since)s group by 1, 2)
"""


def section(title, rows, fmt):
    print(f"\n{title}")
    if not rows:
        print("  (none)")
    for row in rows:
        print("  " + fmt(*map(clean, row)))


def report(cur, since):
    args = {"since": since or "-infinity"}
    rows, first, last = cur.execute("""select count(*), min(created_at), max(created_at)
        from family_data.search_log where created_at >= %(since)s""", args).fetchone()
    searches = cur.execute(SEARCHES + "select count(*) from searches", args).fetchone()[0]
    print(f"About {searches} searches ({rows} saved rows)" + (f", {first:%Y-%m-%d} to {last:%Y-%m-%d}" if rows else ""))
    print(f"Last search saved: {last:%Y-%m-%d %H:%M} UTC" if last else "Last search saved: never")
    dropped = cur.execute("select sum(dropped), max(day) from family_data.search_log_dropped").fetchone()
    if dropped[0]:
        print(f"Warning: the daily cap turned away {dropped[0]} searches (last on {dropped[1]}).")

    section("Most searched", cur.execute(SEARCHES + """select q, count(*) from searches
        group by q order by 2 desc, 1 limit 30""", args).fetchall(), lambda q, n: f"{n:>5}  {q}")
    section("Searches that found nothing (add a search term, or a recipe)", cur.execute(SEARCHES + """
        select q, count(*) from searches where result_count = 0 group by q order by 2 desc, 1 limit 50""", args).fetchall(),
        lambda q, n: f"{n:>5}  {q}")
    section("Searched, then opened (the search words may belong in that recipe's terms)", cur.execute(SEARCHES + """
        select q, opened, count(*) from searches where opened is not null group by q, opened order by 3 desc, 1 limit 50""",
        args).fetchall(), lambda q, slug, n: f"{n:>5}  {q}  ->  {slug}")
    section("Found something, but nothing was opened (the right recipe may not be at the top)", cur.execute(SEARCHES + """
        select q, count(*), max(first_result) from searches where result_count > 0 and opened is null
        group by q order by 2 desc, 1 limit 30""", args).fetchall(), lambda q, n, top: f"{n:>5}  {q}  (first result: {top})")
    section("Searches per month", cur.execute(SEARCHES + """select to_char(minute, 'YYYY-MM'), count(*)
        from searches group by 1 order by 1""", args).fetchall(), lambda m, n: f"{m}  {n:>5}")


def write_csv(cur, since, path):
    rows = cur.execute("""select created_at, query, event, result_count, array_to_string(top_results, ' '), clicked_slug
        from family_data.search_log where created_at >= %(since)s order by created_at""", {"since": since or "-infinity"}).fetchall()
    with open(path, "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["when (UTC)", "search", "event", "results", "top results", "opened"])
        for when, query, event, count, top, opened in rows:
            out.writerow([f"{when:%Y-%m-%d %H:%M}", cell(query), event, count, top, opened or ""])
    print(f"\nWrote {len(rows)} saved rows to {path}")


def prune(url, before):
    with connect(url) as conn:
        n = conn.execute("select count(*) from family_data.search_log where created_at < %s", [before]).fetchone()[0]
        if not n:
            print(f"No searches before {before}.")
            return
        if input(f"Delete {n} saved rows from before {before}? This can't be undone. Type yes: ").strip() != "yes":
            print("Nothing deleted.")
            return
        conn.execute("delete from family_data.search_log where created_at < %s", [before])
        print(f"Deleted {n} rows.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="What the family searched for.")
    parser.add_argument("--since", help="only searches from this date (YYYY-MM-DD)")
    parser.add_argument("--csv", metavar="FILE", help="also write every saved row to a spreadsheet file")
    parser.add_argument("--prune-before", metavar="DATE", help="delete searches older than this date (YYYY-MM-DD)")
    a = parser.parse_args()
    url = database_url()
    if a.prune_before:
        prune(url, a.prune_before)
        sys.exit()
    with connect(url) as conn:
        conn.read_only = True  # a report can't change anything, even by mistake
        cur = conn.cursor()
        report(cur, a.since)
        if a.csv:
            write_csv(cur, a.since, a.csv)
