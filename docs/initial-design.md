# Initial design: Karatassos Family Recipes

A website for my mother's handwritten recipe binder. Each recipe gets a typed page that's easy to read and search, and you can still see or print her original handwritten page.

| Mother's page | Typed recipe card | On a phone |
|---|---|---|
| ![Mother's handwritten tzatziki page](images/original-page.jpg) | ![Typed tzatziki recipe card](images/recipe-card.jpg) | ![Recipe card on a phone](images/recipe-card-phone.jpg) |

Live (family password required): **https://family-recipes.family-recipes-worker.workers.dev**. Graders get a time-limited password.

## Goals

- Scan every page in Mother's binder (Thanksgiving week) and type each one up.
- Lay out each recipe page like the binder page: title on top, key photo top right, ingredients, then method.
- Print the original handwritten page with one button.
- Let family add photos of what they made. Every upload is checked (file type, size, re-encoded) before it's stored.
- Binder sections as tabs (Sides, Soups, Mains, Breads, Cookies, Pies, Cakes, Treats, Drinks) and tags that cut across them (Greek, Christmas, Easy, Eaten with a fork…).
- Keep the collection private: the whole site sits behind one family password (redesign below).
- ~~Search across all recipes~~ **Done 12/17:** instant, typo-tolerant search in the browser, with other names, misspellings and Greek spellings for each recipe, a reason for every result, and an anonymous search log for a yearly review.
- Still planned: "Ask the cookbook" ("something with yogurt for a party"), answers with links to the recipes.

## ERD

![ERD](images/erd-v4.png)

Built as `db/schema.sql` (12/7; search and the two-part layout 12/17), loaded by `tools/load_db.py`, checked by `tools/test_load_db.py` and `tools/test_worker_data.mjs`.

| Decision | Why |
|---|---|
| Ingredients and steps are rows, not one text blob | Lets search match ingredients, keeps order, and fits mixed sections like "Cinnamon Coating". |
| `scan_page` is its own table | Some pages say "continue on back", so one recipe can have several original pages. |
| `recipe_tag` many-to-many, with `suggested_by` | Jev can suggest tags; a person confirms them. |
| `photo.uploaded_by_role`, `photo.deleted_at` | Uploads show right away. Deleting hides a photo and keeps it 30 days to restore. Grader uploads disappear when grader access ends. |
| `photo.is_key` instead of `recipe.key_photo_id` | Avoids a recipe↔photo foreign-key cycle (partial unique index: one key photo per recipe). |
| `facet` table for tag groups | The home page shows groups in a set order; a group is renamed in one row. |
| Prep / Cook / Wait as columns, each with a note, plus `wait_overnight` | Matches the card's time slots, so rules like "Quick" (not overnight) are plain SQL. |
| `notes` as `text[]` | Mother's notes are separate paragraphs; order is kept without another table. |
| `content_hash` on recipe | Reloads replace a recipe's rows, so `updated_at` moves only when its JSON really changed. |
| `photo.uploaded_by_role = 'owner'` | Key photos loaded from the binder; no site sign-in has this role. |
| No cascade from recipe to photo | Removing a recipe that has family uploads fails instead of deleting them. |
| Two schemas: `cookbook` and `family_data` | Recipes can always be rebuilt from the content repo, so `schema.sql` drops and rebuilds `cookbook`; what the family creates (search logs, later uploads) exists only here, so `family_data` is never dropped and refers to recipes by slug (the loader checks those links once uploads live there). |
| `recipe_search_term` | Other names, misspellings and Greek spellings people search by, drafted with AI and reviewed; never diet or allergy claims (those are tags a person confirms). |
| `load_state` (build version) | The Worker uses the database only when it holds the same build as the deployed site, so recipes, images and tabs never come from different versions. |
| `search_log` (insert-only, capped) | A year of real searches shows what to add next. No person, browser or IP is stored; graders' searches aren't saved; at most 500 rows a day, enforced by the database. |
| Deny-by-default permissions | Every grant is listed in `schema.sql`, and the run stops if any table has access that isn't. |
| `recipe_embedding` (deferred) | One vector per recipe once "Ask the cookbook" has an embedding service; not built yet. |

## System design

![System design](images/system-design-v2.png)

| Piece | Choice | Why / alternative | Cost |
|---|---|---|---|
| Site + gate | Cloudflare Worker with static assets, `workers.dev` | Every request passes the password check before any file is served; a family domain later | Free tier |
| Database + search | Supabase Postgres + pgvector | Relational data + vectors in one place; used it for the Conference RAG project. Reached only by the Worker | Free tier |
| Scans | Bundled with the Worker's static assets | Only served after the password check | $0 |
| Family photos | Cloudflare R2, private bucket | 10 GB free, no download fees, read only by the Worker. Oracle Cloud (Prof. Reynolds' other suggestion) gives 20 GB but harder setup | $0 (card on file) |
| Upload checks | The same Worker | Checks and re-encodes (Images binding) before anything is stored | Free tier |
| Tag suggestions | Jev (TypeSafe AI), called directly | Suggests tags from the tag list; a person confirms | ~$0.04 per M tokens |
| "Ask the cookbook" | Deferred | Recipe text goes only to Claude (transcription) and Jev, so no outside embedding service for now | — |

**Security boundaries** (redesigned 11/28: the recipes are private)
- **One door.** Every request, including scans, thumbnails and recipe data, goes through the Worker (`run_worker_first`). Without a valid sign-in, pages go to the sign-in page and everything else gets 401.
- **Passwords.**
  - The family shares one sentence: capitals and extra spaces are ignored, and it can be rotated.
  - Graders get a separate sentence with an end date at most 60 days out; a bad or missing date leaves it off.
  - Both are Worker secrets, set by the owner with a private script, never stored in code.
  - The goal is keeping bots and strangers out, not stopping a determined attacker.
- **Sessions.**
  - A signed `__Host-` cookie (HttpOnly, Secure, SameSite=Lax) lasts 90 days. Graders' cookies end at their end date.
  - Changing a password ends that role's sessions; this is also the only way to revoke a stolen cookie.
- **Failing closed.** If the secrets are missing, every page answers 503.
- **Forms.** Sign-in, sign-out and (later) uploads accept posts only from this site (`Sec-Fetch-Site` / `Origin`). After sign-in the redirect target must be a path on this site.
- **Headers.**
  - Everything is `noindex`, and `robots.txt` disallows all.
  - Pages and recipe data are `no-store`; images are cached privately for a day.
  - The CSP blocks framing and outside scripts.
- **Uploads (to build).**
  - Checks: real file type by first bytes, 15 MB cap, re-encoded to at most 2000 px (drops GPS and hidden payloads).
  - Limits: 50 per browser per day, uploads stop at 8 GB, billing alert on.
  - Visibility: no approval step, since everyone uploading has the password.
  - Graders can delete only their own uploads.
- **Database (schema built 12/7).** Supabase's Data API is off; only the Worker connects, as `cookbook_worker`, which can read the recipes and add rows to the search log, nothing else (no reading the log back, no changes). Row-level security is on every table and every grant is listed in `schema.sql`. The browser never talks to Supabase. The loader and report scripts insist on a verified certificate for a remote database.
- **Search (12/17).** Runs in the browser over `recipes/search.json`, served behind the password like everything else. Searches are saved anonymously for a yearly review: the query is kept after `#` in the address (never sent to the server or logged by Cloudflare), the Worker accepts only well-formed searches from this site (30 a minute per visitor), and `tools/search_report.py` reads them on the owner's Mac (read-only unless asked to prune old ones).
- **AI.** Only Claude (transcription) and Jev (tag suggestions) see recipe text. Model output is shown as plain text and tags are checked against the tag list.
- **Accepted risks.**
  - Rejected requests still count toward the free plan's 100k requests a day; WAF rules can fix that once the site is on a custom domain.
  - The sign-in rate limit is best-effort; the long sentence is the real protection.
- **Where things live.**
  - Code: a public repo, with history scrubbed of recipe content and family first names.
  - Recipes, scans and photos: a separate private repo, deployed from the owner's Mac.

**Scaling:** a family site gets little traffic. The Worker and its files run on Cloudflare's network; the database will only serve search and writes.

## Design

I tried three directions on the same recipe data, then chose **B, the recipe card**, and refined it:

| A. Editorial | B. Recipe card (chosen) | C. Kitchen mode |
|---|---|---|
| ![](images/prototype-a-editorial.jpg) | ![](images/prototype-b-card.jpg) | ![](images/prototype-c-kitchen.jpg) |
| Magazine-style, Greek Font Society serif | Mother's page simplified; switch between typed and original | Tick off ingredients, keep the screen awake |

| Detail | Choice |
|---|---|
| Colors | Deep Greek blue #0E2A5E and a gold measured from Mother's printed pages (#B48E67). Every text color pair passes WCAG AA. |
| Logo | A navy diamond seal with a Greek Κ, based on the seal of the first Karatassos ancestor. |
| Ornaments | Gold acanthus corners and a laurel garland, drawn from the stationery her recipes are written on (taller corners on top, shorter ones on the bottom). |
| Sections | Blue binder tabs above the card (Sides … Drinks), like the binder's dividers. They never scroll: two staggered rows on phones. |
| Typed vs. original | One switch flips the card between the typed recipe and her scan; "Print Mother's original" prints only the scan. |
| Her voice | Her asides stay in her words but in the site's font, never a fake handwriting font. Her notes sit under "Mother's Notes". |

## Daily goals

| Date | Goal |
|---|---|
| Fri 11/20 | Create the Supabase project and schema from the ERD, then load tzatziki. |
| Sat 11/21 | Recipe card reads from Supabase. Home page with binder-section tabs and tag filters. |
| Mon 11/23 | R2 bucket + Worker upload gate (type, size, re-encode, strip GPS). |
| Tue 11/24 | Family login; Worker checks the login token. (Replaced 11/28 by the shared family password; no screening or approval.) |
| Wed 11/25 – Sun 11/29 | Scan the binder. Ingest script: clean scans, AI draft transcription, I review each one. Sat 11/28: made the site private (password gate on Cloudflare). |
| Mon 11/30 | Load all recipes; generate embeddings. |
| Tue 12/1 | Hybrid search (full-text + vector) and search page. **Done 12/17** as in-browser search with search terms per recipe (vectors deferred with "Ask the cookbook"). |
| Wed 12/2 – Thu 12/3 | RAG "ask the cookbook" with links to recipes. Jev tag suggestions. |
| Fri 12/4 | Print, mobile and accessibility polish. |
| Mon 12/7 | Security pass: RLS policies, rate limits, OWASP review. |
| Tue 12/8 | Demo video + class channel post. |
| Wed 12/9 – Thu 12/10 | Final report and submit (due Thu 12/10). |
