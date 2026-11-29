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
- Semantic search across all recipes ("something with yogurt for a party"), with RAG answers that link to the recipes.

## ERD

![ERD](images/erd-v2.png)

| Decision | Why |
|---|---|
| Ingredients and steps are rows, not one text blob | Lets search match ingredients, keeps order, and fits mixed sections like "Cinnamon Coating". |
| `scan_page` is its own table | Some pages say "continue on back", so one recipe can have several original pages. |
| `recipe_tag` many-to-many, with `suggested_by` | Jev can suggest tags; a person confirms them. |
| `photo.uploaded_by_role`, `photo.deleted_at` | Uploads show right away. Deleting hides a photo and keeps it 30 days to restore. Grader uploads disappear when grader access ends. |
| `photo.is_key` instead of `recipe.key_photo_id` | Avoids a recipe↔photo foreign-key cycle (partial unique index: one key photo per recipe). |
| `recipe_embedding` one row per recipe | Recipes are short, so one vector each is enough; `model` makes re-embedding safe. |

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
- **Database (to build).** Supabase's public API is off for the recipe tables; only the Worker connects, with a limited database role. The browser never talks to Supabase.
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
| Tue 12/1 | Hybrid search (full-text + vector) and search page. |
| Wed 12/2 – Thu 12/3 | RAG "ask the cookbook" with links to recipes. Jev tag suggestions. |
| Fri 12/4 | Print, mobile and accessibility polish. |
| Mon 12/7 | Security pass: RLS policies, rate limits, OWASP review. |
| Tue 12/8 | Demo video + class channel post. |
| Wed 12/9 – Thu 12/10 | Final report and submit (due Thu 12/10). |
