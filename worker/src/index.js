// Password gate for the family recipe site.
//
// Every request reaches this Worker before any file is served (run_worker_first), so the recipes,
// scans and photos are only ever sent to a browser holding a valid sign-in cookie.
//
// Two passwords, each a sentence matched without regard to capitals or extra spaces:
//   SITE_PASSWORD    the family's; changing it signs every family member out
//   GRADER_PASSWORD  optional, for course graders; only valid until GRADER_UNTIL (YYYY-MM-DD),
//                    which may be at most 60 days ahead, or the grader password is off
// SESSION_KEY signs the cookies. All three, and GRADER_UNTIL, are Worker secrets set with
// `wrangler secret put` (see tools/password.sh in the content repo), never stored in code.
//
// If the secrets are missing or too short, every page answers 503: the site fails closed.
//
// Recipe data (recipes/*.json) comes from the database through Hyperdrive (see recipes.js), with
// the copies bundled at deploy time as the fallback when the database can't be reached.

import { keepAlive, recipeData, saveSearch, searchEntry } from "./recipes.js";

const COOKIE = "__Host-session";
const SESSION_DAYS = 90;
const GRADER_MAX_DAYS = 60;
const MIN_PASSWORD = 12; // characters, after normalizing
const DAY = 86400; // seconds

const enc = new TextEncoder();

// ---------- passwords and sessions ----------

const normalize = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Import the HMAC key once per Worker instance, not on every request (the free plan allows 10 ms CPU).
let keyCache = { raw: null, key: null };
async function hmacKey(raw) {
  if (keyCache.raw !== raw) keyCache = { raw, key: await crypto.subtle.importKey("raw", enc.encode(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) };
  return keyCache.key;
}
async function mac(env, text) {
  return b64url(await crypto.subtle.sign("HMAC", await hmacKey(env.SESSION_KEY), enc.encode(text)));
}

function sameBytes(a, b) {
  const x = enc.encode(a), y = enc.encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}

/** The roles that can sign in right now: { family: {password, until?}, grader: {...} }. */
function roles(env, now) {
  const out = {};
  const family = normalize(env.SITE_PASSWORD);
  if (family.length >= MIN_PASSWORD) out.family = { password: family, until: Infinity };
  const grader = normalize(env.GRADER_PASSWORD);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(env.GRADER_UNTIL ?? "").trim());
  if (grader.length >= MIN_PASSWORD && m && grader !== family) {
    const until = Date.UTC(+m[1], +m[2] - 1, +m[3] + 1) / 1000; // through the end of that day (UTC)
    // a missing, invalid, past or too-distant date leaves grader access off
    if (until > now && until <= now + (GRADER_MAX_DAYS + 1) * DAY) out.grader = { password: grader, until };
  }
  return out;
}

const configured = (env) => normalize(env.SITE_PASSWORD).length >= MIN_PASSWORD && String(env.SESSION_KEY ?? "").length >= 32;

