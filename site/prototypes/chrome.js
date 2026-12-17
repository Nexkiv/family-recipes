// Binder chrome: the site header and the section tabs, shared by every page.
//
// This is a classic (not module) script, loaded right after the empty <header id="site-header"> and
// <ul id="tabs"> so it runs while the page is still being read. The header and tabs are therefore
// in place before the first paint, and moving between pages doesn't blink. Pages load it with
// <script src="chrome.js?v=dev"></script>; shared.js reads the section list from window.BINDER.
(function () {
  // The binder's sections in tab order. "back" sections sit in the rear row of tabs on phones.
  // tools/load_db.py reads this list for the database's category table.
  const SECTIONS = [
    { name: "Sides", back: true }, { name: "Soups", back: true }, { name: "Mains", back: true }, { name: "Breads", back: true },
    { name: "Cookies" }, { name: "Pies" }, { name: "Cakes" }, { name: "Treats" }, { name: "Drinks" },
  ];
  window.BINDER = { SECTIONS };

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
  <div class="search" role="search">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5" stroke-linecap="round"/></svg>
    <input type="search" id="search-box" placeholder="Search recipes" aria-label="Search recipes" autocomplete="off"
      role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="search-panel-list">
    <div class="search-panel" id="search-panel" hidden></div>
  </div>
  <!-- phones: the box is too wide for the header, so this opens a full-screen search instead -->
  <button type="button" class="search-open" aria-label="Search recipes" aria-haspopup="dialog">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5" stroke-linecap="round"/></svg>
  </button>
  </div>
</div>`;

  function tab(text, href, current, back, extra) {
    const li = document.createElement("li");
    li.className = [back && "back", extra].filter(Boolean).join(" ");
    const a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    if (current) a.setAttribute("aria-current", "page");
    li.append(a);
    return li;
  }

  // Mark the current tab from the address alone, so it is right on the first paint too: Home on
  // home.html, a section from ?s= on a section page or a recipe page (recipe links carry it).
  const page = location.pathname.split("/").pop();
  const section = new URLSearchParams(location.search).get("s");

  document.getElementById("site-header").innerHTML = HEADER;
  document.getElementById("tabs").replaceChildren(
    tab("Home", "home.html", page === "home.html", true, "home"),
    ...SECTIONS.map((s) => tab(s.name, `section.html?s=${encodeURIComponent(s.name)}`, s.name === section, s.back)));
})();
