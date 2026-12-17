// Checks the Worker's database code (worker/src/recipes.js) and its /search-log route against a
// local test database, run with Node so it uses the real code. Never point it at Supabase.
//
//   python tools/build_site.py && DATABASE_URL=<local owner> python tools/load_db.py
//   TEST_DATABASE_URL=postgresql://cookbook_worker:<password>@127.0.0.1:54329/postgres \
//   TEST_OWNER_DATABASE_URL=postgresql://postgres:<password>@127.0.0.1:54329/postgres node tools/test_worker_data.mjs
//
// It connects as cookbook_worker, like the Worker (and as the owner only to read back what was
// saved). It checks that every database answer equals the bundled file in dist/recipes (tag order
// aside), that a version mismatch, a missing recipe or an unreachable database falls back to the
// bundle, that searchEntry() accepts only well-formed searches, that saveSearch() and keepAlive()
// work against the real schema, and that POST /search-log answers and saves as it should.
import { readFileSync, readdirSync } from "node:fs";
import postgres from "../worker/node_modules/postgres/src/index.js";
import worker from "../worker/src/index.js";
import { keepAlive, recipeData, saveSearch, searchEntry } from "../worker/src/recipes.js";

const url = process.env.TEST_DATABASE_URL, ownerUrl = process.env.TEST_OWNER_DATABASE_URL;
const local = (u) => u && /@(127\.0\.0\.1|localhost)[:/]/.test(u);
if (!local(url) || !local(ownerUrl)) {
  console.error("Set TEST_DATABASE_URL (cookbook_worker) and TEST_OWNER_DATABASE_URL (postgres) to a local database.");
  process.exit(1);
}
// Cloudflare's crypto.subtle has timingSafeEqual; Node's doesn't.
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);

const dist = new URL("../dist/recipes/", import.meta.url);
const version = JSON.parse(readFileSync(new URL("build.json", dist))).version;
const waits = [];
const ctx = { waitUntil: (p) => waits.push(p) };
const env = (v = version) => ({ HYPERDRIVE: { connectionString: url }, BUILD_VERSION: v });
const owner = postgres(ownerUrl, { max: 1, onnotice: () => {} });
let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };

// Compared as the pages read them: tags as a set (the bundle keeps each recipe file's order, the
// database vocabulary order), and a null field the same as a missing one (files write "name": null,
// the database leaves the field out).
function normalize(x) {
  if (Array.isArray(x)) return x.map(normalize);
  if (!x || typeof x !== "object") return x;
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null)
    .map(([k, v]) => [k, k === "tags" ? [...v].sort() : normalize(v)]));
}
const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

// ---------- recipe data ----------

