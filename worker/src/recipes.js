// Recipe data from the database (Supabase Postgres, reached through Cloudflare Hyperdrive).
//
// The pages ask for the same files they always have: recipes/index.json, tags.json, search.json and
// recipes/<slug>.json. This module answers those paths from the database, in exactly the shape of
// the files bundled with the site, so nothing in the browser changes. Postgres builds the JSON
// itself, which keeps the Worker's own CPU time small.
//
// The database is used only when it holds the same build as the deployed site: every answer comes
// with the build version tools/load_db.py recorded, and it must equal BUILD_VERSION, which deploy.sh
// gives the Worker. Otherwise (and when the database can't be reached, or has no such recipe)
// recipeData() returns null and the gate serves the bundled file. A visitor therefore never sees
// recipes from one version with the images, tabs or tags of another.
//
// The Worker connects as cookbook_worker, which can read the recipes and add rows to the search
// log, nothing else. Table names carry their schema because connection poolers don't keep
// per-session settings such as search_path.

import postgres from "postgres";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RECIPE_PATH = /^\/recipes\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;

// A recipe's tags in vocabulary order, used by several queries.
const TAGS_OF = (id) => `coalesce((select json_agg(t.name order by f.sort_order, t.sort_order)
  from cookbook.recipe_tag rt join cookbook.tag t on t.id = rt.tag_id join cookbook.facet f on f.id = t.facet_id
  where rt.recipe_id = ${id}), '[]')`;
// A recipe's page-1 thumbnail (every recipe has one; build_index.py writes the same path).
const THUMB_OF = (slug) => `'assets/thumbs/' || ${slug} || '.jpg'`;
const TERMS_OF = (id) => `coalesce((select json_agg(st.term order by st.position)
  from cookbook.recipe_search_term st where st.recipe_id = ${id}), '[]')`;

// One recipe, shaped like recipes/<slug>.json. json_strip_nulls leaves absent fields out (no
// subtitle, no time, no key photo, no former slugs), which is how the files store them.
const RECIPE = `
select json_strip_nulls(json_build_object(
  'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'category', c.name,
  'formerSlugs', case when cardinality(r.former_slugs) > 0 then to_json(r.former_slugs) end,
  'tags', ${TAGS_OF("r.id")},
  'searchTerms', ${TERMS_OF("r.id")},
  'time', case when num_nonnulls(r.prep_minutes, r.prep_note, r.cook_minutes, r.cook_note, r.wait_minutes, r.wait_note) > 0
                    or r.wait_overnight then json_build_object(
    'prep', case when num_nonnulls(r.prep_minutes, r.prep_note) > 0 then json_build_object('minutes', r.prep_minutes, 'for', r.prep_note) end,
    'cook', case when num_nonnulls(r.cook_minutes, r.cook_note) > 0 then json_build_object('minutes', r.cook_minutes, 'for', r.cook_note) end,
    'wait', case when num_nonnulls(r.wait_minutes, r.wait_note) > 0 or r.wait_overnight then json_build_object(
              'minutes', r.wait_minutes, 'overnight', nullif(r.wait_overnight, false), 'for', r.wait_note) end) end,
  'makes', r.makes,
  'keyPhoto', (select json_build_object('src', p.object_key, 'alt', p.alt)
               from cookbook.photo p where p.recipe_id = r.id and p.is_key and p.deleted_at is null),
  'scans', coalesce((select json_agg(json_build_object('page', s.page_number, 'src', s.object_key) order by s.page_number)
                     from cookbook.scan_page s where s.recipe_id = r.id), '[]'),
  -- ingredient groups are consecutive runs of one group_name, in position order
  'ingredientGroups', coalesce((
    select json_agg(json_build_object('name', g.name, 'items', g.items) order by g.grp)
    from (select grp, min(group_name) as name,
                 json_agg(json_build_object('qty', quantity, 'item', item, 'note', note) order by position) as items
          from (select i.*, sum(starts) over (order by position) as grp
                from (select i.*, case when lag(position) over w is null or group_name is distinct from lag(group_name) over w
                                       then 1 else 0 end as starts
                      from cookbook.recipe_ingredient i where i.recipe_id = r.id window w as (order by position)) i) i
          group by grp) g), '[]'),
  'steps', coalesce((select json_agg(json_build_object('text', s.text, 'note', s.note) order by s.position)
                     from cookbook.recipe_step s where s.recipe_id = r.id), '[]'),
  'notes', to_json(r.notes),
  'photos', coalesce((select json_agg(json_build_object('src', p.object_key, 'alt', p.caption) order by p.created_at)
                      from cookbook.photo p where p.recipe_id = r.id and not p.is_key and p.deleted_at is null), '[]')
))::text
from cookbook.recipe r join cookbook.category c on c.id = r.category_id
where r.slug = $1`;

