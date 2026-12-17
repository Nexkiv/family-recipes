// search.html: every result for a search, with a box to change it. The query lives after # in the
// address (search.html#q=yogurt), so the back button brings the same results back and the words
// are never sent to the server. Text from the address is only ever shown with textContent.
import { search, MIN_QUERY } from "./search-core.js?v=dev";
import { el, loaded } from "./shared.js?v=dev";
import { emptyState, errorState, hitElement, loadSearch, logSearch } from "./search.js?v=dev";

const SITE = "Karatassos Family Recipes";
const PAUSE_MS = 1500;
const box = document.getElementById("search-page-box");
const status = document.getElementById("search-status");
const list = document.getElementById("search-results");
let idx = null, results = [], pauseTimer = 0;

const fromAddress = () => new URLSearchParams(location.hash.slice(1)).get("q") ?? "";
const toAddress = (q) => history.replaceState(null, "", q.trim() ? `#q=${encodeURIComponent(q.trim())}` : location.pathname);

function show(query) {
  const q = query.trim();
  document.title = q ? `${q} | Search | ${SITE}` : `Search | ${SITE}`;
  if (q.length < MIN_QUERY) {
    results = [];
    list.replaceChildren();
    status.textContent = q ? "Keep typing…" : "Search the whole binder: a dish, an ingredient, an occasion.";
  } else {
    results = search(idx, q);
    status.textContent = results.length ? `${results.length} ${results.length === 1 ? "recipe matches" : "recipes match"} “${q}”` : "";
    if (results.length) {
      list.replaceChildren(el("ol", { class: "search-page-list" }, ...results.map((r) => el("li", {}, hitElement(r)))));
    } else {
      const empty = emptyState(idx, q);
      empty.querySelector(".search-try")?.addEventListener("click", (e) => run(e.target.textContent, "enter"));
      list.replaceChildren(empty);
    }
  }
  loaded();
}

/** Search for q as if typed and submitted (from a "Try …?" suggestion). */
function run(q, event) {
  box.value = q;
  toAddress(q);
  show(q);
  logSearch(q, results, event);
}

loadSearch().then((i) => {
  idx = i;
  box.value = fromAddress();
  show(box.value);
}, (err) => {
  list.replaceChildren(errorState(err));
  loaded();
});

box.addEventListener("input", () => {
  if (!idx) return;
  toAddress(box.value);
  show(box.value);
  clearTimeout(pauseTimer);
  pauseTimer = setTimeout(() => logSearch(box.value, results, "pause"), PAUSE_MS);
});
document.getElementById("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!idx) return;
  clearTimeout(pauseTimer);
  run(box.value, "enter");
});
const chose = (e) => {
  const hit = e.target.closest(".search-hit");
  if (hit) { clearTimeout(pauseTimer); logSearch(box.value, results, "click", hit.dataset.slug); }
};
list.addEventListener("click", chose);
list.addEventListener("auxclick", chose);
list.addEventListener("contextmenu", chose);
// Back and forward (including from the browser's page cache) show the address's search again.
const fromHistory = () => { if (idx) { box.value = fromAddress(); show(box.value); } };
addEventListener("hashchange", fromHistory);
addEventListener("pageshow", (e) => { if (e.persisted) fromHistory(); });
