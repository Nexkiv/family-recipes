// Search on the page: loading the index, saving searches, drawing results, and a live search
// attached to a box (the header dropdown and the phone sheet; search-header.js wires them on every
// page, search-page.js uses the pieces for search.html). Importing this module changes nothing on
// the page by itself.
//
// The search itself is search-core.js over recipes/search.json; MiniSearch and the index load the
// first time someone opens search, not with every page. Searches are saved for the owner's yearly
// review (POST /search-log): when typing pauses, on Enter and on opening a result, never per
// keystroke; the Worker keeps the family's only, anonymously.
import { buildIndex, search, suggest, MIN_QUERY } from "./search-core.js?v=dev";
import { el, recipeUrl, SECTIONS, sectionUrl, signInUrl } from "./shared.js?v=dev";

const NOTICE = "Searches are saved anonymously to help improve the site.";
export const PAUSE_MS = 1500; // a pause this long saves the search

// ---------- data ----------

let loading = null;

/** The search index, loaded once per page. Rejects with .signin when the sign-in has ended. */
export function loadSearch() {
  loading ??= (async () => {
    const [{ default: MiniSearch }, res] = await Promise.all([
      import("../vendor/minisearch-7.2.0.js?v=dev"),
      fetch("../recipes/search.json", { cache: "no-cache" }),
    ]);
    if (res.status === 401) throw Object.assign(new Error("signed out"), { signin: true });
    if (!res.ok) throw new Error(`search.json: ${res.status}`);
    const entries = await res.json();
    return buildIndex(entries, MiniSearch);
  })();
  loading.catch(() => { loading = null; }); // a later open tries again
  return loading;
}

export const resultsUrl = (query) => `search.html#q=${encodeURIComponent(query.trim())}`;

// ---------- the search log ----------

const logged = new Set();

/**
 * Save one search (once per page view for the same query and event). `results` must be the
 * results for exactly this query; null (the index isn't loaded) saves nothing, so a search is
 * never recorded as finding nothing just because the recipes hadn't arrived yet.
 */
export function logSearch(query, results, event, clickedSlug = null) {
  const q = String(query).trim().slice(0, 100);
  const key = `${event}|${q}|${clickedSlug ?? ""}`;
  if (!results || q.length < MIN_QUERY || logged.has(key)) return;
  logged.add(key);
  const body = JSON.stringify({ query: q, resultCount: Math.min(results.length, 1000),
    topResults: results.slice(0, 5).map((r) => r.slug), clickedSlug, event });
  try { navigator.sendBeacon("/search-log", new Blob([body], { type: "application/json" })); } catch { /* not saved */ }
}

/** A click that opens the link here (not a new tab or window). */
export const plainClick = (e) => e.type === "click" && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

// ---------- rendering (shared with the results page) ----------

let ids = 0;

/** One result: thumbnail, title, section, and why it matched. A real link, so it opens in a new tab too. */
export function hitElement(r) {
  return el("a", { class: "search-hit", href: recipeUrl(r.slug, r.doc.category), id: `search-hit-${++ids}`, "data-slug": r.slug },
    r.doc.thumb
      ? el("img", { src: `../${r.doc.thumb}`, alt: "", width: "60", height: "78", loading: "lazy" })
      : el("span", { class: "search-hit-noimg" }),
    el("span", { class: "search-hit-text" },
      el("span", { class: "search-hit-title", text: r.doc.title }),
      el("span", { class: "search-hit-section", text: r.doc.category }),
      r.reason && el("span", { class: "search-hit-why", text: r.reason })));
}

/** What to show when nothing matches: a nearby search to try (onTry runs it), and the binder's sections. */
export function emptyState(idx, query, onTry) {
  const suggestion = suggest(idx, query);
  const tryIt = suggestion && el("button", { type: "button", class: "search-try", text: suggestion });
  tryIt?.addEventListener("click", () => onTry(suggestion));
  return el("div", { class: "search-empty" },
    el("p", {}, "No recipes match ", el("strong", { text: `“${query.trim()}”` }), "."),
    tryIt && el("p", {}, "Try ", tryIt, "?"),
    el("p", {}, "Or browse a section: ", ...SECTIONS.flatMap((s, i) => [i ? ", " : "", el("a", { href: sectionUrl(s.name), text: s.name })]), "."),
  );
}

/** The signed-out and unavailable states. */
export function errorState(err) {
  return err.signin
    ? el("p", { class: "search-empty" }, "Your sign-in has ended. ", el("a", { href: signInUrl(), text: "Sign in again" }), " to search.")
    : el("p", { class: "search-empty", text: "Search isn't available right now. Try again in a moment." });
}

// ---------- a live search attached to one box ----------

/**
 * Wires an input to a panel of results. `panel` receives the list, a status line for screen
 * readers and the notice. Used for the header dropdown and the phone sheet.
 */
