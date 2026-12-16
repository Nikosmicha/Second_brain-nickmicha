-- Tameio core schema: multi-tenant businesses with Row-Level Security.
-- Every business-owned table carries business_id and is readable only by members of that business.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- Nothing in public is reachable without signing in.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
alter default privileges in schema public revoke execute on functions from public;

-- ------------------------------------------------------------------ types
create type public.member_role as enum ('owner', 'editor', 'viewer');
create type public.legal_form as enum ('individual', 'oe', 'ee', 'ike', 'ae');
create type public.doc_direction as enum ('income', 'expense');
create type public.review_status as enum ('confirmed', 'needs_review', 'ignored');
create type public.data_source as enum ('manual', 'mydata', 'ocr', 'csv', 'demo');

-- ------------------------------------------------------------------ app access (invite gate)
create table public.app_settings (
  key text primary key,
  value jsonb not null
);
insert into public.app_settings (key, value) values ('invite_required', 'true'::jsonb);

create table public.app_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_via text not null check (granted_via in ('invite', 'admin', 'open')),
  invite_code text,
  created_at timestamptz not null default now()
);

create table public.invite_codes (
  code text primary key check (code ~ '^[A-Z0-9-]{6,40}$'),
  note text,
  max_uses integer not null default 1 check (max_uses between 1 and 1000),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;
alter table public.app_users enable row level security;
alter table public.invite_codes enable row level security;

create policy "read own access row" on public.app_users
  for select to authenticated using (user_id = (select auth.uid()));
-- app_settings and invite_codes: no policies, managed by the server with the service key.
revoke all on public.app_settings, public.invite_codes from authenticated;
revoke insert, update, delete on public.app_users from authenticated;

create function private.has_app_access()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select (value)::text = 'false' from public.app_settings where key = 'invite_required'), false)
      or exists (select 1 from public.app_users where user_id = (select auth.uid()));
$$;

create function public.redeem_invite(p_code text)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(p_code));
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if exists (select 1 from public.app_users where user_id = v_uid) then
    return true;
  end if;
  update public.invite_codes
     set uses = uses + 1
   where code = v_code
     and not revoked
     and uses < max_uses
     and (expires_at is null or expires_at > now());
  if not found then
    return false;
  end if;
  insert into public.app_users (user_id, granted_via, invite_code) values (v_uid, 'invite', v_code);
  return true;
end;
$$;

-- ------------------------------------------------------------------ businesses and membership
create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  afm text check (afm ~ '^[0-9]{9}$'),
  legal_form public.legal_form not null,
  is_demo boolean not null default false,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.business_members (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null,
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index business_members_user_idx on public.business_members (user_id);

create function private.role_rank(p_role public.member_role)
returns integer
language sql immutable set search_path = ''
as $$
  select case p_role when 'owner' then 3 when 'editor' then 2 when 'viewer' then 1 end;
$$;

-- Membership check used by every policy. SECURITY DEFINER so it can read business_members
-- without recursing into that table's own policies.
create function private.has_role(p_business uuid, p_min public.member_role)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.business_members m
     where m.business_id = p_business
       and m.user_id = (select auth.uid())
       and private.role_rank(m.role) >= private.role_rank(p_min)
  );
$$;

grant execute on function private.has_role(uuid, public.member_role) to authenticated;
grant execute on function private.role_rank(public.member_role) to authenticated;
grant execute on function private.has_app_access() to authenticated;

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;

create policy "members read business" on public.businesses
  for select to authenticated using ((select private.has_role(id, 'viewer')));
create policy "owners update business" on public.businesses
  for update to authenticated using ((select private.has_role(id, 'owner'))) with check ((select private.has_role(id, 'owner')));
create policy "owners delete business" on public.businesses
  for delete to authenticated using ((select private.has_role(id, 'owner')));
-- No insert policy: businesses are created through create_business().
revoke insert, update on public.businesses from authenticated;
grant update (name, afm, legal_form) on public.businesses to authenticated;