async function makeCookie(env, role, password, expiry) {
  const sig = await mac(env, `${role}|${expiry}|${await sha256Hex(password)}`);
  return `${COOKIE}=${role}.${expiry}.${sig}; Max-Age=${expiry - Math.floor(Date.now() / 1000)}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

/** The signed-in role from the cookie, or null. Changing a password invalidates its role's cookies. */
async function session(request, env) {
  const now = Math.floor(Date.now() / 1000);
  const value = (request.headers.get("Cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const parts = value?.split(".");
  if (!parts || parts.length !== 3 || !/^\d{1,12}$/.test(parts[1])) return null;
  const [role, expiryText, sig] = parts;
  const expiry = Number(expiryText);
  const r = roles(env, now)[role];
  if (!r || expiry <= now || now >= r.until) return null;
  const expected = await mac(env, `${role}|${expiry}|${await sha256Hex(r.password)}`);
  return sameBytes(sig, expected) ? role : null;
}

// ---------- request checks ----------

/** Forms may only be posted from this site (blocks cross-site login/logout and, later, uploads). */
function sameSite(request, url) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  return request.headers.get("Origin") === url.origin;
}

/** Where to go after signing in: a path on this site only, never another site or the login pages. */
function safeNext(next, url) {
  try {
    const u = new URL(next || "/", url.origin);
    if (u.origin !== url.origin || u.pathname === "/login" || u.pathname === "/logout") return "/";
    return u.pathname + u.search;
  } catch {
    return "/";
  }
}

const wantsPage = (request) =>
  request.method === "GET" &&
  (request.headers.get("Sec-Fetch-Mode") === "navigate" || (request.headers.get("Accept") ?? "").includes("text/html"));

// ---------- responses ----------

const SECURITY = {
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": [
    "default-src 'self'",
    // the prototype pages keep their scripts and styles inline; tighten with hashes when uploads arrive
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
};

function withHeaders(response, extra = {}) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...SECURITY, ...extra })) r.headers.set(k, v);
  return r;
}

const plain = (status, text, extra = {}) =>
  withHeaders(new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } }), { "Cache-Control": "no-store", ...extra });

const redirect = (location, extra = {}) =>
  withHeaders(new Response(null, { status: 303, headers: { Location: location } }), { "Cache-Control": "no-store", ...extra });

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function loginPage(next, message = "", status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light">
<meta name="robots" content="noindex, nofollow">
<meta name="darkreader-lock">
<title>Sign in | Karatassos Family Recipes</title>
<style>
  :root { --aegean: #0e2a5e; --gold: #b48e67; --gold-ink: #8a6430; --ink: #1b2440; --muted: #5b6275; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1.5rem 1rem;
    font: 1.0625rem/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: #e9edf4; }
  main { position: relative; width: min(100%, 26rem); padding: 2.75rem 2rem 2.25rem; background: #fff; border-radius: 16px; text-align: center;
    box-shadow: 0 1px 2px rgba(14,42,94,.08), 0 14px 36px rgba(14,42,94,.1); }
  main::before { content: ""; position: absolute; inset: 10px; border: 1px solid var(--gold); border-radius: 9px; pointer-events: none; }
  svg { width: 56px; height: 56px; }
  h1 { margin: .8rem 0 .2rem; font: 600 1.6rem/1.15 Georgia, "Times New Roman", serif; color: var(--aegean); }
  p { margin: 0; color: var(--muted); }
  form { margin-top: 1.6rem; display: grid; gap: .65rem; text-align: left; }
  label { font-weight: 600; color: var(--aegean); }
  input { font: inherit; width: 100%; padding: .7rem .85rem; border: 1px solid #c4cbdb; border-radius: 10px; }
  input:focus { outline: 2px solid #14347a; outline-offset: 1px; border-color: transparent; }
  button { font: inherit; font-weight: 600; margin-top: .4rem; padding: .75rem 1rem; color: #fff; background: var(--aegean);
    border: 1px solid var(--gold); border-radius: 10px; box-shadow: inset 0 0 0 3px var(--aegean), inset 0 0 0 4px var(--gold); cursor: pointer; }
  button:hover { background: #14347a; box-shadow: inset 0 0 0 3px #14347a, inset 0 0 0 4px var(--gold); }
  .error { margin-top: 1rem; color: #9a2a12; font-weight: 600; }
</style>
</head>
<body>
<main>
  <svg viewBox="0 0 56 56" aria-hidden="true"><path d="M28 .5 55.5 28 28 55.5.5 28Z" fill="#0e2a5e"/><path d="M28 8 48 28 28 48 8 28ZM28 11 45 28 28 45 11 28Z" fill="none" stroke="#b48e67" stroke-width=".9"/><text x="28" y="34.6" text-anchor="middle" font-family="Georgia, serif" font-size="18" fill="#e6cf9f">Κ</text></svg>
  <h1>Karatassos Family Recipes</h1>
  <p>Enter the family password to open the binder.</p>
  ${message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : ""}
  <form method="post" action="/login">
    <input type="hidden" name="next" value="${escapeHtml(next)}">
    <label for="password">Family password</label>
    <input id="password" name="password" type="password" required autofocus
      autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false">
    <button type="submit">Open the binder</button>
  </form>
</main>
</body>
</html>`;
  return withHeaders(new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } }), { "Cache-Control": "no-store" });
}