export function attach(input, panel, { limit, alwaysOpen = false, onLeave = () => {} }) {
  const list = el("div", { class: "search-list", role: "listbox", id: `${input.id}-list`, "aria-label": "Recipes" });
  const status = el("p", { class: "search-status visually-hidden", role: "status" });
  panel.replaceChildren(list, status, el("p", { class: "search-notice", text: NOTICE }));
  input.setAttribute("aria-controls", list.id);
  let active = -1, pauseTimer = 0, idx = null, failure = null;

  const resultsFor = (q) => (idx ? search(idx, q) : null);
  const options = () => [...list.querySelectorAll('[role="option"]')];
  const open = (yes) => {
    if (alwaysOpen) yes = true;
    panel.hidden = !yes;
    input.setAttribute("aria-expanded", String(yes));
  };
  const setActive = (n) => {
    const opts = options();
    active = opts.length ? (n + opts.length) % opts.length : -1;
    opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === active)));
    if (active >= 0) { input.setAttribute("aria-activedescendant", opts[active].id); opts[active].scrollIntoView({ block: "nearest" }); }
    else input.removeAttribute("aria-activedescendant");
  };

  function render() {
    const q = input.value.trim();
    active = -1;
    input.removeAttribute("aria-activedescendant");
    if (!q) { list.replaceChildren(); status.textContent = ""; open(false); return; }
    open(true);
    if (failure) { list.replaceChildren(errorState(failure)); status.textContent = ""; return; }
    if (!idx) { list.replaceChildren(el("p", { class: "search-hint", text: "Loading recipes…" })); return; }
    if (q.length < MIN_QUERY) { list.replaceChildren(el("p", { class: "search-hint", text: "Keep typing…" })); status.textContent = ""; return; }
    const results = search(idx, q);
    if (!results.length) {
      list.replaceChildren(emptyState(idx, q, (s) => { input.value = s; input.focus(); render(); }));
      status.textContent = "No recipes found.";
      return;
    }
    const shown = results.slice(0, limit).map((r) => {
      const hit = hitElement(r);
      hit.setAttribute("role", "option");
      hit.setAttribute("aria-selected", "false");
      return hit;
    });
    if (results.length > limit) {
      shown.push(el("a", { class: "search-all", role: "option", id: `search-all-${++ids}`, "aria-selected": "false",
        href: resultsUrl(q), text: `See all ${results.length} results` }));
    }
    list.replaceChildren(...shown);
    status.textContent = `${results.length} ${results.length === 1 ? "recipe" : "recipes"} found.`;
  }

  // Moving on (Enter, or opening a result): close first, so the panel doesn't linger over the next page.
  function leave() {
    clearTimeout(pauseTimer);
    open(false);
    input.blur();
    onLeave();
  }

  // Load the index; after a failure (other than a sign-in that ended), the next open tries again.
  function start() {
    if (failure && !failure.signin) failure = null;
    if (idx || failure) return;
    loadSearch().then((i) => { idx = i; failure = null; render(); }, (err) => { failure = err; render(); });
  }

  input.addEventListener("focus", () => { start(); if (input.value.trim()) render(); });
  input.addEventListener("input", () => {
    start();
    render();
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(() => logSearch(input.value, resultsFor(input.value), "pause"), PAUSE_MS);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (panel.hidden) render();
      setActive(active + (e.key === "ArrowDown" ? 1 : -1));
      e.preventDefault();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = options()[active];
      if (chosen) { chosen.click(); return; }
      const q = input.value.trim();
      if (q.length >= MIN_QUERY) {
        logSearch(q, resultsFor(q), "enter");
        leave();
        location.href = resultsUrl(q); // on search.html this only changes #q, and the page follows it
      }
    } else if (e.key === "Escape" && !alwaysOpen) {
      if (!panel.hidden) { open(false); e.preventDefault(); }
    }
  });
  // Opening a result, by click, middle-click or a long-press "open in new tab", counts as a click;
  // a plain click (opening it here) or "See all" also closes the search first.
  const chose = (e) => {
    const hit = e.target.closest(".search-hit");
    if (hit) logSearch(input.value, resultsFor(input.value), "click", hit.dataset.slug);
    if ((hit || e.target.closest(".search-all")) && plainClick(e)) leave();
    else if (hit) clearTimeout(pauseTimer);
  };
  for (const type of ["click", "auxclick", "contextmenu"]) list.addEventListener(type, chose);
  // Keep focus in the box while using the panel, so it doesn't close before a click lands.
  panel.addEventListener("pointerdown", (e) => { if (!e.target.closest("a, button")) e.preventDefault(); });
  const root = input.closest(".search, .search-sheet");
  root.addEventListener("focusout", (e) => {
    if (!root.contains(e.relatedTarget)) setTimeout(() => { if (!root.contains(document.activeElement)) open(false); });
  });
  // Back to this page from the browser's page cache: the search was left open; close it.
  addEventListener("pageshow", (e) => { if (e.persisted) { open(false); onLeave(); } });
  return { input, render, start };
}

// ---------- the phone sheet ----------

/** The full-screen search for phones (the header has no room for the box there), built once. */
export function searchSheet() {
  const input = el("input", { type: "search", id: "search-sheet-box", placeholder: "Search recipes", "aria-label": "Search recipes",
    autocomplete: "off", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "true" });
  const close = el("button", { type: "button", class: "search-close", text: "Close" });
  const panel = el("div", { class: "search-sheet-panel" });
  const dialog = el("dialog", { class: "search-sheet", "aria-label": "Search recipes" },
    el("div", { class: "search-sheet-bar" }, input, close), panel);
  document.body.append(dialog);
  const live = attach(input, panel, { limit: 12, alwaysOpen: true, onLeave: () => dialog.open && dialog.close() });
  close.addEventListener("click", () => dialog.close());
  return { dialog, live };
}
