// Recipe search: the ranking rules, shared by the search box (search.js), the results page
// (search-page.js) and the test script (tools/test_search.mjs), so all three rank the same way.
// No page code here. It searches recipes/search.json with MiniSearch, in the browser: the
// collection is small, so results come as you type and search works even if the database is paused.
//
// What makes it better than plain keyword matching:
// - each recipe also carries "searchTerms": other names, misspellings, Greek spellings;
// - fields count differently (BOOST): a match in the title beats one buried in the method;
// - prefix matching ("bak" finds baklava) and typo tolerance for longer words;
// - plurals and accents fold together ("cookies" = "cookie", "τζατζίκι" = "τζατζικι");
// - recipes matching every word come first; partial matches fill in only when few match them all;
// - every result says why it matched.

// How much a match in each field counts. Steps and notes are searchable, but low, so they only
// decide things when nothing better matches. A field set to 0 isn't searched at all.
export const BOOST = Object.freeze({ title: 6, searchTerms: 5, subtitle: 3, tags: 3, ingredients: 2, notes: 0.6, steps: 0.3 });
const FIELDS = Object.keys(BOOST);
export const MIN_QUERY = 2; // characters before searching (the Worker's searchEntry() uses the same 2)
const PARTIAL_BELOW = 3; // show partial matches only when fewer recipes match every word
const PARTIAL_SCORE = 0.3; // ...and only those scoring at least this share of the best result
const SUGGEST_MIN = 4; // only words this long get a "did you mean" replacement

// Words in nearly every method; matching them in steps would only add noise.
const STEP_STOP_WORDS = new Set(("a an and the of to in into on for with or until about at by from it then " +
  "add bake mix stir cup cups tsp tbsp minute minutes oven heat cook place pour combine set let well large " +
  "small bowl pan medium").split(" "));

// Extra words that find a tag. A small easter egg: Greece and Greek in Greek find the Greek recipes.
const TAG_ALIASES = { Greek: ["ελλάδα", "ελληνικά", "ελληνική", "ελληνικό", "greece"] };
const tagWords = (doc) => [...doc.tags, doc.category, ...doc.tags.flatMap((t) => TAG_ALIASES[t] ?? [])];

/**
 * Lowercase, without accents, and with English plurals folded together. It runs on both the
 * recipes and the query, so the folded forms only need to agree with each other: "cookies" and
 * "cookie" -> "cookie", "berries" and "berry" -> "berrie", "potatoes" and "potato" -> "potato".
 */
export function normalizeTerm(term) {
  let t = term.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (t.length > 4 && /(ches|shes|sses|xes|zes|oes)$/.test(t)) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) t = t.slice(0, -1);
  if (t.length > 2 && /[^aeiou]y$/.test(t)) t = t.slice(0, -1) + "ie";
  return t;
}

