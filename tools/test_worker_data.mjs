// Checks the Worker's database module (worker/src/recipes.js) against a local test database, run
// with Node so it uses the real queries. Never point it at Supabase.
//
//   python tools/build_site.py && DATABASE_URL=<local> python tools/load_db.py
//   TEST_DATABASE_URL=postgresql://cookbook_worker:<password>@127.0.0.1:54329/postgres node tools/test_worker_data.mjs
//
// It connects as cookbook_worker, like the Worker. It checks that every database answer equals the
// bundled file in dist/recipes (tag order aside: the database lists tags in vocabulary order), that
// a version mismatch or a missing recipe falls back to the bundle, and that searchEntry() accepts
// only well-formed searches.
import { readFileSync, readdirSync } from "node:fs";
import { recipeData, searchEntry } from "../worker/src/recipes.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.error("Set TEST_DATABASE_URL to a local database (cookbook_worker's login).");
  process.exit(1);
}
const dist = new URL("../dist/recipes/", import.meta.url);
const version = JSON.parse(readFileSync(new URL("build.json", dist))).version;
const ctx = { waitUntil: () => {} };
const env = (v = version) => ({ HYPERDRIVE: { connectionString: url }, BUILD_VERSION: v });
let failed = 0;
const check = (ok, what) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };

// Compared as the pages read them: tags as a set (the bundle keeps each recipe file's order, the
// database vocabulary order), and a null field the same as a missing one (files write "name": null,
// the database leaves the field out).
const normalize = (x) => Array.isArray(x) ? x.map(normalize)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null)
      .map(([k, v]) => [k, k === "tags" ? [...v].sort() : normalize(v)]))
  : x;
const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

const files = readdirSync(dist).filter((f) => f.endsWith(".json") && f !== "build.json");
let mismatched = [];
for (const f of files) {
  const res = await recipeData(`/recipes/${f}`, env(), ctx);
  const body = res && await res.json();
  if (!res || res.headers.get("X-Recipe-Source") !== "database" || !same(body, JSON.parse(readFileSync(new URL(f, dist))))) mismatched.push(f);
}
check(mismatched.length === 0, `database answers equal the bundle for all ${files.length} files${mismatched.length ? ": " + mismatched.join(", ") : ""}`);

check(await recipeData("/recipes/tzatziki.json", env("someotherbuild"), ctx) === null, "a different build version falls back to the bundle");
check(await recipeData("/recipes/tzatziki.json", env(null), ctx) === null, "a Worker without BUILD_VERSION falls back to the bundle");
check(await recipeData("/recipes/no-such-recipe.json", env(), ctx) === null, "a recipe the database lacks falls back to the bundle");
check(await recipeData("/prototypes/home.html", env(), ctx) === null, "other paths are left to the bundle");
check(await recipeData("/recipes/tzatziki.json", { HYPERDRIVE: { connectionString: url.replace(/:\d+\//, ":1/") }, BUILD_VERSION: version }, ctx) === null,
  "an unreachable database falls back to the bundle");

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

console.log(failed ? `${failed} check(s) failed.` : "All checks passed.");
process.exit(failed ? 1 : 0);
