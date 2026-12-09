-- ============================================================================
-- UNDE FARM — COMPLETE SUPABASE POSTGRESQL SCHEMA, ATOMIC RPC, RLS & SEED
-- Compatible with Next.js API routes & Supabase upsert(onConflict: "migration_fingerprint")
-- Safe to run on an existing project without deleting existing records.
-- ============================================================================

-- Enable UUID & cryptographic helpers
create extension if not exists pgcrypto;

-- ============================================================================
-- 1. SHARED CANONICAL NORMALIZATION FUNCTIONS
--    Matches TypeScript helpers in src/lib/enquiry-utils.ts identically.
-- ============================================================================
create or replace function public.normalize_phone(p_phone text)
returns text
language sql
immutable
set search_path = public, pg_catalog
as $$
  select coalesce(
    nullif(regexp_replace(trim(coalesce(p_phone, '')), '[^0-9]+', '', 'g'), ''),
    lower(trim(coalesce(p_phone, '')))
  );
$$;

create or replace function public.normalize_message_hash(p_message text)
returns text
language sql
immutable
set search_path = public, pg_catalog
as $$
  select md5(
    lower(
      btrim(
        regexp_replace(
          coalesce(p_message, ''),
          '[' || ' ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || ']+',
          ' ',
          'g'
        ),
        ' '
      )
    )
  );
$$;

-- ============================================================================
-- 2. PRODUCTS TABLE, TRIGGER & COLLISION-SAFE UNIQUE NAME INDEX
-- ============================================================================
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text not null check (char_length(trim(description)) between 1 and 1000),
  price numeric(10, 2) not null check (price >= 0),
  unit text not null default 'per kg' check (char_length(trim(unit)) between 1 and 40),
  stock integer not null default 0 check (stock >= 0),
  stock_unit text not null default 'kg' check (char_length(trim(stock_unit)) between 1 and 40),
  image text not null default '/sitafal_product.png',
  badge text,
  is_available boolean not null default true,
  features text[] not null default '{}',
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure columns exist if public.products was created previously
alter table public.products
  add column if not exists sort_order integer not null default 100,
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
before update on public.products
for each row
execute function public.set_updated_at();

create index if not exists idx_products_sort_created
  on public.products (sort_order asc, created_at asc);

-- Collision-safe disambiguation of any pre-existing duplicate product names
-- before creating the unique index (preserves every existing row and its data).
do $$
declare
  dup record;
  v_base text;
  v_suffix text;
  v_candidate text;
  v_counter integer;
begin
  for dup in
    select id, name, rn
    from (
      select
        id,
        name,
        row_number() over (
          partition by lower(trim(name))
          order by sort_order asc, created_at asc, id asc
        ) as rn
      from public.products
    ) ranked
    where rn > 1
  loop
    v_base := trim(dup.name);
    v_counter := dup.rn;

    loop
      v_suffix := ' (copy ' || v_counter || ')';
      v_candidate := left(v_base, 120 - char_length(v_suffix)) || v_suffix;

      exit when not exists (
        select 1
        from public.products p
        where lower(trim(p.name)) = lower(trim(v_candidate))
          and p.id <> dup.id
      );

      v_counter := v_counter + 1;
    end loop;

    update public.products
    set name = v_candidate
    where id = dup.id;

    raise notice 'Disambiguated duplicate product id=% name="%" -> "%"', dup.id, dup.name, v_candidate;
  end loop;
end;
$$;

create unique index if not exists idx_products_unique_name
  on public.products (lower(trim(name)));

-- ============================================================================
-- 3. ENQUIRIES TABLE, BACKFILL & INDEXES
-- ============================================================================
create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  phone text not null check (char_length(trim(phone)) between 7 and 30),
  email text check (email is null or char_length(email) <= 254),
  message text not null check (char_length(trim(message)) between 5 and 2000),
  type text not null default 'general' check (type in ('general', 'wholesale', 'order')),
  status text not null default 'new' check (status in ('new', 'read', 'replied')),
  normalized_phone text,
  message_hash text,
  migration_fingerprint text,
  created_at timestamptz not null default now()
);

-- Ensure deduplication & migration columns exist if public.enquiries already existed
alter table public.enquiries
  add column if not exists normalized_phone text,
  add column if not exists message_hash text,
  add column if not exists migration_fingerprint text;

-- Backfill existing enquiry rows safely without modifying user-visible data
update public.enquiries
set
  normalized_phone = coalesce(normalized_phone, public.normalize_phone(phone)),
  message_hash = coalesce(message_hash, public.normalize_message_hash(message))
where normalized_phone is null
   or message_hash is null;

create index if not exists idx_enquiries_created_desc
  on public.enquiries (created_at desc);

create index if not exists idx_enquiries_status
  on public.enquiries (status);

create index if not exists idx_enquiries_spam_lookup
  on public.enquiries (normalized_phone, message_hash, created_at desc);

-- Regular UNIQUE index (NOT partial) for PostgREST/Supabase upsert compatibility
-- with onConflict: "migration_fingerprint". Multiple NULL values remain allowed
-- in PostgreSQL so live customer enquiries (migration_fingerprint IS NULL) are unaffected.
drop index if exists public.idx_enquiries_migration_fingerprint;
create unique index idx_enquiries_migration_fingerprint
  on public.enquiries (migration_fingerprint);