create policy "members read membership" on public.business_members
  for select to authenticated using ((select private.has_role(business_id, 'viewer')));
-- Membership changes only through security-definer functions.
revoke insert, update, delete on public.business_members from authenticated;

-- ------------------------------------------------------------------ tax profiles (versioned)
create table public.tax_profiles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  valid_from date not null,
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (business_id, valid_from)
);
alter table public.tax_profiles enable row level security;
create policy "members read tax profiles" on public.tax_profiles
  for select to authenticated using ((select private.has_role(business_id, 'viewer')));
create policy "owners write tax profiles" on public.tax_profiles
  for all to authenticated using ((select private.has_role(business_id, 'owner'))) with check ((select private.has_role(business_id, 'owner')));

-- ------------------------------------------------------------------ categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  direction public.doc_direction not null,
  name text not null check (char_length(name) between 1 and 80),
  vat_deductible boolean not null default true,
  tax_deductible boolean not null default true,
  sort integer not null default 100,
  created_at timestamptz not null default now(),
  unique (business_id, direction, name),
  unique (business_id, id)
);

-- ------------------------------------------------------------------ documents (invoices, receipts)
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  direction public.doc_direction not null,
  doc_type text not null default 'invoice' check (char_length(doc_type) <= 20),
  series text check (char_length(series) <= 50),
  number text check (char_length(number) <= 50),
  issue_date date not null,
  counterparty_afm text check (counterparty_afm ~ '^[A-Z0-9]{1,20}$'),
  counterparty_name text check (char_length(counterparty_name) <= 200),
  description text check (char_length(description) <= 500),
  net_cents bigint not null,
  vat_cents bigint not null default 0,
  total_cents bigint generated always as (net_cents + vat_cents) stored,
  vat_breakdown jsonb not null default '[]'::jsonb check (jsonb_typeof(vat_breakdown) = 'array'),
  category_id uuid,
  status public.review_status not null default 'needs_review',
  source public.data_source not null default 'manual',
  mark text check (mark ~ '^[0-9]{1,20}$'),
  paid boolean not null default false,
  due_date date,
  file_path text,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, category_id) references public.categories (business_id, id) on delete set null (category_id)
);
create unique index documents_mark_uniq on public.documents (business_id, mark) where mark is not null;
create index documents_business_date_idx on public.documents (business_id, issue_date);
create index documents_review_idx on public.documents (business_id) where status = 'needs_review';

-- ------------------------------------------------------------------ bank
create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  iban_last4 text check (iban_last4 ~ '^[0-9A-Z]{4}$'),
  opening_balance_cents bigint not null default 0,
  opening_date date not null,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  account_id uuid not null,
  booked_on date not null,
  amount_cents bigint not null,
  description text not null default '' check (char_length(description) <= 500),
  counterparty text check (char_length(counterparty) <= 200),
  category_id uuid,
  status public.review_status not null default 'needs_review',
  matched_document_id uuid,
  tax_kind text check (tax_kind in ('vat', 'income_tax', 'social_security')),
  import_hash text not null,
  source public.data_source not null default 'csv',
  created_at timestamptz not null default now(),
  unique (account_id, import_hash),
  unique (business_id, id),
  foreign key (business_id, account_id) references public.bank_accounts (business_id, id) on delete cascade,
  foreign key (business_id, category_id) references public.categories (business_id, id) on delete set null (category_id),
  foreign key (business_id, matched_document_id) references public.documents (business_id, id) on delete set null (matched_document_id)
);
create index bank_tx_business_date_idx on public.bank_transactions (business_id, booked_on);

-- ------------------------------------------------------------------ rules learned from the review queue
create table public.categorization_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  direction public.doc_direction not null,
  match_type text not null check (match_type in ('afm', 'text')),
  pattern text not null check (char_length(pattern) between 2 and 100),
  category_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, direction, match_type, pattern),
  foreign key (business_id, category_id) references public.categories (business_id, id) on delete cascade
);