const splitWords = (text) => String(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const normalizeWords = (text) => splitWords(text).map(normalizeTerm);

function fieldText(doc, field) {
  if (field === "tags") return tagWords(doc).join(" ");
  if (Array.isArray(doc[field])) return doc[field].join(" ");
  return doc[field] ?? "";
}

function fuzziness(term) {
  if (term.length >= 5) return 0.2;
  if (term.length === 4) return 0.15;
  return false;
}

const searchOptions = (combineWith, boost) => ({
  boost,
  fields: FIELDS.filter((f) => boost[f] > 0),
  combineWith,
  prefix: (term) => term.length >= 2,
  fuzzy: fuzziness,
});

/**
 * Build the index from the entries of recipes/search.json. MiniSearch is passed in (the browser
 * loads it lazily; the test script imports it from site/vendor). `boost` overrides the field
 * weights, for comparing them in the test script.
 */
export function buildIndex(entries, MiniSearch, boost = BOOST) {
  const index = new MiniSearch({
    idField: "slug",
    fields: FIELDS,
    storeFields: ["slug"],
    extractField: fieldText,
    processTerm: (term, field) => {
      if (field === "steps" && STEP_STOP_WORDS.has(term.toLowerCase())) return null;
      return normalizeTerm(term);
    },
    searchOptions: { processTerm: normalizeTerm },
  });
  index.addAll(entries);
  // How each folded word is really spelled, from titles, search terms and ingredients, so a
  // "did you mean" shows "raspberry" rather than the folded "raspberrie".
  const display = new Map();
  for (const e of entries) {
    for (const word of [e.title, ...e.searchTerms, ...e.ingredients].flatMap(splitWords)) {
      const folded = normalizeTerm(word);
      if (!display.has(folded)) display.set(folded, word.toLowerCase());
    }
  }
  return { index, docs: new Map(entries.map((e) => [e.slug, e])), display, boost };
}

// The most telling field a result matched in, as a short line for the result list.
const REASON_ORDER = ["title", "searchTerms", "subtitle", "tags", "ingredients", "notes", "steps"];
function reason(doc, match) {
  const fields = new Set(Object.values(match).flat());
  const terms = Object.keys(match);
  const hit = (text) => terms.some((t) => normalizeWords(text).some((w) => w.startsWith(t)));
  for (const field of REASON_ORDER) {
    if (!fields.has(field)) continue;
    if (field === "title") return null; // the title shows it
    if (field === "searchTerms") { const t = doc.searchTerms.find(hit); if (t) return `Also called: ${t}`; }
    if (field === "subtitle") return doc.subtitle;
    if (field === "tags") {
      const t = [...doc.tags, doc.category].find(hit) ?? doc.tags.find((tag) => (TAG_ALIASES[tag] ?? []).some(hit));
      return t ? `Tagged: ${t}` : null;
    }
    if (field === "ingredients") { const i = doc.ingredients.find(hit); if (i) return `Ingredient: ${i}`; }
    if (field === "notes") return "In Mother's notes";
    if (field === "steps") return "In the method";
  }
  return null;
}

/**
 * Search: recipes matching every word, by score; when fewer than PARTIAL_BELOW do, then those
 * matching some of the words.
 * Returns [{ slug, doc, reason, fields }] (fields: where it matched), or [] under MIN_QUERY characters.
 */
export function search({ index, docs, boost }, query) {
  const q = String(query ?? "").trim().slice(0, 100);
  if (q.length < MIN_QUERY) return [];
  const all = index.search(q, searchOptions("AND", boost));
  // Recipes matching only some of the words fill in when few match them all; otherwise they'd bury
  // the real answers (a half-typed "sau" alone matches "sauce" in a dozen notes).
  // Even then, only partial matches that score near the best: a stray "sauce" in a note doesn't count.
  const some = all.length < PARTIAL_BELOW ? index.search(q, searchOptions("OR", boost)) : [];
  const best = all[0]?.score ?? some[0]?.score ?? 0;
  const seen = new Set(all.map((r) => r.id));
  return [...all, ...some.filter((r) => !seen.has(r.id) && r.score >= PARTIAL_SCORE * best)].map((r) => {
    const doc = docs.get(r.id);
    return { slug: r.id, doc, reason: reason(doc, r.match), fields: [...new Set(Object.values(r.match).flat())] };
  });
}

/**
 * "Did you mean": the query with each unknown word of SUGGEST_MIN+ letters replaced by the closest
 * real word in the binder, or null when there's nothing better to offer.
 */
export function suggest({ index, display }, query) {
  const words = splitWords(String(query ?? "").trim().toLowerCase());
  let changed = false;
  const out = words.map((word) => {
    const folded = normalizeTerm(word);
    if (word.length < SUGGEST_MIN || display.has(folded)) return word;
    const [best] = index.autoSuggest(word, { fuzzy: 0.34, prefix: false });
    const real = best && display.get(best.terms[0]);
    if (!real) return word;
    changed = true;
    return real;
  });
  return changed ? out.join(" ") : null;
}
