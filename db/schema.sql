-- Family recipe binder: the database behind the site (docs/images/erd-v2.png).
--
-- Everything lives in its own "cookbook" schema. Supabase's Data API only exposes the schemas
-- listed in its settings (public by default), so the browser has no way in; the Worker is the
-- only client, connecting as cookbook_worker. Run as the database owner:
--
--   psql "$DATABASE_URL" -f db/schema.sql      (safe to re-run: it drops and rebuilds the schema)
--   python tools/load_db.py                     (loads the recipes from the private content repo)
--
-- Not built yet: recipe_embedding ("Ask the cookbook" is deferred until an embedding service is
-- chosen) and the upload columns' rules (they arrive with the R2 uploads).

drop schema if exists cookbook cascade;
create schema cookbook;
set search_path = cookbook;

-- One binder tab. sort_order is the order of the tabs on the site.
create table category (
  id         smallint generated always as identity primary key,
  name       text not null unique,
  sort_order smallint not null
);

-- The fixed tag vocabulary; facet is its group on the home page (Dish type, Heritage, ...).
create table tag (
  id         int generated always as identity primary key,
  name       text not null unique,
  facet      text not null,
  sort_order smallint not null
);

create table recipe (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title        text not null,
  subtitle     text,
  category_id  smallint not null references category,
  -- the time slots shown on the card; the parts don't overlap, so they add up to the total
  prep_minutes int check (prep_minutes > 0),
  cook_minutes int check (cook_minutes > 0),
  wait_minutes int check (wait_minutes > 0),
  wait_note    text,                      -- "overnight, for chilling"
  makes        text,                      -- "about 2½ cups"
  notes        text[] not null default '{}',  -- Mother's notes, one paragraph each
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on recipe (category_id);

-- Ingredients and steps are rows so search can match them and order is kept.
-- group_name is a heading such as "Cinnamon Coating"; null for the main list.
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

-- Key photos (from the family album) and, later, family uploads.
create table photo (
  id               uuid primary key default gen_random_uuid(),
  recipe_id        uuid not null references recipe on delete cascade,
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
-- Row-level security is on everywhere, so a role without a policy sees no rows at all.
do $$ begin
  if not exists (select from pg_roles where rolname = 'cookbook_worker') then
    create role cookbook_worker nologin;  -- the owner gives it a login and password by hand
  end if;
end $$;
grant usage on schema cookbook to cookbook_worker;
grant select on all tables in schema cookbook to cookbook_worker;
do $$ declare t text; begin
  foreach t in array array['category','tag','recipe','recipe_ingredient','recipe_step','scan_page','recipe_tag','photo'] loop
    execute format('alter table cookbook.%I enable row level security', t);
    execute format('create policy worker_reads on cookbook.%I for select to cookbook_worker using (true)', t);
  end loop;
end $$;
