// Shared renderer for the design prototypes. Each prototype page has the same
// data-field hooks; options switch the few behaviours that differ between them.
// Text goes in through textContent only (the real data will come from a database).

import { timeRows } from "../js/time.js?v=dev";

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// What the site calls the recipes' author. Her pages use a few names for her;
// the family will decide. Change it here only.
export const MOTHER = "Mother";

// ---------- Binder chrome: header and section tabs, shared by every page ----------

// The binder's sections in tab order, from chrome.js (which draws the header and tabs as the page
// loads, so they don't blink in after the first paint).
export const SECTIONS = window.BINDER.SECTIONS;
export const sectionUrl = (name) => `section.html?s=${encodeURIComponent(name)}`;
export const tagUrl = (name) => `tags.html?t=${encodeURIComponent(name)}`;
// A recipe link carries its section too, so chrome.js can mark the right tab on the first paint.
export const recipeUrl = (slug, section) =>
  `card.html?r=${encodeURIComponent(slug)}` + (section ? `&s=${encodeURIComponent(section)}` : "");

// Marks a section tab as current. chrome.js already marks it from ?s= in the address; a recipe
// reached without one (an old bookmark) gets its tab marked here once the recipe has loaded.
// The card starts taller than the screen (class "loading") so its bottom edge doesn't show and
// then jump down while the content loads; call this once the page's content is in.
export const loaded = () => document.querySelector(".card.loading")?.classList.remove("loading");