-- ============================================================================
-- 4. ATOMIC 5-MINUTE ENQUIRY SUBMISSION & DEDUPLICATION RPC
-- ============================================================================
create or replace function public.submit_enquiry_atomic(
  p_name text,
  p_phone text,
  p_email text,
  p_message text,
  p_type text
)
returns table (
  is_duplicate boolean,
  id uuid,
  name text,
  phone text,
  email text,
  message text,
  type text,
  status text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_clean_name text := trim(coalesce(p_name, ''));
  v_clean_phone text := trim(coalesce(p_phone, ''));
  v_clean_email text := nullif(trim(coalesce(p_email, '')), '');
  v_clean_message text := trim(coalesce(p_message, ''));
  v_clean_type text := coalesce(nullif(trim(p_type), ''), 'general');
  v_norm_phone text := public.normalize_phone(v_clean_phone);
  v_msg_hash text := public.normalize_message_hash(v_clean_message);
  v_now timestamptz;
  v_inserted public.enquiries%rowtype;
begin
  -- Serialize concurrent submissions sharing the same normalized phone + message hash
  perform pg_advisory_xact_lock(hashtext(v_norm_phone), hashtext(v_msg_hash));

  -- Capture wall-clock timestamp AFTER lock acquisition to avoid stale tx start time
  v_now := clock_timestamp();

  -- Check 5-minute sliding window inside the locked transaction
  if exists (
    select 1
    from public.enquiries e
    where e.normalized_phone = v_norm_phone
      and e.message_hash = v_msg_hash
      and e.created_at >= (v_now - interval '5 minutes')
  ) then
    return query
    select
      true,
      null::uuid,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::timestamptz;
    return;
  end if;

  insert into public.enquiries (
    name,
    phone,
    email,
    message,
    type,
    status,
    normalized_phone,
    message_hash,
    migration_fingerprint,
    created_at
  )
  values (
    v_clean_name,
    v_clean_phone,
    v_clean_email,
    v_clean_message,
    v_clean_type,
    'new',
    v_norm_phone,
    v_msg_hash,
    null,
    v_now
  )
  returning * into v_inserted;

  return query
  select
    false,
    v_inserted.id,
    v_inserted.name,
    v_inserted.phone,
    v_inserted.email,
    v_inserted.message,
    v_inserted.type,
    v_inserted.status,
    v_inserted.created_at;
end;
$$;

-- ============================================================================
-- 5. STRICT ROW LEVEL SECURITY & LEAST-PRIVILEGE PERMISSIONS
-- ============================================================================
alter table public.products enable row level security;
alter table public.enquiries enable row level security;

-- Drop any legacy public policies
drop policy if exists "Public read products" on public.products;

-- Revoke all table privileges from PUBLIC, anon, and authenticated
revoke all on public.products from public, anon, authenticated;
revoke all on public.enquiries from public, anon, authenticated;

-- Grant table privileges exclusively to service_role
grant usage on schema public to service_role;
grant all on public.products to service_role;
grant all on public.enquiries to service_role;

-- Restrict function execution exclusively to service_role
revoke all on function public.normalize_phone(text) from public, anon, authenticated;
revoke all on function public.normalize_message_hash(text) from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.submit_enquiry_atomic(text, text, text, text, text)
  from public, anon, authenticated;

grant execute on function public.normalize_phone(text) to service_role;
grant execute on function public.normalize_message_hash(text) to service_role;
grant execute on function public.set_updated_at() to service_role;
grant execute on function public.submit_enquiry_atomic(text, text, text, text, text)
  to service_role;

-- ============================================================================
-- 6. SEED DEFAULT PRODUCTS (INDIVIDUAL PER-PRODUCT CHECK BY NAME)
-- ============================================================================
insert into public.products (
  name, description, price, unit, stock, stock_unit, image, badge, is_available, features, sort_order
)
select
  seed.name,
  seed.description,
  seed.price,
  seed.unit,
  seed.stock,
  seed.stock_unit,
  seed.image,
  seed.badge,
  seed.is_available,
  seed.features,
  seed.sort_order
from (
  values
    (
      'Fresh Sitafal',
      'Naturally grown custard apples from our Karjule Harya farm. Freshly harvested, sweet and aromatic. Perfect for daily consumption.',
      80::numeric,
      'per kg',
      100,
      'kg',
      '/sitafal_product.png',
      'Farm Fresh',
      true,
      array['Freshly Harvested', 'Natural Farming', 'Sweet & Aromatic'],
      1
    ),
    (
      'Premium Sitafal',
      'Handpicked, large-sized premium custard apples. Selected for their size, sweetness and perfect ripeness. Ideal for gifting.',
      120::numeric,
      'per kg',
      50,
      'kg',
      '/sitafal_hero.png',
      'Best Seller',
      true,
      array['Handpicked Selection', 'Large Size', 'Gift Ready'],
      2
    ),
    (
      'Selected Quality Sitafal',
      'Carefully selected Sitafal with consistent quality. Each fruit is checked for ripeness and sweetness before packing.',
      100::numeric,
      'per kg',
      75,
      'kg',
      '/sitafal_product.png',
      'Quality Pick',
      true,
      array['Quality Checked', 'Consistent Sweetness', 'Family Pack'],
      3
    ),
    (
      'Wholesale Sitafal',
      'Bulk orders for retailers, juice shops and businesses. Fresh farm-to-market Sitafal at wholesale rates. Minimum order applies.',
      60::numeric,
      'per kg',
      500,
      'kg',
      '/sitafal_packaging.png',
      'Wholesale',
      true,
      array['Bulk Pricing', 'Direct from Farm', 'Retailer Friendly'],
      4
    )
) as seed(name, description, price, unit, stock, stock_unit, image, badge, is_available, features, sort_order)
where not exists (
  select 1
  from public.products p
  where lower(trim(p.name)) = lower(trim(seed.name))
);