// The browse list, shaped like recipes/index.json (one entry per recipe, by slug).
const INDEX = `
select coalesce(json_agg(json_build_object(
  'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'category', c.name, 'tags', ${TAGS_OF("r.id")},
  'thumb', ${THUMB_OF("r.slug")}) order by r.slug), '[]')::text
from cookbook.recipe r join cookbook.category c on c.id = r.category_id`;

// The tag vocabulary, shaped like recipes/tags.json (facets in home-page order).
const TAGS = `
select coalesce(json_agg(json_build_object('facet', f.name,
  'tags', coalesce((select json_agg(t.name order by t.sort_order) from cookbook.tag t where t.facet_id = f.id), '[]'))
  order by f.sort_order), '[]')::text
from cookbook.facet f`;

// What the search box searches, shaped like recipes/search.json (tools/build_index.py search_entry).
const SEARCH = `
select coalesce(json_agg(json_build_object(
  'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'category', c.name,
  'tags', ${TAGS_OF("r.id")}, 'searchTerms', ${TERMS_OF("r.id")},
  'ingredients', coalesce((select json_agg(i.item order by i.position) from cookbook.recipe_ingredient i where i.recipe_id = r.id), '[]'),
  'steps', coalesce((select string_agg(s.text, ' ' order by s.position) from cookbook.recipe_step s where s.recipe_id = r.id), ''),
  'notes', array_to_string(r.notes, ' '),
  'thumb', ${THUMB_OF("r.slug")}) order by r.slug), '[]')::text
from cookbook.recipe r join cookbook.category c on c.id = r.category_id`;

// Every answer carries the loaded build version, in the same round trip.
const versioned = (body) => `select (select build_version from cookbook.load_state) as version, (${body}) as body`;

function queryFor(path) {
  if (path === "/recipes/index.json") return [versioned(INDEX), []];
  if (path === "/recipes/tags.json") return [versioned(TAGS), []];
  if (path === "/recipes/search.json") return [versioned(SEARCH), []];
  const m = RECIPE_PATH.exec(path);
  return m ? [versioned(RECIPE), [m[1]]] : null;
}

// A small client per request (Hyperdrive pools the real connections). Seconds to wait for a connection:
// short for visitors, who get the bundle instead; longer for the daily keep-alive, which nobody waits on.
const client = (env, max = 5, connectTimeout = 5) =>
  postgres(env.HYPERDRIVE.connectionString, { max, fetch_types: false, connect_timeout: connectTimeout });
const errorText = (err) => String(err?.message ?? err).slice(0, 200);

