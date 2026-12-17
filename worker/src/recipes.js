// Recipe data from the database (Supabase Postgres, reached through Cloudflare Hyperdrive).
//
// The pages ask for the same three files they always have: recipes/index.json, recipes/tags.json
// and recipes/<slug>.json. This module answers those paths from the database, in exactly the shape
// of the files the content repo holds, so nothing in the browser changes. Postgres builds the JSON
// itself, which keeps the Worker's own CPU time small.
//
// If the database can't be reached, recipeData() returns null and the gate serves the copies that
// were bundled with the site at the last deploy: the site keeps working, just without changes
// loaded since then. The Worker connects as cookbook_worker, which can only read. Table names carry
// their schema because connection poolers don't keep per-session settings such as search_path.

import postgres from "postgres";

const SLUG = /^\/recipes\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;

// One recipe, shaped like recipes/<slug>.json. json_strip_nulls leaves absent fields out (no
// subtitle, no time, no key photo), which is how the files store them and what the pages expect.
const RECIPE = `
select json_strip_nulls(json_build_object(
  'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'category', c.name,
  'tags', coalesce((select json_agg(t.name order by f.sort_order, t.sort_order)
                    from cookbook.recipe_tag rt join cookbook.tag t on t.id = rt.tag_id join cookbook.facet f on f.id = t.facet_id
                    where rt.recipe_id = r.id), '[]'),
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
))::text as body
from cookbook.recipe r join cookbook.category c on c.id = r.category_id
where r.slug = $1`;

// The browse list, shaped like recipes/index.json (one entry per recipe, by slug).
const INDEX = `
select coalesce(json_agg(json_build_object(
  'slug', r.slug, 'title', r.title, 'subtitle', r.subtitle, 'category', c.name,
  'tags', coalesce((select json_agg(t.name order by f.sort_order, t.sort_order)
                    from cookbook.recipe_tag rt join cookbook.tag t on t.id = rt.tag_id join cookbook.facet f on f.id = t.facet_id
                    where rt.recipe_id = r.id), '[]'),
  'thumb', 'assets/thumbs/' || r.slug || '.jpg') order by r.slug), '[]')::text as body
from cookbook.recipe r join cookbook.category c on c.id = r.category_id`;

// The tag vocabulary, shaped like recipes/tags.json (facets in home-page order).
const TAGS = `
select coalesce(json_agg(json_build_object('facet', f.name,
  'tags', coalesce((select json_agg(t.name order by t.sort_order) from cookbook.tag t where t.facet_id = f.id), '[]'))
  order by f.sort_order), '[]')::text as body
from cookbook.facet f`;

function queryFor(path) {
  if (path === "/recipes/index.json") return [INDEX, []];
  if (path === "/recipes/tags.json") return [TAGS, []];
  const m = SLUG.exec(path);
  return m ? [RECIPE, [m[1]]] : null;
}

// Returns a Response for a recipe-data path, or null to let the caller serve the bundled file
// (a path this module doesn't own, or the database is unreachable).
export async function recipeData(path, env, ctx) {
  const query = queryFor(path);
  if (!query || !env.HYPERDRIVE) return null;
  // Hyperdrive pools the real connections, so a small client per request is the documented pattern.
  const sql = postgres(env.HYPERDRIVE.connectionString, { max: 5, fetch_types: false, connect_timeout: 5 });
  try {
    const [row] = await sql.unsafe(query[0], query[1]);
    if (!row) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    return new Response(row.body, { headers: { "Content-Type": "application/json; charset=utf-8", "X-Recipe-Source": "database" } });
  } catch (err) {
    console.log(JSON.stringify({ event: "db_fallback", path, error: String(err?.message ?? err).slice(0, 200) }));
    return null;
  } finally {
    ctx.waitUntil(sql.end({ timeout: 5 }));
  }
}

// Daily keep-alive (the Worker's cron trigger): Supabase pauses free projects after a week without
// database activity, and the family may go longer than that between visits. now() makes the query
// uncacheable, so Hyperdrive always passes it through to the database.
export async function keepAlive(env) {
  const sql = postgres(env.HYPERDRIVE.connectionString, { max: 1, fetch_types: false, connect_timeout: 10 });
  try {
    const [row] = await sql.unsafe("select now() as at, count(*)::int as recipes from cookbook.recipe");
    console.log(JSON.stringify({ event: "keepalive", ok: true, recipes: row.recipes, at: row.at }));
  } catch (err) {
    console.log(JSON.stringify({ event: "keepalive", ok: false, error: String(err?.message ?? err).slice(0, 200) }));
  } finally {
    await sql.end({ timeout: 5 });
  }
}
