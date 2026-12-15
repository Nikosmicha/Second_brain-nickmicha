-- metrima: σχήμα βάσης (όπως εφαρμόστηκε στο project "metrima" στο Supabase).
-- Κάθε χρήστης βλέπει και αλλάζει μόνο τα business στα οποία είναι μέλος (Row Level Security).

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.business_members (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','editor')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index business_members_user_idx on public.business_members(user_id);

-- Τα δεδομένα κάθε business ως έγγραφα JSON: cfg, biz, buy-YYYY, inc-YYYY-MM, exp-YYYY-MM
create table public.docs (
  business_id uuid not null references public.businesses(id) on delete cascade,
  key text not null check (char_length(key) between 1 and 64),
  data jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (business_id, key)
);

-- Μετρητής κλήσεων AI ανά χρήστη και ημέρα (γράφει μόνο η edge function με service role)
create table public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  n int not null default 0,
  primary key (user_id, day)
);

create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.is_member(bid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.business_members m where m.business_id = bid and m.user_id = auth.uid());
$$;
revoke all on function private.is_member(uuid) from public, anon;
grant execute on function private.is_member(uuid) to authenticated;

create or replace function private.add_owner_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.business_members(business_id, user_id, role) values (new.id, new.owner, 'owner') on conflict do nothing;
  return new;
end $$;
revoke all on function private.add_owner_member() from public, anon, authenticated;
create trigger businesses_add_owner after insert on public.businesses for each row execute function private.add_owner_member();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); new.updated_by = auth.uid(); return new; end $$;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
create trigger docs_touch before update on public.docs for each row execute function public.touch_updated_at();

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.docs enable row level security;
alter table public.ai_usage enable row level security;

create policy "members read business" on public.businesses for select to authenticated using (owner = (select auth.uid()) or private.is_member(id));
create policy "create own business" on public.businesses for insert to authenticated with check (owner = auth.uid());
create policy "owner updates business" on public.businesses for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "owner deletes business" on public.businesses for delete to authenticated using (owner = auth.uid());
create policy "members see members" on public.business_members for select to authenticated using (private.is_member(business_id));
create policy "members read docs" on public.docs for select to authenticated using (private.is_member(business_id));
create policy "members insert docs" on public.docs for insert to authenticated with check (private.is_member(business_id));
create policy "members update docs" on public.docs for update to authenticated using (private.is_member(business_id)) with check (private.is_member(business_id));
create policy "members delete docs" on public.docs for delete to authenticated using (private.is_member(business_id));
create policy "users see own usage" on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.businesses, public.docs to authenticated;
grant select on public.business_members, public.ai_usage to authenticated;
