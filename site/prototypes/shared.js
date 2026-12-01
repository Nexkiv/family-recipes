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

// The binder's sections in tab order. "back" sections sit in the rear row of tabs on phones.
export const SECTIONS = [
  { name: "Sides", back: true }, { name: "Soups", back: true }, { name: "Mains", back: true }, { name: "Breads", back: true },
  { name: "Cookies" }, { name: "Pies" }, { name: "Cakes" }, { name: "Treats" }, { name: "Drinks" },
];
export const sectionUrl = (name) => `section.html?s=${encodeURIComponent(name)}`;
export const tagUrl = (name) => `tags.html?t=${encodeURIComponent(name)}`;
export const recipeUrl = (slug) => `card.html?r=${encodeURIComponent(slug)}`;

// Fixed markup with no recipe data in it, so innerHTML is safe here.
const HEADER = `
<div class="site-inner">
  <a class="brand" href="home.html" aria-label="Karatassos Family Recipes, home">
    <!-- Diamond seal, after the seal of the first Karatassos: beaded band, double rule, Greek capital kappa -->
    <svg viewBox="0 0 56 56" aria-hidden="true">
      <path d="M28 0.5 L55.5 28 L28 55.5 L0.5 28Z" fill="#0e2a5e"/>
      <g fill="#b48e67"><circle cx="28.00" cy="4.60" r="0.95"/><circle cx="30.93" cy="7.52" r="0.95"/><circle cx="33.85" cy="10.45" r="0.95"/><circle cx="36.77" cy="13.37" r="0.95"/><circle cx="39.70" cy="16.30" r="0.95"/><circle cx="42.62" cy="19.23" r="0.95"/><circle cx="45.55" cy="22.15" r="0.95"/><circle cx="48.47" cy="25.07" r="0.95"/><circle cx="51.40" cy="28.00" r="0.95"/><circle cx="48.48" cy="30.93" r="0.95"/><circle cx="45.55" cy="33.85" r="0.95"/><circle cx="42.62" cy="36.77" r="0.95"/><circle cx="39.70" cy="39.70" r="0.95"/><circle cx="36.77" cy="42.62" r="0.95"/><circle cx="33.85" cy="45.55" r="0.95"/><circle cx="30.93" cy="48.47" r="0.95"/><circle cx="28.00" cy="51.40" r="0.95"/><circle cx="25.07" cy="48.48" r="0.95"/><circle cx="22.15" cy="45.55" r="0.95"/><circle cx="19.23" cy="42.62" r="0.95"/><circle cx="16.30" cy="39.70" r="0.95"/><circle cx="13.38" cy="36.77" r="0.95"/><circle cx="10.45" cy="33.85" r="0.95"/><circle cx="7.53" cy="30.93" r="0.95"/><circle cx="4.60" cy="28.00" r="0.95"/><circle cx="7.52" cy="25.07" r="0.95"/><circle cx="10.45" cy="22.15" r="0.95"/><circle cx="13.37" cy="19.23" r="0.95"/><circle cx="16.30" cy="16.30" r="0.95"/><circle cx="19.23" cy="13.38" r="0.95"/><circle cx="22.15" cy="10.45" r="0.95"/><circle cx="25.07" cy="7.53" r="0.95"/></g>
      <path d="M28 8 L48 28 L28 48 L8 28Z M28 11 L45 28 L28 45 L11 28Z" fill="none" stroke="#b48e67" stroke-width="0.9"/>
      <text x="28" y="34.6" text-anchor="middle" font-family="GFS Didot, serif" font-size="18" fill="#e6cf9f">Κ</text>
    </svg>
    <span class="brand-name"><span class="brand-family">Karatassos</span><span class="brand-sub">Family Recipes</span></span>
  </a>
  <div class="site-tools">
  <nav class="site-nav" aria-label="Site">
    <form method="post" action="/logout"><button type="submit">Sign out</button></form>
  </nav>
  <label class="search">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5" stroke-linecap="round"/></svg>
    <input type="search" placeholder="Search recipes" aria-label="Search recipes">
  </label>
  </div>
</div>`;

// Fills <header id="site-header"> and <ul id="tabs">: a gold Home tab, then the binder's sections.
// `page: "home"` marks the Home tab; call setSection() to mark a section tab.
export function renderChrome({ page = null } = {}) {
  document.getElementById("site-header").innerHTML = HEADER;
  const home = el("a", { href: "home.html", text: "Home" });
  if (page === "home") home.setAttribute("aria-current", "page");
  document.getElementById("tabs").replaceChildren(
    el("li", { class: "back home" }, home),
    ...SECTIONS.map((s) => el("li", s.back ? { class: "back" } : {}, el("a", { href: sectionUrl(s.name), text: s.name }))));
}

export function setSection(name) {
  for (const a of document.querySelectorAll("#tabs li:not(.home) a")) {
    if (a.textContent === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

// ---------- Browsing: the recipe list and the tag vocabulary (built by tools/build_index.py) ----------

// Reads a JSON file behind the site's password. A 401 means the sign-in has expired (or the
// password was changed), so go to the sign-in page and come back here afterwards.
export async function getJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (res.status === 401) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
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
    el("li", {}, el("a", { href: recipeUrl(r.slug) },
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
