-- Family recipe binder: the database behind the site (docs/images/erd-v4.png).
--
-- Two kinds of data, kept in two schemas that are treated differently:
--   Part 1  family_data  data the family creates (search logs; uploads later). It exists only here,
--                        so this file never drops it: every object is created only if missing.
--   Part 2  cookbook     the recipes, rebuilt from the private content repo by tools/load_db.py.
--                        This file drops and rebuilds it, which is always safe.
-- Nothing in family_data points at cookbook with a foreign key (a rebuild would drop it); rows refer
-- to recipes by slug. The loader checks those links for the tables in its LINKED list (none yet: the
-- search log is history and keeps old slugs on purpose; family uploads will be the first).
--
-- Supabase's Data API is off, so the browser has no way in; the Worker is the only client,
-- connecting as cookbook_worker. Permissions are deny-by-default: every grant is listed in the
-- "Permissions" section, and the check at the end stops the run if any table has access that
-- isn't listed there. Run as the database owner, in the Supabase SQL editor or with psql (one
-- transaction, all or nothing):
--
--   psql "$DATABASE_URL" -f db/schema.sql      (with sslmode=verify-full for a remote database)
--   python tools/load_db.py                     (loads the recipes from the private content repo)
--
-- Not built yet: recipe_embedding ("Ask the cookbook") and family uploads (they move into
-- family_data with the R2 uploads, which must also tighten the site's CSP).

begin;

-- ---------- Part 1: family_data (never dropped) ----------
-- Changing a table here does NOT change one that already exists ("if not exists" skips it). To change
-- a live table, add an idempotent line below its definition, e.g.
--   alter table family_data.search_log add column if not exists ...;
--   alter table family_data.search_log drop constraint if exists ..., add constraint ...;

create schema if not exists family_data;

-- One search someone made on the site, saved when they pause typing, press Enter or open a result.
-- No IP, browser or person: the family shares one password, and graders' searches aren't saved.
create table if not exists family_data.search_log (
  id           uuid primary key default gen_random_uuid(),
  -- 100 = the cap in search.js logSearch() and the Worker's searchEntry()
  query        text not null check (length(query) between 1 and 100 and query !~ '[[:cntrl:]]'),
  result_count smallint not null check (result_count between 0 and 1000),
  -- up to 5 slugs, in the order shown
  top_results  text[] not null default '{}'
               check (cardinality(top_results) <= 5
                      and array_to_string(top_results, ' ') ~ '^([a-z0-9]+(-[a-z0-9]+)*( [a-z0-9]+(-[a-z0-9]+)*)*)?$'),
  clicked_slug text check (clicked_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),  -- a slug, not a link: logs outlive renamed recipes
  event        text not null check (event in ('pause', 'enter', 'click')),
  created_at   timestamptz not null default now()
);
create index if not exists search_log_created_at on family_data.search_log (created_at);

-- Searches turned away by the daily cap, so the report can say if it was ever reached.
create table if not exists family_data.search_log_dropped (
  day     date primary key,
  dropped int not null
);

-- At most 500 saved searches a day, whatever the Worker does: past that, rows are counted and dropped.
-- SECURITY DEFINER because the Worker may add rows but not read them, and the cap has to count them.
create or replace function family_data.search_log_cap() returns trigger
language plpgsql security definer set search_path = pg_catalog, family_data as $$
begin
  if (select count(*) from family_data.search_log where created_at >= date_trunc('day', now())) >= 500 then
    insert into family_data.search_log_dropped (day, dropped) values (current_date, 1)
      on conflict (day) do update set dropped = family_data.search_log_dropped.dropped + 1;
    return null;
  end if;
  return new;
end $$;
create or replace trigger search_log_cap before insert on family_data.search_log
  for each row execute function family_data.search_log_cap();

-- What the daily keep-alive reports (searches saved in the last 7 days, and the latest), without
-- letting the Worker read the searches themselves.
create or replace function family_data.search_log_activity()
returns table (last_7_days bigint, latest timestamptz)
language sql stable security definer set search_path = pg_catalog, family_data as $$
  select count(*) filter (where created_at > now() - interval '7 days'), max(created_at) from family_data.search_log
$$;

-- ---------- Part 2: cookbook (dropped and rebuilt) ----------

-- Family uploads still live in cookbook.photo until they move to family_data; never drop them.
do $$ begin
  if to_regclass('cookbook.photo') is not null then
    if exists (select from cookbook.photo where uploaded_by_role <> 'owner') then
      raise exception 'cookbook.photo has family uploads; move them to family_data before rebuilding';
    end if;
  end if;
end $$;

drop schema if exists cookbook cascade;
create schema cookbook;
set local search_path = cookbook;

-- Which site build the loaded recipes belong to (one row). The Worker serves database data only
-- when this matches the deployed bundle, so a visitor never sees recipes from one version with
-- images or tabs from another.
create table load_state (
  id            boolean primary key default true check (id),
  build_version text not null,
  loaded_at     timestamptz not null default now()
);

-- One binder tab. sort_order is the order of the tabs on the site.
create table category (
  id         smallint generated always as identity primary key,
  name       text not null unique,
  sort_order smallint not null
);

-- A group of tags on the home page (Dish type, Heritage, ...), in the order the page shows them.
create table facet (
  id         smallint generated always as identity primary key,
  name       text not null unique,
  sort_order smallint not null
);

-- The fixed tag vocabulary (the content repo's docs/tag-vocabulary.md).
create table tag (
  id         int generated always as identity primary key,
  name       text not null unique,
  facet_id   smallint not null references facet,
  sort_order smallint not null             -- order within its facet
);
create index on tag (facet_id);

create table recipe (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  former_slugs   text[] not null default '{}',  -- old slugs: a renamed recipe keeps its row and photos, and the search report counts old slugs as the new one
  title          text not null,
  subtitle       text,
  category_id    smallint not null references category,
  -- the card's time slots; the parts don't overlap, so they add up to the total.
  -- Each slot's note is what it's for ("baking", "chilling").
  prep_minutes   int check (prep_minutes > 0),
  prep_note      text,
  cook_minutes   int check (cook_minutes > 0),
  cook_note      text,
  wait_minutes   int check (wait_minutes > 0),
  wait_note      text,
  wait_overnight boolean not null default false,
  makes          text,                       -- "about 2½ cups"
  notes          text[] not null default '{}',  -- Mother's notes, one paragraph each
  content_hash   text not null,              -- SHA-256 of the recipe's JSON; updated_at moves only when it changes
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index on recipe (category_id);

-- Ingredients and steps are rows so search can match them and order is kept.
-- group_name is a heading such as "Cinnamon Coating", null for a group with no heading;
-- groups are consecutive runs in position order.
create table recipe_ingredient (
  id         bigint generated always as identity primary key,
  recipe_id  uuid not null references recipe on delete cascade,
  position   smallint not null,
  group_name text,
  quantity   text,                        -- kept as written: "1 medium", "½ tsp"
  item       text not null,
  note       text,
  unique (recipe_id, position)
);

create table recipe_step (
  id        bigint generated always as identity primary key,
  recipe_id uuid not null references recipe on delete cascade,
  position  smallint not null,
  text      text not null,
  note      text,
  unique (recipe_id, position)
);

-- Other names, misspellings and plain descriptions people may search by (never diet or allergy
-- claims: those are tags a person confirms). Kept in each recipe's JSON as "searchTerms".
create table recipe_search_term (
  recipe_id uuid not null references recipe on delete cascade,
  position  smallint not null,
  term      text not null check (length(term) between 1 and 40),  -- 40 = MAX_TERM_LENGTH in tools/build_index.py
  primary key (recipe_id, term),
  unique (recipe_id, position)
);

-- One recipe can run over several original pages ("continued on back").
create table scan_page (
  id          uuid primary key default gen_random_uuid(),
  recipe_id   uuid not null references recipe on delete cascade,
  page_number smallint not null check (page_number > 0),
  object_key  text not null unique,       -- assets/scans/<slug>-p<N>.jpg
  width       int not null,
  height      int not null,
  unique (recipe_id, page_number)
);

create table recipe_tag (
  recipe_id    uuid not null references recipe on delete cascade,
  tag_id       int not null references tag,
  suggested_by text not null default 'person' check (suggested_by in ('person', 'jev')),
  primary key (recipe_id, tag_id)
);
create index on recipe_tag (tag_id);

-- Key photos (from the family album, loaded with the recipes). Family uploads will move to
-- family_data; until then 'family'/'grader' rows here block a rebuild (above).
create table photo (
  id               uuid primary key default gen_random_uuid(),
  recipe_id        uuid not null references recipe,
  uploaded_by_role text not null check (uploaded_by_role in ('owner', 'family', 'grader')),
  object_key       text not null unique,
  sha256           text not null unique,  -- the same picture can't be uploaded twice
  is_key           boolean not null default false,
  alt              text,
  caption          text,
  deleted_at       timestamptz,           -- hidden, restorable for 30 days
  created_at       timestamptz not null default now()
);
-- one key photo per recipe, without a recipe <-> photo foreign-key cycle
create unique index one_key_photo on photo (recipe_id) where is_key;
create index on photo (recipe_id) where deleted_at is null;

-- ---------- Permissions (deny by default) ----------

-- The Worker's role starts without a login. To give it one, run tools/set_worker_password.py
-- (only a hash leaves the Mac) and keep the password only in the Hyperdrive config.
do $$ begin
  if not exists (select from pg_roles where rolname = 'cookbook_worker') then
    create role cookbook_worker nologin;
  end if;
end $$;

-- Nobody but the owner by default; Supabase's API roles get nothing even if the Data API is turned on.
do $$ declare r text; begin
  foreach r in array array['public', 'anon', 'authenticated', 'service_role', 'cookbook_worker'] loop
    if r = 'public' or exists (select from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema cookbook, family_data from %s', r);
      execute format('revoke all on all functions in schema family_data from %s', r);
      execute format('revoke all on schema cookbook, family_data from %s', r);
    end if;
  end loop;
end $$;

-- What the Worker may do, all of it:
grant usage on schema cookbook, family_data to cookbook_worker;
grant select on cookbook.load_state, cookbook.category, cookbook.facet, cookbook.tag, cookbook.recipe,
  cookbook.recipe_ingredient, cookbook.recipe_step, cookbook.recipe_search_term, cookbook.scan_page,
  cookbook.recipe_tag, cookbook.photo to cookbook_worker;          -- read the recipes
grant insert on family_data.search_log to cookbook_worker;          -- add a search, never read one
grant execute on function family_data.search_log_activity() to cookbook_worker;  -- the keep-alive's count

-- Row-level security on every table, with a policy only where a grant above allows access.
do $$ declare t record; begin
  for t in select schemaname, tablename from pg_tables where schemaname in ('cookbook', 'family_data') loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
    if t.schemaname = 'cookbook' then
      execute format('create policy worker_reads on cookbook.%I for select to cookbook_worker using (true)', t.tablename);
    end if;
  end loop;
end $$;
drop policy if exists worker_adds on family_data.search_log;
create policy worker_adds on family_data.search_log for insert to cookbook_worker with check (true);

-- The check: every privilege any role other than the owner holds on a table, view or sequence in
-- these schemas must be one of the grants listed above; a new table, a default privilege or a stray
-- grant stops the run here. (Functions and schema usage aren't checked: the revoke loop above resets
-- them on every run.)
-- (Read from the catalog's ACLs: information_schema hides grants made by other roles, such as
-- Supabase's admin role, which are exactly the ones this check is for.)
do $$ declare unexpected text; begin
  select string_agg(format('%s %s on %s.%s', coalesce(r.rolname, 'PUBLIC'), a.privilege_type, n.nspname, c.relname), '; ')
    into unexpected
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  left join pg_roles r on r.oid = a.grantee
  where n.nspname in ('cookbook', 'family_data') and c.relkind in ('r', 'p', 'v', 'm', 'S')
    and a.grantee <> c.relowner
    and not (r.rolname = 'cookbook_worker' and a.privilege_type = 'SELECT' and n.nspname = 'cookbook' and c.relkind = 'r')
    and not (r.rolname = 'cookbook_worker' and a.privilege_type = 'INSERT' and n.nspname = 'family_data' and c.relname = 'search_log');
  if unexpected is not null then
    raise exception 'Access not listed in schema.sql: %', unexpected;
  end if;
  if exists (select from pg_tables where schemaname in ('cookbook', 'family_data') and not rowsecurity) then
    raise exception 'A table is missing row-level security';
  end if;
end $$;

commit;
