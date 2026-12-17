# Project log

| Date | What | Hours |
|---|---|---|
| 11/13/2026 | Data modeling + system design interview with Prof. Reynolds (both parts in one session) | 0.25 |
| 11/17/2026 | Collected design ideas: recipe-binder covers, photos of Mother's recipe pages | 0.5 |
| 11/18/2026 | Pitched the project in class (2 min + 1 min of questions) | 0.05 |
| 11/19/2026 | Researched Jev (TypeSafe AI) for upload screening; picked the palette (Greek blue + gold measured from Mother's pages) | 0.5 |
| 11/19/2026 | Proof-of-concept tzatziki page, 3 design prototypes, ERD + system diagram, initial design doc | 1.0 |
| 11/19/2026 | Refined the recipe card: diamond seal logo from the ancestor's seal, blue binder tabs, acanthus corners and laurel garland redrawn from Mother's stationery, phone layout | 2.0 |
| 11/27/2026 | Calibrated the scanner and printer for the binder scans (1–3 PM) | 2.0 |
| 11/27/2026 | Refined the recipe card (1:20–2:45 PM): matching corners, gold deco view switch, diamond bullets, lozenge tags, universal time slots (Prep / Cook / Wait / Total) and "Makes", cache-busting deploys | 1.4 |
| 11/27/2026 | Scanned the first batch: 32 recipes, 49 pages (5–6:30 PM) | 1.5 |
| 11/27/2026 | Scan ingest script, AI draft transcriptions of all 32 recipes, review checklist (6:35–6:50 PM) | 0.25 |
| 11/28/2026 | Reprocessed the scans after the color-profile change; researched Jev tag suggestions and Cloudflare image hosting (8:30–8:45 AM) | 0.25 |
| 11/28/2026 | Card fixes: part headings smaller than Ingredients, hide empty notes, deco print button above the scans (8:50–9:10 AM) | 0.3 |
| 11/28/2026 | Reviewed all 32 transcriptions against the scans; annotated 10 pages (missing sugar, units, temperatures, optional extras) and rescanned them (9:10 AM–12:15 PM) | 3.0 |
| 11/28/2026 | Applied the review: updated 14 recipes from the rescans and review notes, recorded the transcription rules, published the reviewed recipes (12:20–1:05 PM) | 0.75 |
| 11/28/2026 | Scanned batch 2: 13 recipes, 28 pages; tag vocabulary drafted in parallel (1:10–1:55 PM) | 0.75 |
| 11/28/2026 | Binder sections and tabs (9 sections, no scrolling, two staggered rows on phones, lift-on-hover), recategorized the recipes, drafted batch 2; reviewed batch 2 and rescanned 9 pages (1:55–3:30 PM) | 1.6 |
| 11/28/2026 | Applied the batch 2 review: 8 recipes updated, photo-caption rule set (3:35–3:50 PM) | 0.25 |
| 11/28/2026 | Revised the tag list for the tabs (pie types, Italian, 4th of July, Halloween, Poultry, Pork), Mother's note cleanup rules (3:55–4:42 PM) | 0.8 |
| 11/28/2026 | Section pages, welcome page with the tag list, tag pages, draft tags on all recipes, fixed dropped thumbnails in the preview server, from family feedback (4:42–5:35 PM) | 0.9 |
| 11/28/2026 | Planned making the site private: researched Cloudflare hosting, security review (OWASP), worked through 19 design decisions (5:35–7:09 PM) | 1.55 |
| 11/28/2026 | Batch 3: scanned 12 recipes (soups, drinks, meatloaf), drafts reviewed against the scans, 8 pages corrected and rescanned (7:09–8:30 PM) | 1.35 |
| 11/28/2026 | Made the site private: took GitHub Pages down, moved recipes to a private repo, built and deployed the password-gated Cloudflare Worker, rewrote the public repo history without family content, updated the design doc and diagrams (8:31–9:00 PM) | 0.5 |
| 11/30/2026 | Layout: gold Home tab, page one tab wider, larger key photo, hide empty subtitles (3:53–4:07 PM) | 0.25 |
| 11/30/2026 | Key photos: matched each recipe's page-1 photo to the family's shared photo album with image matching, checked every match, exported 50 photos without location data (4:07–4:15 and 4:30–5:01 PM) | 0.65 |
| 11/30/2026 | In-class presentation of the site's UI (4:15–4:30 PM) | 0.25 |
| 11/30/2026 | Titles kept clear of the corner vines, smaller garland on phones, 5 more key photos after the album finished downloading, deployed (5:01–5:23 PM) | 0.35 |
| 12/7/2026 | Database: schema built from the ERD (own schema, read-only Worker role, row-level security), loader for all recipes, design review of it with fixes (facet table, time slots, upload protection, certificate checks, tests), ERD v3; started the Supabase setup (10:20–11:05 PM) | 0.75 |
| 12/8/2026 | Database live: Supabase set up and loaded (57 recipes); Worker reads recipes from the database through Hyperdrive with verified TLS, a read-only role and fallback to the bundled files; deployed and checked on the live site (1:45–2:36 PM) | 0.85 |
| 12/8/2026 | Page polish: no blink between pages (header and tabs drawn before first paint, cached assets, crossfade), tab marked on recipe pages, blank card while loading, fonts served from the site, tabs keep one height; deployed (2:36–3:01 PM) | 0.4 |
| 12/11/2026 | Final report: drafted every section, demo GIF from my screen recording (checked frame by frame for private content), class post link, my reasons and lessons learned; grader password set and shared in Canvas (7:38–8:20 AM) | 0.7 |
| 12/17/2026 | Supabase warned it would pause the idle database: added a daily keep-alive query to the Worker, deployed (10:41–10:49 AM) | 0.15 |
| 12/17/2026 | Search: researched what makes site search work (hybrid search, document expansion, in-browser search), added a search log for a yearly review, wrote the plan and grilled it (19 decisions, OWASP review) (10:49–11:54 AM) | 1.1 |
| 12/17/2026 | Built search: two-part schema (family data never dropped), version stamp so the site never mixes versions, search terms for every recipe (other names, misspellings, Greek), MiniSearch dropdown, phone sheet and results page, anonymous search log and report, tests; overlay and Greek easter-egg fixes (11:54 AM–12:36 PM) | 0.7 |
| 12/17/2026 | Implementation review of search (31 findings): fixed stale-version checks, retries, real-word suggestions, sign-in link privacy, build errors in the preview; added tests for the save route, keep-alive and loader rules (12:36–1:00 PM) | 0.4 |
| 12/17/2026 | Rolled search out to Supabase and the live site; compared four Art Deco search designs and built the chosen one (chamfered gold frames, parchment highlight); deployed (1:00–1:27 PM) | 0.45 |
| | **Total** | **28.45** |