// Cache rules for signed-in responses: pages and recipe data are never stored by the browser
// (so signing out or a password change really hides them); scans and photos may be reused for a day.
// Styles, scripts and fonts whose link carries a deploy version (?v=<hash>, stamped by build_site.py)
// never change under that address, so the browser keeps them instead of asking again on every page.
function cacheFor(path, type, search = "") {
  if (/\.(css|js|woff2)$/i.test(path) && /[?&]v=(?!dev\b)\w+/.test(search)) return "private, max-age=31536000, immutable";
  if (/\.(jpe?g|png|webp|svg)$/i.test(path) || type.startsWith("image/")) return "private, max-age=86400";
  if (/\.(css|js|woff2)$/i.test(path)) return "private, no-cache";
  return "private, no-store";
}

// ---------- the search log ----------

const MAX_SEARCH_BODY = 2048; // bytes; a search is well under 300

/**
 * POST /search-log: one search to keep for the yearly review (search.js sends these with
 * sendBeacon), from a signed-in visitor of the given role. Only the family's are saved, at most 30
 * a minute per visitor; graders get the same answer with nothing stored.
 */
export async function searchLog(request, url, env, ctx, role) {
  if (request.method !== "POST") return plain(405, "Method not allowed", { Allow: "POST" });
  if (!sameSite(request, url)) return plain(403, "Forbidden");
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_SEARCH_BODY) return plain(413, "Too large");
  const text = await request.text();
  let entry = null;
  try { if (text.length <= MAX_SEARCH_BODY) entry = searchEntry(JSON.parse(text)); } catch { /* not JSON */ }
  if (!entry) return plain(400, "Not a search");
  if (role === "family") {
    // the address is only hashed for counting, never stored
    const key = await sha256Hex(`search|${request.headers.get("CF-Connecting-IP") ?? "unknown"}`);
    const { success } = (await env.SEARCH_LIMIT?.limit({ key })) ?? { success: true };
    if (success) ctx.waitUntil(saveSearch(entry, env));
  }
  return withHeaders(new Response(null, { status: 204 }), { "Cache-Control": "no-store" });
}

// ---------- the gate ----------

export default {
  // Once a day (wrangler.jsonc "triggers"): one real query so Supabase doesn't pause the database.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(keepAlive(env));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === "/robots.txt") return plain(200, "User-agent: *\nDisallow: /\n");
    if (!configured(env)) return plain(503, "This site isn't set up yet.");

    if (path === "/login") {
      if (method === "GET" || method === "HEAD") return loginPage(safeNext(url.searchParams.get("next"), url));
      if (method !== "POST") return plain(405, "Method not allowed", { Allow: "GET, POST" });
      if (!sameSite(request, url)) return plain(403, "Forbidden");
      const form = await request.formData().catch(() => null);
      const next = safeNext(form?.get("next"), url);
      const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
      const { success } = (await env.LOGIN_LIMIT?.limit({ key: ip })) ?? { success: true };
      if (!success) return loginPage(next, "Too many tries. Wait a minute and try again.", 429);

      const now = Math.floor(Date.now() / 1000);
      const typed = normalize(form?.get("password"));
      for (const [role, r] of Object.entries(roles(env, now))) {
        if (await sha256Hex(typed) === await sha256Hex(r.password)) {
          const expiry = Math.floor(Math.min(now + SESSION_DAYS * DAY, r.until));
          console.log(JSON.stringify({ event: "login", ok: true, role }));
          return redirect(next, { "Set-Cookie": await makeCookie(env, role, r.password, expiry) });
        }
      }
      console.log(JSON.stringify({ event: "login", ok: false }));
      return loginPage(next, "That password didn't match.", 401);
    }

    if (path === "/logout") {
      if (method !== "POST") return plain(405, "Method not allowed", { Allow: "POST" });
      if (!sameSite(request, url)) return plain(403, "Forbidden");
      return redirect("/login", { "Set-Cookie": `${COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax` });
    }

    // Everything else needs a valid sign-in before any file is looked up.
    const role = await session(request, env);
    if (!role) {
      if (wantsPage(request)) return redirect(`/login?next=${encodeURIComponent(path + url.search)}`);
      return plain(401, "Sign in required");
    }

    if (path === "/search-log") return searchLog(request, url, env, ctx, role);
    if (method !== "GET" && method !== "HEAD") return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
    if (path === "/" || path === "/index.html") return redirect("/prototypes/home.html");

    const res = (await recipeData(path, env, ctx)) ?? (await env.ASSETS.fetch(request));
    return withHeaders(res, { "Cache-Control": cacheFor(path, res.headers.get("Content-Type") ?? "", url.search) });
  },
};
