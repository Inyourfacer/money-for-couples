-- Money for Couples study guide: saved answers, synced between two partners.
--
-- STANDALONE version: needs nothing from Bank of Dad. Use this file OR
-- mfc_with_bank_of_dad.sql, never both. Every name starts with mfc_, so it can
-- share a Supabase project with other apps (Bank of Dad included) without clashing.
--
-- Run once in the SQL Editor. Then link your two logins with mfc_add_couple()
-- (see docs/SETUP.md, option B).

-- Which logins belong to which couple.
create table public.mfc_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  family_id uuid not null,
  display_name text not null check (length(trim(display_name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create index mfc_members_family_idx on public.mfc_members (family_id);

create table public.mfc_docs (
  family_id uuid not null,
  -- 'a' and 'b' hold each partner's own answers; 's-<exercise>' holds a shared exercise
  key text not null check (key ~ '^(a|b|s-[A-Za-z0-9_-]{1,40})$'),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 500000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (family_id, key)
);

-- Which partner is orange (a) and which is blue (b). Claimed on first sign-in.
create table public.mfc_seats (
  family_id uuid not null,
  seat text not null check (seat in ('a', 'b')),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  primary key (family_id, seat)
);

create function public.mfc_family_id() returns uuid
language sql stable security definer set search_path = public as $$
  select family_id from public.mfc_members where user_id = auth.uid()
$$;

alter table public.mfc_members enable row level security;
alter table public.mfc_docs enable row level security;
alter table public.mfc_seats enable row level security;

create policy "mfc couple reads" on public.mfc_members
  for select to authenticated using (family_id = public.mfc_family_id());
-- No write policies on mfc_members: only mfc_add_couple() (SQL Editor) adds people.

create policy "mfc couple reads" on public.mfc_docs
  for select to authenticated using (family_id = public.mfc_family_id());
create policy "mfc couple adds" on public.mfc_docs
  for insert to authenticated with check (family_id = public.mfc_family_id());
create policy "mfc couple changes" on public.mfc_docs
  for update to authenticated
  using (family_id = public.mfc_family_id())
  with check (family_id = public.mfc_family_id());

create policy "mfc couple reads" on public.mfc_seats
  for select to authenticated using (family_id = public.mfc_family_id());

-- Who am I? Returns {family_id, seat, name, partner}. Claims a free seat the first time.
create function public.mfc_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  fid uuid := public.mfc_family_id();
  s text;
begin
  if fid is null then
    raise exception 'This login isn''t linked to a couple yet. Run mfc_add_couple() in the SQL Editor.' using errcode = 'insufficient_privilege';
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
        raise exception 'Both partner seats are already taken.' using errcode = 'check_violation';
      end if;
      insert into public.mfc_seats (family_id, seat, user_id) values (fid, s, auth.uid());
    end if;
  end if;
  return jsonb_build_object(
    'family_id', fid,
    'seat', s,
    'name', (select display_name from public.mfc_members where user_id = auth.uid()),
    'partner', (select display_name from public.mfc_members
                where family_id = fid and user_id <> auth.uid()
                order by display_name limit 1)
  );
end;
$$;

-- Link two existing logins as a couple. Run in the SQL Editor, e.g.
--   select public.mfc_add_couple('alex@example.com', 'Alex', 'sam@example.com', 'Sam');
-- The first partner listed becomes orange, the second blue.
create function public.mfc_add_couple(email_a text, name_a text, email_b text, name_b text) returns text
language plpgsql security definer set search_path = public as $$
declare
  fid uuid := gen_random_uuid();
  ua uuid; ub uuid;
begin
  select id into ua from auth.users where lower(email) = lower(trim(email_a));
  select id into ub from auth.users where lower(email) = lower(trim(email_b));
  if ua is null then raise exception 'No login with the email %. Add it under Authentication → Users first.', email_a; end if;
  if ub is null then raise exception 'No login with the email %. Add it under Authentication → Users first.', email_b; end if;
  if ua = ub then raise exception 'The two emails are the same login.'; end if;
  insert into public.mfc_members (user_id, family_id, display_name) values (ua, fid, trim(name_a)), (ub, fid, trim(name_b));
  insert into public.mfc_seats (family_id, seat, user_id) values (fid, 'a', ua), (fid, 'b', ub);
  return 'Linked ' || name_a || ' (orange) and ' || name_b || ' (blue).';
end;
$$;

revoke execute on function public.mfc_family_id() from public, anon;
revoke execute on function public.mfc_me() from public, anon;
revoke execute on function public.mfc_add_couple(text, text, text, text) from public, anon, authenticated;
grant execute on function public.mfc_family_id() to authenticated;
grant execute on function public.mfc_me() to authenticated;

-- Live updates between the two devices.
alter publication supabase_realtime add table public.mfc_docs;
