# Final report: Karatassos Family Recipes

## Summary

My mother's handwritten recipe binder as a private website: each recipe is typed into a searchable card that follows the layout of her page, next to the original handwritten scan you can view or print. 57 recipes (96 scanned pages) are live behind a family password, served from a Postgres database.

**Live:** https://family-recipes.family-recipes-worker.workers.dev (graders: password in the Canvas submission comment)

| Mother's page | Typed recipe card | On a phone |
|---|---|---|
| ![Mother's handwritten tzatziki page](images/original-page.jpg) | ![Typed tzatziki recipe card](images/recipe-card.jpg) | ![Recipe card on a phone](images/recipe-card-phone.jpg) |

## Diagrams

**System design.** Built: the Worker gate, Supabase, the content repo and the ingest pipeline. Planned: photo uploads to R2 and Jev tag suggestions.

![System design](images/system-design-v2.png)

**ERD** (`db/schema.sql`). Built, except `recipe_embedding` (planned).

![ERD](images/erd-v4.png)

## Demo

Signing in, moving between the binder's pages, the typed recipe and Mother's original page, and printing the original (28 s, no sound).

![Demo: sign in, browse, open a recipe, switch to the original page and print it](images/demo.gif)

## What's built

| Area | What |
|---|---|
| Content | 57 recipes from 96 scanned pages; 51 key photos matched from the family's shared photo album by image matching |
| Pages | Welcome page with the tag list, 9 binder-section tabs, tag pages, recipe card with a typed/original switch and a print button |
| Privacy | Everything behind one family password; the recipes live in a private repo, and the public repo's history was rewritten to remove them |
| Database | Supabase Postgres: recipes in a `cookbook` schema rebuilt from the content repo, search logs in a `family_data` schema that's never dropped; the Worker reads recipes and adds searches through Cloudflare Hyperdrive, nothing else |
| Search | Instant, typo-tolerant search in the browser over every recipe, with other names and Greek spellings, a reason for each result, and an anonymous search log for the yearly review |
| Tooling | Scan ingest, recipe loader, deploy guard, a check that keeps private words out of the public repo, loader tests |

## What I learned

1. **Agentic coding is surprisingly poor at designing UI.** While Claude or other agentic tools can make a working UI that looks professional, it also very clearly looks like an AI-generated page. This was a problem because I wanted my page to look unique, like a family recipe book instead of an AI-generated business page. The hardest part was the SVG embellishments: even though I had physical scans of the leaves I wanted to use, it took me 20 passes with different AI models to generate and adjust the shapes so they would look good on the digital page in every viewing format.
2. **Involving customers in the loop helps you find missing functionality.** When I built the first draft of the page, I expected its functionality to be intuitive and the feedback to be mostly aesthetic. I was wrong. When people use a web page or web app, they bring their own preconceptions of how it should work. My brother's and father's feedback led to a Home tab being added, and my mother's feedback led to a shift in the site's security and accessibility. There were also cosmetic changes, such as shorter tabs and removing the counts next to the tags, but the customers, at least the ones I worked with, mostly gave UX feedback.
3. **When working with AI, it is important to double-check everything.** (This goes for classic programming and development too.) On this project there was always a set of goals I wanted to accomplish: scan and transcribe the recipes, fix a UI bug, implement security, and so on. An agent could do a decent first implementation or boilerplate fix, but it took repetition to get it right. When transcribing the recipes, a second pass on the typed version against the original page caught both transcription errors and typos in the originals. When fixing a UI bug like the "blinking" pages on reload, I needed to not stop at the first fix: the agent couldn't see or feel every hiccup in the page load, because it was limited by its view and its grasp of the whole intent. So I had the agent build me different versions to feel the difference before I made the final call. When implementing security, I ran `/grill-me` sessions on the implementation plan so I could be confident there weren't any bugs from the OWASP lists; that led to a dialogue about what to patch and how. Overall, I learned that development is an iterative process.

## AI in the project

| Where | How |
|---|---|
| Transcription | Claude drafts each recipe from the scan. I check every one against the page, annotate the paper and rescan it, and the draft is corrected. Rules for what not to type (glued-on older cards, clippings, family notes) came out of that review |
| Tags | Claude drafted tags from a fixed vocabulary that I reviewed. Planned: Jev (TypeSafe AI) suggests tags, with ≥ 0.9 applied automatically, except diet and allergy tags, which a person always confirms |
| Search | "Ask the cookbook" (RAG over the recipes) is planned. Recipe text only goes to Claude and Jev, so the embedding service is still undecided |
| Safety | AI output is shown only as text, and tags must come from the vocabulary |

## How I used AI to build it

Claude Code (Opus) was my pair programmer for the whole project:
- planning, with every decision written down before building;
- writing the Worker, the tools and the schema;
- design reviews and an OWASP pass, where reviewer agents read the code cold;
- drawing and updating the Lucid diagrams;
- matching the album photos.

I set the direction and reviewed every transcription. Secrets stayed with me: passwords and keys were set in my own terminal and never passed through the AI.

## Why this project

I chose this project because I wanted to use my understanding of databases, web design and agentic, AI-augmented development to make my mother's recipes easy for my family to reach. My mother has done an amazing job of writing out all the family recipes by hand, so she could give a copy to each member of the family. I wanted to extend that further, so that even when one of us is somewhere without our copy of the cookbook, we can still get to the recipes. I'm excited to present this site to my siblings as my Christmas present to them this year.

## Architecture notes

| Topic | How it's handled |
|---|---|
| **Authentication** | One family sentence (capitals and spacing ignored) and a separate grader sentence with an end date at most 60 days out, both Worker secrets. The sign-in cookie is signed with HMAC and lasts 90 days; changing a password signs that group out. Form posts must come from the site itself, and the site refuses to run without its secrets |
| **Authorization (data)** | The Supabase Data API is off. The Worker connects as `cookbook_worker`, which can only read and has row-level security on every table, a 5-second query limit and 20 connections at most. Hyperdrive checks Supabase's certificate |
| **Failover** | If the database can't be reached, the Worker serves the copies of the recipe data bundled at the last deploy, so the site keeps working without the latest changes. Every fallback is logged. Tested by stopping the database |
| **Scaling** | Cloudflare's edge serves the pages, and Hyperdrive pools the database connections. Free tiers: 100k requests a day on Workers, 500 MB on Supabase. The family is a few dozen people, so the limits are far away; images would move to R2 if the bundle outgrows static assets |
| **Performance** | Postgres builds each page's JSON in one query. Versioned CSS, JS and fonts are cached permanently. The header is drawn before the first paint, and the fonts are self-hosted and preloaded |
| **Concurrency** | Readers never block. The loader rewrites all recipes in one transaction, so readers see the old data or the new, never a mix (MVCC). For uploads, unique constraints stop the same photo being stored twice and allow one key photo per recipe |

## Links

- [Class channel post](https://teams.microsoft.com/l/message/19:300a7be927c641e594f055f5a835fbe8@thread.tacv2/1796950372562?tenantId=c6fc6e9b-51fb-48a8-b779-9ee564b40413&groupId=b86c5bcb-e75f-451a-ae35-ed8e1c660524&parentMessageId=1796950372562&teamName=CS%20452%20(Fall%202026)%20002&channelName=Report%20-%20Final%20Project&createdTime=1796950372562) (CS 452 Teams, Report - Final Project)
- Sharing as an example for future students: **yes, share.** The recipes are private and kept out of this repo, so there's little to see here beyond the code, the docs and the one recipe shown above.
- [Initial design](initial-design.md) · [Project log](project-log.md) (≈ 28.5 hours so far)