// Returns a Response for a recipe-data path, or null to let the caller serve the bundled file: a
// path this module doesn't own, a database that's unreachable or holds another build, or a recipe
// the database doesn't have (the bundle then answers, with its own 404 if it lacks it too).
export async function recipeData(path, env, ctx) {
  const query = queryFor(path);
  if (!query || !env.HYPERDRIVE) return null;
  const sql = client(env);
  try {
    const [row] = await sql.unsafe(query[0], query[1]);
    if (!env.BUILD_VERSION || row.version !== env.BUILD_VERSION) {
      console.log(JSON.stringify({ event: "db_out_of_sync", path, database: row.version, deployed: env.BUILD_VERSION ?? null }));
      return null;
    }
    if (row.body === null) return null;
    return new Response(row.body, { headers: { "Content-Type": "application/json; charset=utf-8", "X-Recipe-Source": "database" } });
  } catch (err) {
    console.log(JSON.stringify({ event: "db_fallback", path, error: errorText(err) }));
    return null;
  } finally {
    ctx.waitUntil(sql.end({ timeout: 5 }));
  }
}

// ---------- the search log ----------

const EVENTS = new Set(["pause", "enter", "click"]);
const FIELDS = new Set(["query", "resultCount", "topResults", "clickedSlug", "event"]);

// The searches the browser reports, checked before anything is stored (the database checks again).
// Returns the row to insert, or null if the body isn't a valid search.
export function searchEntry(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some((k) => !FIELDS.has(k))) return null;
  // 100 and 2 are the same limits as search-core.js (MIN_QUERY) and db/schema.sql's search_log check
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
  // eslint-disable-next-line no-control-regex
  if (query.length < 2 || /[\u0000-\u001f\u007f-\u009f]/.test(query)) return null;
  const { resultCount, topResults = [], clickedSlug = null, event } = body;
  if (!EVENTS.has(event)) return null;
  if (!Number.isInteger(resultCount) || resultCount < 0 || resultCount > 1000) return null;
  if (!Array.isArray(topResults) || topResults.length > 5 || !topResults.every((s) => typeof s === "string" && SLUG_RE.test(s))) return null;
  if (clickedSlug !== null && !(typeof clickedSlug === "string" && SLUG_RE.test(clickedSlug))) return null;
  if ((event === "click") !== (clickedSlug !== null)) return null;
  return { query, resultCount, topResults, clickedSlug, event };
}

// Adds one search to family_data.search_log. Never throws: a paused database just means this
// search isn't saved (logged without the query text, which stays out of Cloudflare's logs).
export async function saveSearch(entry, env) {
  if (!env.HYPERDRIVE) return;
  const sql = client(env, 1);
  try {
    // top_results goes as one space-separated string (slugs never contain spaces): without type
    // lookups (fetch_types: false) the driver can't send a JavaScript array as a text[].
    await sql.unsafe(
      `insert into family_data.search_log (query, result_count, top_results, clicked_slug, event)
       values ($1, $2, coalesce(string_to_array(nullif($3, ''), ' '), '{}'), $4, $5)`,
      [entry.query, entry.resultCount, entry.topResults.join(" "), entry.clickedSlug, entry.event]);
  } catch (err) {
    console.log(JSON.stringify({ event: "search_log_failed", code: err?.code ?? null }));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// ---------- daily keep-alive ----------

// The Worker's cron trigger: Supabase pauses free projects after a week without database activity,
// and the family may go longer than that between visits. now() makes the query uncacheable, so
// Hyperdrive always passes it through. It also reports whether searches are still being saved.
export async function keepAlive(env) {
  const sql = client(env, 1, 10);
  try {
    const [row] = await sql.unsafe("select now() as at, (select count(*)::int from cookbook.recipe) as recipes");
    // The search count is extra: if it fails (say, before schema.sql's search log is on Supabase),
    // the keep-alive itself still counts.
    let activity = { searches_7_days: null, last_search: null };
    try {
      [activity] = await sql.unsafe(
        "select last_7_days::int as searches_7_days, latest as last_search from family_data.search_log_activity()");
    } catch { /* reported as null */ }
    console.log(JSON.stringify({ event: "keepalive", ok: true, recipes: row.recipes, ...activity, at: row.at }));
  } catch (err) {
    console.log(JSON.stringify({ event: "keepalive", ok: false, error: errorText(err) }));
  } finally {
    await sql.end({ timeout: 5 });
  }
}
