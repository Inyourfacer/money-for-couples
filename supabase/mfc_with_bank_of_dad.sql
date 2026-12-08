-- Money for Couples study guide: saved answers, synced between the two parents.
--
-- OPTION A: shares Bank of Dad's Supabase project and parent logins. Needs Bank of
-- Dad's tables to exist first. Use this file OR mfc_standalone.sql, never both.
--
-- Lives in the same Supabase project as Bank of Dad without touching it:
--   * every table and function here starts with mfc_
--   * it never changes a Bank of Dad table; it only reads public.members to
--     learn which two logins are the parents of a family
--   * kids' tablet logins ("device" role) can't read or write any of it
-- Run once in the SQL Editor. Running it again fails harmlessly ("already exists").

create table public.mfc_docs (
  family_id uuid not null references public.families(id) on delete cascade,
  -- 'a' and 'b' hold each partner's own answers; 's-<exercise>' holds a shared exercise
  key text not null check (key ~ '^(a|b|s-[A-Za-z0-9_-]{1,40})$'),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 500000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (family_id, key)
);

-- Which parent is orange (a) and which is blue (b). Claimed on first sign-in.
create table public.mfc_seats (
  family_id uuid not null references public.families(id) on delete cascade,
  seat text not null check (seat in ('a', 'b')),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  primary key (family_id, seat)
);

create function public.mfc_family_id() returns uuid
language sql stable security definer set search_path = public as $$
  select family_id from public.members
  where user_id = auth.uid() and role = 'parent'
  order by family_id limit 1
$$;

alter table public.mfc_docs enable row level security;
alter table public.mfc_seats enable row level security;

create policy "mfc parents read" on public.mfc_docs
  for select to authenticated using (family_id = public.mfc_family_id());
create policy "mfc parents add" on public.mfc_docs
  for insert to authenticated with check (family_id = public.mfc_family_id());
create policy "mfc parents change" on public.mfc_docs
  for update to authenticated
  using (family_id = public.mfc_family_id())
  with check (family_id = public.mfc_family_id());

create policy "mfc parents read" on public.mfc_seats
  for select to authenticated using (family_id = public.mfc_family_id());
-- No write policies on mfc_seats: seats are only claimed through mfc_me().

-- Who am I? Returns {family_id, seat, name, partner}. Claims a free seat the first time.
create function public.mfc_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  fid uuid := public.mfc_family_id();
  s text;
begin
  if fid is null then
    raise exception 'This login isn''t a parent in a Bank of Dad family.' using errcode = 'insufficient_privilege';
  end if;
  select seat into s from public.mfc_seats where user_id = auth.uid();
  if s is null then
    perform pg_advisory_xact_lock(hashtext('mfc_seat:' || fid::text));
    select seat into s from public.mfc_seats where user_id = auth.uid();
    if s is null then
      select x into s from unnest(array['a', 'b']) x
      where not exists (select 1 from public.mfc_seats t where t.family_id = fid and t.seat = x)
      order by x limit 1;
      if s is null then
        raise exception 'Both partner seats are already taken in this family.' using errcode = 'check_violation';
      end if;
      insert into public.mfc_seats (family_id, seat, user_id) values (fid, s, auth.uid());
    end if;
  end if;
  return jsonb_build_object(
    'family_id', fid,
    'seat', s,
    'name', (select display_name from public.members where user_id = auth.uid() and family_id = fid),
    'partner', (select display_name from public.members
                where family_id = fid and role = 'parent' and user_id <> auth.uid()
                order by display_name limit 1)
  );
end;
$$;

revoke execute on function public.mfc_family_id() from public, anon;
revoke execute on function public.mfc_me() from public, anon;
grant execute on function public.mfc_family_id() to authenticated;
grant execute on function public.mfc_me() to authenticated;

-- Live updates between the two devices.
alter publication supabase_realtime add table public.mfc_docs;
