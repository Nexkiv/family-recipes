-- Family recipe binder: the database behind the site (docs/images/erd-v3.png).
--
-- Everything lives in its own "cookbook" schema. Supabase's Data API only exposes the schemas
-- listed in its settings (public by default), so the browser has no way in; the Worker is the
-- only client, connecting as cookbook_worker. Run as the database owner, in the Supabase SQL
-- editor or with psql (all or nothing: it runs as one transaction):
--
--   psql "$DATABASE_URL" -f db/schema.sql      (with sslmode=verify-full for a remote database)
--   python tools/load_db.py                     (loads the recipes from the private content repo)
--
-- DESTRUCTIVE: this drops and rebuilds the whole schema. Everything the loader writes can be
-- rebuilt from the content repo, but uploaded photos can't, so the drop refuses once any exist;
-- later changes to a live database go in migration files instead.
--
-- Not built yet: recipe_embedding ("Ask the cookbook" is deferred until an embedding service is
-- chosen) and the upload rules (they arrive with the R2 uploads).

begin;

do $$ begin
  if to_regclass('cookbook.photo') is not null then
    if exists (select from cookbook.photo where uploaded_by_role <> 'owner') then
      raise exception 'cookbook has uploaded photos; refusing to drop it (write a migration instead)';
    end if;
  end if;
end $$;

drop schema if exists cookbook cascade;
create schema cookbook;
set local search_path = cookbook;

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

-- Key photos and, later, family uploads. 'owner' rows are loaded from the content repo by
-- tools/load_db.py; no site sign-in has that role. No cascade from recipe: removing a recipe
-- that still has uploads fails instead of silently deleting them.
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

-- The Worker's role: read everything, nothing else for now (uploads will add photo writes).
-- It starts without a login. To give it one, run `alter role cookbook_worker login;` and then
-- `\password cookbook_worker` in psql (which sends only a hash), and keep that password only
-- as the Worker's secret.
do $$ begin
  if not exists (select from pg_roles where rolname = 'cookbook_worker') then
    create role cookbook_worker nologin;
  end if;
end $$;
grant usage on schema cookbook to cookbook_worker;
grant select on all tables in schema cookbook to cookbook_worker;

-- Row-level security on every table in the schema: apart from the owner and roles that bypass
-- RLS (such as Supabase's service_role), a role without a policy sees no rows.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'cookbook' loop
    execute format('alter table cookbook.%I enable row level security', t);
    execute format('create policy worker_reads on cookbook.%I for select to cookbook_worker using (true)', t);
  end loop;
end $$;

commit;