const files = readdirSync(dist).filter((f) => f.endsWith(".json") && f !== "build.json");
const mismatched = [];
for (const f of files) {
  const res = await recipeData(`/recipes/${f}`, env(), ctx);
  const body = res && await res.json();
  if (!res || res.headers.get("X-Recipe-Source") !== "database" || !same(body, JSON.parse(readFileSync(new URL(f, dist))))) mismatched.push(f);
}
check(mismatched.length === 0, `database answers equal the bundle for all ${files.length} files${mismatched.length ? ": " + mismatched.join(", ") : ""}`);
const unreachable = { ...env(), HYPERDRIVE: { connectionString: url.replace(/:\d+\//, ":1/") } };
check(await recipeData("/recipes/tzatziki.json", env("someotherbuild"), ctx) === null, "a different build version falls back to the bundle");
check(await recipeData("/recipes/tzatziki.json", env(null), ctx) === null, "a Worker without BUILD_VERSION falls back to the bundle");
check(await recipeData("/recipes/no-such-recipe.json", env(), ctx) === null, "a recipe the database lacks falls back to the bundle");
check(await recipeData("/prototypes/home.html", env(), ctx) === null, "other paths are left to the bundle");
check(await recipeData("/recipes/tzatziki.json", unreachable, ctx) === null, "an unreachable database falls back to the bundle");

// ---------- what a search must look like ----------

const good = { query: "yogurt sauce", resultCount: 3, topResults: ["tzatziki"], event: "pause" };
check(searchEntry(good)?.query === "yogurt sauce", "a valid search is accepted");
check(searchEntry({ ...good, event: "click", clickedSlug: "tzatziki" })?.clickedSlug === "tzatziki", "a click with its recipe is accepted");
const bad = {
  "an unknown field": { ...good, role: "family" },
  "a control character": { ...good, query: "yo\u0007gurt" },
  "a one-letter query": { ...good, query: "y" },
  "an unknown event": { ...good, event: "hover" },
  "more than 5 results": { ...good, topResults: ["a", "b", "c", "d", "e", "f"] },
  "a result that isn't a slug": { ...good, topResults: ["<b>x</b>"] },
  "a click without its recipe": { ...good, event: "click" },
  "a recipe without a click": { ...good, clickedSlug: "tzatziki" },
  "a negative count": { ...good, resultCount: -1 },
  "an array body": [good],
};
for (const [what, body] of Object.entries(bad)) check(searchEntry(body) === null, `rejects ${what}`);
check(searchEntry({ ...good, query: "x".repeat(150) })?.query.length === 100, "long queries are cut to 100 characters");

// ---------- saving searches, and the keep-alive ----------

await owner`delete from family_data.search_log`;
await saveSearch(searchEntry({ query: "nothing here", resultCount: 0, topResults: [], event: "enter" }), env());
await saveSearch(searchEntry({ query: "cookies", resultCount: 9, topResults: ["andes-mint-cookies", "kourabiedes", "sugar-cookies", "pancakes", "pita"], event: "pause" }), env());
const saved = await owner`select query, top_results from family_data.search_log order by query`;
check(saved.length === 2 && saved[0].top_results.length === 5 && saved[1].top_results.length === 0,
  "saveSearch stores searches with five results and with none");
let threw = false;
try { await saveSearch(searchEntry(good), unreachable); } catch { threw = true; }
check(!threw, "saveSearch doesn't throw when the database is down");

const logs = [];
const realLog = console.log;
console.log = (line) => logs.push(line);
await keepAlive(env());
await keepAlive(unreachable);
console.log = realLog;
const [up, down] = logs.map((l) => JSON.parse(l));
check(up?.ok === true && up.recipes > 0 && up.searches_7_days === 2, `the keep-alive reports recipes and searches (${up?.recipes}, ${up?.searches_7_days})`);
check(down?.ok === false, "the keep-alive reports a database it can't reach");

// ---------- POST /search-log, through the Worker's front door ----------

await owner`delete from family_data.search_log`;
let allowed = 3; // the rate limit lets three through, then refuses
const secrets = {
  SITE_PASSWORD: "family test sentence one", SESSION_KEY: "k".repeat(40),
  GRADER_PASSWORD: "grader test sentence two", GRADER_UNTIL: new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10),
};
const site = { ...env(), ...secrets, SEARCH_LIMIT: { limit: async () => ({ success: allowed-- > 0 }) } };
const origin = "https://recipes.test";
async function cookieFor(password) {
  const res = await worker.fetch(new Request(`${origin}/login`, { method: "POST", headers: { Origin: origin },
    body: new URLSearchParams({ password, next: "/" }) }), site, ctx);
  return res.headers.get("Set-Cookie").split(";")[0];
}
const family = await cookieFor(secrets.SITE_PASSWORD), grader = await cookieFor(secrets.GRADER_PASSWORD);
const post = (cookie, body, headers = {}) => worker.fetch(new Request(`${origin}/search-log`, { method: "POST",
  headers: { "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body) }), site, ctx);
const valid = { query: "route test", resultCount: 1, topResults: ["tzatziki"], clickedSlug: null, event: "enter" };

check((await post(null, valid)).status === 401, "signed out → 401");
check((await post(family, valid, { "Sec-Fetch-Site": "cross-site" })).status === 403, "cross-site → 403");
check((await post(family, "x".repeat(3000), { "Content-Length": "3000" })).status === 413, "too large → 413");
check((await post(family, "not json")).status === 400, "not JSON → 400");
check((await post(family, { ...valid, role: "family" })).status === 400, "an unknown field → 400");
check((await worker.fetch(new Request(`${origin}/search-log`, { headers: { Cookie: family } }), site, ctx)).status === 405, "GET → 405");
check((await post(grader, { ...valid, query: "grader route test" })).status === 204, "a grader's search → 204");
for (let i = 0; i < 5; i++) check((await post(family, { ...valid, query: `route test ${i}` })).status === 204, `a family search → 204 (${i + 1})`);
await Promise.all(waits);
const rows = (await owner`select query from family_data.search_log order by query`).map((r) => r.query);
check(!rows.includes("grader route test"), "the grader's search isn't saved");
check(rows.length === 3, `only the searches the rate limit allowed are saved (${rows.length} of 5)`);
await owner`delete from family_data.search_log`;
await owner.end();

console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
process.exit(failed ? 1 : 0);