-- ------------------------------------------------------------------ tax payments the user records
create table public.tax_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('vat', 'income_tax', 'social_security')),
  period_key text not null check (period_key ~ '^(\d{4}-(M\d{2}|Q[1-4])|FY\d{4})$'),
  amount_cents bigint not null check (amount_cents > 0),
  paid_on date not null,
  bank_transaction_id uuid,
  created_at timestamptz not null default now(),
  foreign key (business_id, bank_transaction_id) references public.bank_transactions (business_id, id) on delete set null (bank_transaction_id)
);

-- ------------------------------------------------------------------ AI chat history (private per user)
create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 20000),
  citations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index ai_messages_idx on public.ai_messages (business_id, user_id, created_at);

-- ------------------------------------------------------------------ secrets (server only)
create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  provider text not null check (provider in ('mydata')),
  environment text not null default 'production' check (environment in ('production', 'sandbox')),
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  key_version integer not null,
  status text not null default 'connected' check (status in ('connected', 'error')),
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, provider)
);

create table public.user_secrets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  ai_provider text not null check (ai_provider in ('gemini', 'anthropic')),
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  key_version integer not null,
  updated_at timestamptz not null default now()
);

create table public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  calls integer not null default 0,
  primary key (user_id, day)
);

alter table public.integrations enable row level security;
alter table public.user_secrets enable row level security;
alter table public.ai_usage enable row level security;
-- No policies and no grants: only the server, with the service key, can touch these tables.
revoke all on public.integrations, public.user_secrets, public.ai_usage from authenticated;

create function public.integration_status(p_business uuid)
returns table (provider text, environment text, status text, last_sync_at timestamptz, last_error text)
language sql stable security definer set search_path = ''
as $$
  select i.provider, i.environment, i.status, i.last_sync_at, i.last_error
    from public.integrations i
   where i.business_id = p_business
     and private.has_role(p_business, 'viewer');
$$;

create function public.my_ai_key()
returns text
language sql stable security definer set search_path = ''
as $$
  select ai_provider from public.user_secrets where user_id = (select auth.uid());
$$;

-- ------------------------------------------------------------------ RLS for business-owned tables
do $$
declare
  t text;
begin
  foreach t in array array['categories', 'documents', 'bank_accounts', 'bank_transactions', 'categorization_rules', 'tax_payments']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "members read" on public.%I for select to authenticated using ((select private.has_role(business_id, ''viewer'')))', t);
    execute format(
      'create policy "editors insert" on public.%I for insert to authenticated with check ((select private.has_role(business_id, ''editor'')))', t);
    execute format(
      'create policy "editors update" on public.%I for update to authenticated using ((select private.has_role(business_id, ''editor''))) with check ((select private.has_role(business_id, ''editor'')))', t);
    execute format(
      'create policy "editors delete" on public.%I for delete to authenticated using ((select private.has_role(business_id, ''editor'')))', t);
  end loop;
end;
$$;

alter table public.ai_messages enable row level security;
create policy "own messages read" on public.ai_messages
  for select to authenticated using (user_id = (select auth.uid()) and (select private.has_role(business_id, 'viewer')));
create policy "own messages insert" on public.ai_messages
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.has_role(business_id, 'viewer')));
create policy "own messages delete" on public.ai_messages
  for delete to authenticated using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ housekeeping triggers
create function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger documents_touch before update on public.documents for each row execute function private.touch_updated_at();
create trigger integrations_touch before update on public.integrations for each row execute function private.touch_updated_at();

-- business_id never moves between tenants once a row exists.
create function private.freeze_business_id()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.business_id is distinct from old.business_id then
    raise exception 'business_id cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;
