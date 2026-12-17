// Runs the site's own search (site/prototypes/search-core.js) over a recipes/search.json and the
// content repo's test searches (docs/search-tests.json), so ranking changes can be judged before a deploy.
//
//   python tools/build_site.py && node tools/test_search.mjs            # uses dist/recipes/search.json
//   node tools/test_search.mjs --weights                                 # also compare step weights
//
// Prints the top 3 for each test search to read through (or checks it when the test names an
// expected recipe), then checks rules that need no answers:
// - a misspelling or plural finds the same top recipe as the right spelling ("samePairs");
// - for common words ("noisy"), a recipe that only mentions the word in its method never ranks
//   above one that has it in the title or search terms;
// - nonsense finds nothing;
// - Greece and Greek in Greek (the easter egg) find exactly the recipes tagged Greek.
import { readFileSync } from "node:fs";
import MiniSearch from "../site/vendor/minisearch-7.2.0.js";
import { BOOST, buildIndex, search, suggest } from "../site/prototypes/search-core.js";

const contentDir = process.env.CONTENT_DIR ?? new URL("../../family-recipes-content/", import.meta.url).pathname;
const entries = JSON.parse(readFileSync(new URL("../dist/recipes/search.json", import.meta.url)));
const tests = JSON.parse(readFileSync(`${contentDir}/docs/search-tests.json`));
let failed = 0;
const check = (ok, what) => { if (!ok) failed++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };

const idx = buildIndex(entries, MiniSearch);
const show = (r) => r.slug + (r.reason ? ` (${r.reason})` : "");

console.log(`Test searches over ${entries.length} recipes:\n`);
for (const q of tests.queries) {
  const [query, expected] = Array.isArray(q) ? q : [q, null];
  const results = search(idx, query).slice(0, 3);
  if (expected) check(results.some((r) => r.slug === expected), `${query} → ${expected} in the top 3`);
  console.log(`  ${query.padEnd(26)} ${results.map(show).join(" | ") || "(nothing; did you mean: " + suggest(idx, query) + ")"}`);
}

console.log("\nRules:");
for (const [a, b] of tests.samePairs) {
  const [x] = search(idx, a), [y] = search(idx, b);
  check(x && y && x.slug === y.slug, `"${a}" finds the same first recipe as "${b}" (${x?.slug ?? "nothing"} / ${y?.slug ?? "nothing"})`);
}
for (const q of tests.noisy) {
  const results = search(idx, q);
  const strong = (r) => r.fields.includes("title") || r.fields.includes("searchTerms");
  const stepsOnly = (r) => r.fields.length === 1 && r.fields[0] === "steps";
  const lastStrong = results.findLastIndex(strong), firstWeak = results.findIndex(stepsOnly);
  check(firstWeak === -1 || lastStrong === -1 || firstWeak > lastStrong,
    `"${q}": method-only matches rank below title and search-term matches`);
}
for (const q of tests.nonsense) check(search(idx, q).length === 0, `"${q}" finds nothing`);
const greek = entries.filter((e) => e.tags.includes("Greek")).map((e) => e.slug).sort().join(",");
for (const q of ["ελλάδα", "ελληνικά", "ελλινικα", "greece"]) {
  check(search(idx, q).map((r) => r.slug).sort().join(",") === greek, `"${q}" finds exactly the recipes tagged Greek`);
}

if (process.argv.includes("--weights")) {
  console.log("\nTop result for each test search, by step weight (0 = steps not searched):");
  const weights = [0, 0.3, 0.6];
  const indexes = weights.map((w) => buildIndex(entries, MiniSearch, { ...BOOST, steps: w }));
  let differ = 0;
  for (const q of tests.queries.map((q) => (Array.isArray(q) ? q[0] : q))) {
    const firsts = indexes.map((i) => search(i, q)[0]?.slug ?? "-");
    if (new Set(firsts).size > 1) { differ++; console.log(`  ${q.padEnd(26)} ${weights.map((w, n) => `${w}: ${firsts[n]}`).join("   ")}`); }
  }
  console.log(differ ? "  (searches not listed rank the same at every weight)" : "  every test search has the same top result at every weight");
}

console.log(failed ? `\n${failed} check(s) failed.` : "\nAll rule checks passed.");
process.exit(failed ? 1 : 0);
