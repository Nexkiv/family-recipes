// The header's search, on every page: the dropdown under the box on wider screens, the full-screen
// sheet behind the magnifier button on phones, and "/" to jump to search. Loaded by each page with
// <script type="module" src="search-header.js?v=dev">; the pieces live in search.js.
import { attach, searchSheet } from "./search.js?v=dev";

const box = document.getElementById("search-box");
if (box) {
  attach(box, document.getElementById("search-panel"), { limit: 8 });
  let phone = null;
  const openSheet = () => {
    phone ??= searchSheet();
    phone.dialog.showModal();
    phone.live.input.focus();
    phone.live.start();
    phone.live.render();
  };
  document.querySelector(".search-open")?.addEventListener("click", openSheet);
  // "/" jumps to search, as on many sites (not while typing in a field).
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input, textarea, [contenteditable]")) return;
    e.preventDefault();
    if (box.offsetParent) box.focus(); else openSheet();
  });
}