export function setSection(name) {
  for (const a of document.querySelectorAll("#tabs li:not(.home) a")) {
    if (a.textContent === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

// ---------- Browsing: the recipe list and the tag vocabulary (built by tools/build_index.py) ----------

// The sign-in page, coming back to this page afterwards. Never with the part after # (a search
// lives there): it would be sent to the server inside ?next=, and the Worker drops it anyway.
export const signInUrl = () => `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

// Reads a JSON file behind the site's password. A 401 means the sign-in has expired (or the
// password was changed), so go to the sign-in page and come back here afterwards.
export async function getJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (res.status === 401) {
    location.href = signInUrl();
    return new Promise(() => {}); // stop here while the browser leaves the page
  }
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

// Slugs are the recipes' short names ("sugar-cookies"), so sorting by them reads naturally even when
// titles start with a person's name. A better order is still to be decided.
export async function loadRecipes() {
  return (await getJson("../recipes/index.json")).sort((a, b) => a.slug.localeCompare(b.slug));
}
export const loadTagFacets = () => getJson("../recipes/tags.json");

// Thumbnails load right away rather than lazily (a section is at most a few dozen ~45 KB files), and a
// failed load is retried once, so a dropped request doesn't leave a blank page until a refresh.
function thumbnail(src) {
  const img = el("img", { src, alt: "", width: "400", height: "519" });
  img.addEventListener("error", () => setTimeout(() => (img.src = `${src}?retry=1`), 500), { once: true });
  return img;
}

// A grid of recipes as Mother's first pages. `showSection` labels each with its tab (for tag pages).
export function recipeGrid(recipes, { showSection = false } = {}) {
  return el("ul", { class: "pages" }, recipes.map((r) =>
    el("li", {}, el("a", { href: recipeUrl(r.slug, r.category) },
      r.thumb && thumbnail(`../${r.thumb}`),
      el("span", { class: "r-title", text: r.title }),
      showSection && el("span", { class: "r-section", text: r.category })))));
}

// Every tag that has at least one recipe, grouped by facet.
export function tagDirectory(recipes, facets) {
  const count = (t) => recipes.filter((r) => r.tags.includes(t)).length;
  return el("div", { class: "directory" }, facets.map((f) => {
    const tags = f.tags.filter((t) => count(t) > 0);
    return tags.length > 0 && el("section", {},
      el("h2", { text: f.facet }),
      el("ul", { class: "tags" }, tags.map((t) =>
        el("li", {}, el("a", { href: tagUrl(t), text: t })))));
  }));
}

const field = (name) => document.querySelector(`[data-field="${name}"]`);
const fill = (name, ...nodes) => field(name)?.append(...nodes);

export async function renderRecipe({ base = "../", checkable = false, stepLabel = null } = {}) {
  const slug = new URLSearchParams(location.search).get("r");
  if (!slug) {
    location.replace("home.html"); // no recipe named: go to the welcome page
    return new Promise(() => {});
  }
  const r = await getJson(`${base}recipes/${encodeURIComponent(slug)}.json`);
  const src = (p) => base + p;

  document.title = `${r.title} | Karatassos Family Recipes`;
  document.querySelectorAll("[data-mother]").forEach((n) => (n.textContent = MOTHER));
  fill("title", r.title);
  if (r.subtitle) fill("subtitle", r.subtitle);
  else field("subtitle")?.remove(); // no subtitle: drop the empty line rather than leave a gap
  fill("category", r.category);
  fill("times", ...timeRows(r.time).map((t) =>
    el("div", { class: `time time-${t.key}`, title: t.hint },
      el("dt", { text: t.label }), el("dd", {}, t.value, t.note && [" ", el("span", { class: "time-note", text: `(${t.note})` })]))));
  // "Makes" is a quantity ("12 cupcakes"), not servings: 12 cupcakes might feed 4 people or 12.
  if (r.makes) fill("makes", "Makes ", el("strong", { text: r.makes }));
  fill("tags", ...r.tags.map((t) => el("li", {}, el("a", { href: tagUrl(t), text: t }))));
  // Key photos come later from the family's photo album; until then the ingredients take the full width.
  if (r.keyPhoto) fill("keyPhoto", el("img", { src: src(r.keyPhoto.src), alt: r.keyPhoto.alt, width: "1050", height: "1400" }));
  else field("keyPhoto")?.closest(".typed")?.classList.add("no-photo");

  const note = (text) => text && [" ", el("span", { class: "note", text: `(${text})` })];
  let n = 0;
  fill("ingredients", ...r.ingredientGroups.map((g) =>
    el("div", { class: "group" },
      g.name && el("h3", { text: g.name }),
      el("ul", {}, g.items.map((i) => {
        const body = [i.qty && el("span", { class: "qty", text: i.qty }), " ", el("span", { class: "item", text: i.item }), note(i.note)];
        if (!checkable) return el("li", {}, body);
        const id = `ing-${n++}`;
        return el("li", {}, el("input", { type: "checkbox", id }), el("label", { for: id }, body));
      }))
    )
  ));
  fill("steps", ...r.steps.map((s, i) =>
    el("li", {},
      stepLabel && el("span", { class: "step-label", text: stepLabel(i + 1) }),
      el("p", {}, s.text, note(s.note))
    )
  ));
  fill("notes", ...r.notes.map((t) => el("p", { text: t })));
  // No notes on the page: drop the divider and the notes section rather than show an empty heading.
  if (!r.notes.length) field("notes")?.closest(".typed")?.classList.add("no-notes");

  const scan = (s) => el("img", { src: src(s.src), alt: `${MOTHER}'s handwritten ${r.title} recipe, page ${s.page}`, width: "1540", height: "2000" });
  fill("scans", ...r.scans.map(scan));
  fill("printScans", ...r.scans.map(scan));
  fill("thumb", scan(r.scans[0]));
  fill("photos", r.photos.length
    ? r.photos.map((p) => el("li", {}, el("img", { src: src(p.src), alt: p.alt || "" })))
    : el("li", { class: "empty", text: "No family photos yet. Be the first to add one." }));

  wireOriginal();
  return r;
}

function wireOriginal() {
  const dialog = document.getElementById("original-dialog");
  document.querySelectorAll("[data-action=view-original]").forEach((b) => b.addEventListener("click", () => dialog.showModal()));
  document.querySelectorAll("[data-action=print-original]").forEach((b) =>
    b.addEventListener("click", () => {
      document.documentElement.classList.add("printing-original");
      addEventListener("afterprint", () => document.documentElement.classList.remove("printing-original"), { once: true });
      print();
    })
  );
}
