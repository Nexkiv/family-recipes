// search.html: every result for a search, with a box to change it. The query lives after # in the
// address (search.html#q=yogurt), so the back button brings the same results back and the words
// are never sent to the server. Text from the address is only ever shown with textContent.
import { search, MIN_QUERY } from "./search-core.js?v=dev";
import { el, loaded } from "./shared.js?v=dev";
import { emptyState, errorState, hitElement, loadSearch, logSearch, PAUSE_MS } from "./search.js?v=dev";

const SITE = "Karatassos Family Recipes";
const box = document.getElementById("search-page-box");
const status = document.getElementById("search-status");
const list = document.getElementById("search-results");
let idx = null, pauseTimer = 0;

const fromAddress = () => new URLSearchParams(location.hash.slice(1)).get("q") ?? "";
const toAddress = (q) => {
  const t = q.trim();
  history.replaceState(null, "", t ? `#q=${encodeURIComponent(t)}` : location.pathname);
};

/** Show the results for query, and return them (null before the index has loaded). */
function show(query) {
  if (!idx) return null;
  const q = query.trim();
  document.title = q ? `${q} | Search | ${SITE}` : `Search | ${SITE}`;
  let results = [];
  if (q.length < MIN_QUERY) {
    list.replaceChildren();
    status.textContent = q ? "Keep typing…" : "Search the whole binder: a dish, an ingredient, an occasion.";
  } else {
    results = search(idx, q);
    if (results.length) {
      status.textContent = `${results.length} ${results.length === 1 ? "recipe matches" : "recipes match"} “${q}”`;
      list.replaceChildren(el("ol", { class: "search-page-list" }, ...results.map((r) => el("li", {}, hitElement(r)))));
    } else {
      status.textContent = "";
      list.replaceChildren(emptyState(idx, q, run));
    }
  }
  loaded();
  return results;
}

/** Search for q as if typed and submitted (Enter, or a "Try …?" suggestion). */
function run(q) {
  box.value = q;
  toAddress(q);
  logSearch(q, show(q), "enter");
}

// Load the index (again after a failure, the next time the box is used).
function start() {
  return loadSearch().then((i) => {
    idx = i;
    box.value ||= fromAddress();
    show(box.value);
  }, (err) => {
    list.replaceChildren(errorState(err));
    loaded();
  });
}
start();

box.addEventListener("input", () => {
  if (!idx) { start(); return; }
  toAddress(box.value);
  show(box.value);
  clearTimeout(pauseTimer);
  pauseTimer = setTimeout(() => logSearch(box.value, idx && search(idx, box.value), "pause"), PAUSE_MS);
});
document.getElementById("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!idx) return;
  clearTimeout(pauseTimer);
  run(box.value);
});
const chose = (e) => {
  const hit = e.target.closest(".search-hit");
  if (hit && idx) { clearTimeout(pauseTimer); logSearch(box.value, search(idx, box.value), "click", hit.dataset.slug); }
};
for (const type of ["click", "auxclick", "contextmenu"]) list.addEventListener(type, chose);
// Back and forward (including from the browser's page cache) show the address's search again.
const fromHistory = () => { if (idx) { box.value = fromAddress(); show(box.value); } };
addEventListener("hashchange", fromHistory);
addEventListener("pageshow", (e) => { if (e.persisted) fromHistory(); });