do $$
declare t text;
begin
  foreach t in array array['tax_profiles', 'categories', 'documents', 'bank_accounts', 'bank_transactions', 'categorization_rules', 'tax_payments', 'ai_messages']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function private.freeze_business_id()', t || '_freeze_business', t);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ create a business (with owner, profile, categories)
create function public.create_business(
  p_name text,
  p_afm text,
  p_legal_form public.legal_form,
  p_tax_settings jsonb,
  p_is_demo boolean default false
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not private.has_app_access() then
    raise exception 'no access: invite code required' using errcode = '42501';
  end if;
  if (select count(*) from public.business_members where user_id = v_uid and role = 'owner') >= 20 then
    raise exception 'too many businesses' using errcode = '54000';
  end if;
  if jsonb_typeof(p_tax_settings) is distinct from 'object' then
    raise exception 'tax settings required' using errcode = '22023';
  end if;

  insert into public.businesses (name, afm, legal_form, is_demo, created_by)
  values (trim(p_name), nullif(trim(p_afm), ''), p_legal_form, coalesce(p_is_demo, false), v_uid)
  returning id into v_id;

  insert into public.business_members (business_id, user_id, role) values (v_id, v_uid, 'owner');
  insert into public.tax_profiles (business_id, valid_from, settings, created_by) values (v_id, date '2000-01-01', p_tax_settings, v_uid);

  insert into public.categories (business_id, direction, name, vat_deductible, tax_deductible, sort) values
    (v_id, 'income', 'Πωλήσεις αγαθών', true, true, 10),
    (v_id, 'income', 'Παροχή υπηρεσιών', true, true, 20),
    (v_id, 'income', 'Λοιπά έσοδα', true, true, 90),
    (v_id, 'expense', 'Αγορές εμπορευμάτων & υλικών', true, true, 10),
    (v_id, 'expense', 'Ενοίκιο', true, true, 20),
    (v_id, 'expense', 'Μισθοδοσία & αμοιβές τρίτων', true, true, 30),
    (v_id, 'expense', 'Λογιστικά & νομικά', true, true, 40),
    (v_id, 'expense', 'Ενέργεια & νερό', true, true, 50),
    (v_id, 'expense', 'Τηλεπικοινωνίες', true, true, 60),
    (v_id, 'expense', 'Λογισμικό & συνδρομές', true, true, 70),
    (v_id, 'expense', 'Διαφήμιση & marketing', true, true, 80),
    (v_id, 'expense', 'Μετακινήσεις & καύσιμα', true, true, 90),
    (v_id, 'expense', 'Εξοπλισμός', true, true, 100),
    (v_id, 'expense', 'Τραπεζικά έξοδα', true, true, 110),
    (v_id, 'expense', 'Εστίαση & φιλοξενία', false, true, 120),
    (v_id, 'expense', 'Λοιπά έξοδα', true, true, 190),
    (v_id, 'expense', 'Μη εκπιπτόμενα', false, false, 200);

  return v_id;
end;
$$;

grant execute on function public.create_business(text, text, public.legal_form, jsonb, boolean) to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.integration_status(uuid) to authenticated;
grant execute on function public.my_ai_key() to authenticated;

-- ------------------------------------------------------------------ storage for scanned documents
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

create function private.storage_business(p_name text)
returns uuid
language plpgsql immutable set search_path = ''
as $$
begin
  return (string_to_array(p_name, '/'))[1]::uuid;
exception when others then
  return null;
end;
$$;
grant execute on function private.storage_business(text) to authenticated;

create policy "members read files" on storage.objects
  for select to authenticated using (bucket_id = 'documents' and (select private.has_role(private.storage_business(name), 'viewer')));
create policy "editors upload files" on storage.objects
  for insert to authenticated with check (bucket_id = 'documents' and (select private.has_role(private.storage_business(name), 'editor')));
create policy "editors delete files" on storage.objects
  for delete to authenticated using (bucket_id = 'documents' and (select private.has_role(private.storage_business(name), 'editor')));
