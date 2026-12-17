# Karatassos Family Recipes

Mother's handwritten recipe binder as a website: typed recipes you can search, plus her original pages to see or print.

**Live:** https://family-recipes.family-recipes-worker.workers.dev (family password; graders get a time-limited one)

The recipes themselves are private: they live in a separate private repo (`family-recipes-content`) and are only served behind the password. This repo is the code.

CS 452 (BYU, Fall 2026) final project. [Final report](docs/final-report.md) · [Initial design](docs/initial-design.md) · [Project log](docs/project-log.md)

| Path | What |
|---|---|
| `site/` | The site's pages, styles and scripts (no recipes) |
| `worker/` | Cloudflare Worker: the password gate in front of the site |
| `tools/build_site.py`, `tools/deploy.sh` | Build `dist/` (code + private content) and deploy it |
| `tools/ingest_scans.py`, `tools/build_index.py` | Import scans into the content repo; build the recipe and tag lists |
| `db/schema.sql`, `tools/load_db.py` | The database: recipes (rebuilt from the content repo) and family data (search log, never dropped); the loader |
| `tools/search_terms.py` | Review every recipe's search terms in one file, then write them back into each recipe |
| `tools/search_report.py` | What the family searched for (run on the owner's Mac; read-only unless `--prune-before`) |
| `tools/test_load_db.py`, `tools/test_worker_data.mjs`, `tools/test_search.mjs` | Tests against a local Postgres in Docker, and the search test set |
| `site/vendor/` | MiniSearch 7.2.0 (MIT), pinned, for search |
| `site/prototypes/` | Three design directions on the same data |
| `tools/prepare_image.py` | Rotates, optionally flattens a phone photo of a page, resizes, and strips metadata (incl. GPS) |
| `tools/simplify_corner.py` | Builds the card's corner ornaments from the family's drawing in `tools/source/` |
| `docs/` | Design doc, diagrams, log |

## Run locally

Clone the private content repo next to this one (`../family-recipes-content`), or set `CONTENT_DIR`.

```sh
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python tools/serve.py     # preview at http://localhost:8452 (this Mac only, no password)
tools/deploy.sh                     # check the content repo is pushed, build, deploy (needs `npx wrangler login`)
```

Passwords are Worker secrets, changed with `./password.sh` in the content repo (family, grader with an end date, session key).
