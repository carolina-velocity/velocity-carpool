-- Velocity Carpool: database, privacy rules and helper functions
-- Run once in the Supabase SQL editor of a new project.
--
-- Privacy model
--   * A parent signs in with an email link (Supabase Auth). Nothing is visible until they join a team with that team's join code.
--   * Families see other families only on teams they have joined, and only: family name, town, ZIP prefix, drive/ride needs, nights.
--   * Email and phone are shown only to families they are connected with (both accepted) or share a carpool with.
--   * Carpool rides and chat are visible only to that carpool's members.
--   * Club admins (rows in public.admins) manage teams, join codes and the practice schedule.

create extension if not exists pgcrypto;

-- ---------- tables ----------
create table public.admins (
  email text primary key
);

create table public.teams (
  id text primary key,                         -- e.g. U14BoysMLSNext (same ids as the Spring Practice Board)
  name text not null,
  coach text,
  join_code text not null unique default upper(substr(encode(gen_random_bytes(4),'hex'),1,6)),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.families (
  id uuid primary key references auth.users(id) on delete cascade,
  family_name text not null check (char_length(family_name) between 2 and 40),
  town text not null check (char_length(town) between 2 and 40),
  zip text check (zip ~ '^[0-9]{5}$'),
  can_drive boolean not null default false,
  needs_ride boolean not null default true,
  seats smallint not null default 0 check (seats between 0 and 7),
  nights text[] not null default '{}',          -- e.g. {Mon,Wed}
  note text check (char_length(note) <= 160),
  phone text check (phone is null or phone ~ '^[0-9 ()+.-]{7,20}$'),
  street text check (char_length(street) <= 80),  -- home address: shown only to families in the same carpool
  city text check (char_length(city) <= 40),
  lat numeric(5,2),  -- approximate home location (about 1 km), used only to estimate distances; never shown to others
  lng numeric(5,2),
  max_detour_min smallint not null default 15 check (max_detour_min between 0 and 60),  -- how far out of their way a driver will go
  agreed_at timestamptz not null,               -- agreed rides are between families; the club does not arrange, screen or insure drivers
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.family_teams (
  family_id uuid references public.families(id) on delete cascade,
  team_id text references public.teams(id) on delete cascade,
  player_first_name text check (char_length(player_first_name) <= 30),
  joined_at timestamptz not null default now(),
  primary key (family_id, team_id)
);

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  from_family uuid not null references public.families(id) on delete cascade,
  to_family uuid not null references public.families(id) on delete cascade,
  team_id text not null references public.teams(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  message text check (char_length(message) <= 160),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (from_family, to_family, team_id),
  check (from_family <> to_family)
);

create table public.carpools (
  id uuid primary key default gen_random_uuid(),
  team_id text not null references public.teams(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 40),
  created_by uuid not null references public.families(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.carpool_members (
  carpool_id uuid references public.carpools(id) on delete cascade,
  family_id uuid references public.families(id) on delete cascade,
  joined_at timestamptz not null default now(),
  pickup_pref text check (pickup_pref in ('pickup','dropoff','meet')),  -- driver picks up at home / we drop off at the driver's home / meet at a spot
  meet_spot text check (char_length(meet_spot) <= 120),
  primary key (carpool_id, family_id)
);

-- "plus ones": a member family's other player (sibling on another team) riding along when their practices line up
create table public.carpool_riders (
  carpool_id uuid references public.carpools(id) on delete cascade,
  family_id uuid references public.families(id) on delete cascade,
  team_id text references public.teams(id) on delete cascade,
  player_first_name text check (char_length(player_first_name) <= 30),
  added_at timestamptz not null default now(),
  primary key (carpool_id, family_id, team_id)
);

-- practice and game parks (admin-maintained); used for driving-distance estimates and driver routes
create table public.parks (
  key text primary key,          -- field name without its number, lower case, e.g. 'middle creek'
  name text not null,
  address text not null,
  lat numeric(8,5),
  lng numeric(8,5)
);

-- practice / game sessions per team (imported by an admin from the Spring Practice Board "Copy season for Sheets")
create table public.sessions (
  id bigint generated always as identity primary key,
  team_id text not null references public.teams(id) on delete cascade,
  starts_on date not null,
  time_label text not null,                     -- e.g. 5:30–6:45
  field text not null,                          -- e.g. Yeargan Park 2
  site text,                                    -- e.g. Yeargan Park, Garner
  kind text not null default 'Practice' check (kind in ('Practice','Game')),
  unique (team_id, starts_on, time_label, field)
);

-- driver rotation: who drives which session for a carpool
create table public.rides (
  id uuid primary key default gen_random_uuid(),
  carpool_id uuid not null references public.carpools(id) on delete cascade,
  session_id bigint not null references public.sessions(id) on delete cascade,
  leg text not null default 'both' check (leg in ('to','from','both')),
  driver uuid references public.families(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (carpool_id, session_id, leg)
);

create table public.messages (
  id bigint generated always as identity primary key,
  carpool_id uuid not null references public.carpools(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create index on public.family_teams(team_id);
create index on public.sessions(team_id, starts_on);
create index on public.messages(carpool_id, created_at);
create index on public.rides(carpool_id);

-- ---------- helper functions (security definer so policies don't recurse) ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins a join auth.users u on lower(u.email) = lower(a.email) where u.id = auth.uid());
$$;

create or replace function public.my_team_ids() returns setof text
language sql stable security definer set search_path = public as $$
  select team_id from family_teams where family_id = auth.uid();
$$;

create or replace function public.shares_team(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_teams a join family_teams b on a.team_id = b.team_id
                 where a.family_id = auth.uid() and b.family_id = other);
$$;

create or replace function public.is_member(cp uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from carpool_members where carpool_id = cp and family_id = auth.uid());
$$;

create or replace function public.is_connected(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from connections where status = 'accepted'
                 and ((from_family = auth.uid() and to_family = other) or (to_family = auth.uid() and from_family = other)))
      or exists (select 1 from carpool_members a join carpool_members b on a.carpool_id = b.carpool_id
                 where a.family_id = auth.uid() and b.family_id = other);
$$;

-- ---------- row level security ----------
alter table public.admins          enable row level security;
alter table public.teams           enable row level security;
alter table public.families        enable row level security;
alter table public.family_teams    enable row level security;
alter table public.connections     enable row level security;
alter table public.carpools        enable row level security;
alter table public.carpool_members enable row level security;
alter table public.sessions        enable row level security;
alter table public.rides           enable row level security;
alter table public.messages        enable row level security;
alter table public.carpool_riders  enable row level security;
alter table public.parks           enable row level security;

create policy parks_read on public.parks for select using (auth.uid() is not null);
create policy parks_admin on public.parks for all using (public.is_admin()) with check (public.is_admin());

-- admins: only admins can see the list
create policy admins_read on public.admins for select using (public.is_admin());

-- teams: members see their own teams (join codes are hidden from non-admins by the my_teams view); admins manage
create policy teams_member_read on public.teams for select using (id in (select public.my_team_ids()) or public.is_admin());
create policy teams_admin_write on public.teams for all using (public.is_admin()) with check (public.is_admin());

-- families: you manage your own row; the raw table (with phone) is readable only by yourself and admins.
-- Other families are read through the family_directory view / contact function below.
create policy families_self on public.families for all using (id = auth.uid()) with check (id = auth.uid());
create policy families_admin_read on public.families for select using (public.is_admin());
create policy families_admin_delete on public.families for delete using (public.is_admin());

-- family_teams: you see memberships on teams you belong to; join only through join_team(); leave your own
create policy ft_read on public.family_teams for select using (team_id in (select public.my_team_ids()) or public.is_admin());
create policy ft_leave on public.family_teams for delete using (family_id = auth.uid() or public.is_admin());
create policy ft_update_self on public.family_teams for update using (family_id = auth.uid()) with check (family_id = auth.uid());

-- connections: the two families involved can see it; sender creates (same team only); recipient answers
create policy conn_read on public.connections for select using (auth.uid() in (from_family, to_family) or public.is_admin());
create policy conn_create on public.connections for insert with check (
  from_family = auth.uid() and status = 'pending'
  and team_id in (select public.my_team_ids())
  and exists (select 1 from family_teams where family_id = to_family and team_id = connections.team_id));
create policy conn_answer on public.connections for update using (to_family = auth.uid()) with check (to_family = auth.uid() and status in ('accepted','declined'));
create policy conn_cancel on public.connections for delete using (from_family = auth.uid());

-- carpools: members (and admins) can see; any team member can create one on their team; creator can rename/delete
create policy cp_read on public.carpools for select using (public.is_member(id) or public.is_admin());
create policy cp_create on public.carpools for insert with check (created_by = auth.uid() and team_id in (select public.my_team_ids()));
create policy cp_owner on public.carpools for update using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy cp_delete on public.carpools for delete using (created_by = auth.uid() or public.is_admin());

-- carpool members: members see each other; a member may add a family they are connected with on the carpool's team; anyone may leave
create policy cpm_read on public.carpool_members for select using (public.is_member(carpool_id) or public.is_admin());
create policy cpm_add on public.carpool_members for insert with check (
  (family_id = auth.uid() and exists (select 1 from carpools c where c.id = carpool_id and c.created_by = auth.uid()))
  or (public.is_member(carpool_id) and public.is_connected(family_id)
      and exists (select 1 from carpools c join family_teams ft on ft.team_id = c.team_id
                  where c.id = carpool_id and ft.family_id = carpool_members.family_id)));
create policy cpm_leave on public.carpool_members for delete using (family_id = auth.uid() or public.is_admin());
create policy cpm_self_update on public.carpool_members for update using (family_id = auth.uid()) with check (family_id = auth.uid());

-- plus ones: carpool members see them; a member adds or removes only their own family's other players
create policy cpr_read on public.carpool_riders for select using (public.is_member(carpool_id) or public.is_admin());
create policy cpr_add on public.carpool_riders for insert with check (
  family_id = auth.uid() and public.is_member(carpool_id) and team_id in (select public.my_team_ids())
  and not exists (select 1 from carpools c where c.id = carpool_id and c.team_id = carpool_riders.team_id));
create policy cpr_remove on public.carpool_riders for delete using (family_id = auth.uid() or public.is_admin());

-- sessions: team members read their team's schedule; admins import
create policy sess_read on public.sessions for select using (team_id in (select public.my_team_ids()) or public.is_admin());
create policy sess_admin on public.sessions for all using (public.is_admin()) with check (public.is_admin());

-- rides: carpool members read and fill in the rotation; the driver must be a member
create policy rides_read on public.rides for select using (public.is_member(carpool_id) or public.is_admin());
create policy rides_write on public.rides for all using (public.is_member(carpool_id)) with check (
  public.is_member(carpool_id)
  and (driver is null or exists (select 1 from carpool_members m where m.carpool_id = rides.carpool_id and m.family_id = driver))
  and exists (select 1 from sessions s join carpools c on c.team_id = s.team_id where s.id = session_id and c.id = carpool_id));

-- messages: carpool members read and post as themselves; you can delete your own
create policy msg_read on public.messages for select using (public.is_member(carpool_id) or public.is_admin());
create policy msg_post on public.messages for insert with check (family_id = auth.uid() and public.is_member(carpool_id));
create policy msg_delete on public.messages for delete using (family_id = auth.uid() or public.is_admin());

-- ---------- views and functions the app calls ----------
-- Teams I belong to, without join codes (admins see codes in the admin screen through admin_teams())
create or replace view public.my_teams with (security_invoker = true) as
  select t.id, t.name, t.coach, ft.player_first_name
  from public.teams t join public.family_teams ft on ft.team_id = t.id and ft.family_id = auth.uid()
  where t.active;

-- Park name without the field number, so "Middle Creek 1" and "Middle Creek 2" count as the same trip
create or replace function public.park_of(f text) returns text language sql immutable as $$
  select lower(trim(regexp_replace(coalesce(f,''), '\s*(field\s*)?#?\d+[a-z]?$', '', 'i')));
$$;

-- Road-distance estimate in miles (straight line x 1.3)
create or replace function public.road_mi(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric) returns numeric
language sql immutable as $$
  select case when lat1 is null or lat2 is null then null else
    1.3 * 3958.8 * 2 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))) end;
$$;

-- The park a team uses most over the next two months
create or replace function public.team_park(team text) returns public.parks
language sql stable security definer set search_path = public as $$
  select p.* from sessions s join parks p on p.key = public.park_of(s.field)
  where s.team_id = team and s.starts_on between current_date and current_date + 60
  group by p.key order by count(*) desc limit 1;
$$;

-- Directory of families on my teams: no phone, email or address. Distances are estimates from approximate locations.
--   miles_apart: about how far apart the two homes are by road
--   i_drive_extra_min: extra minutes if I pick them up on my way to the team's usual park
--   they_drive_extra_min: extra minutes if they pick me up on their way
create or replace function public.family_directory()
returns table (family_id uuid, family_name text, town text, zip3 text, can_drive boolean, needs_ride boolean, seats smallint,
               nights text[], note text, team_id text, team_name text,
               miles_apart numeric, i_drive_extra_min int, they_drive_extra_min int, their_max_detour smallint, park_name text)
language sql stable security definer set search_path = public as $$
  with me as (select lat, lng from families where id = auth.uid())
  select f.id, f.family_name, f.town, left(f.zip, 3), f.can_drive, f.needs_ride, f.seats, f.nights, f.note, t.id, t.name,
         round(public.road_mi(me.lat, me.lng, f.lat, f.lng), 1),
         case when me.lat is null or f.lat is null or p.lat is null then null else
           greatest(0, round(2 * (public.road_mi(me.lat, me.lng, f.lat, f.lng) + public.road_mi(f.lat, f.lng, p.lat, p.lng) - public.road_mi(me.lat, me.lng, p.lat, p.lng))))::int end,
         case when me.lat is null or f.lat is null or p.lat is null then null else
           greatest(0, round(2 * (public.road_mi(f.lat, f.lng, me.lat, me.lng) + public.road_mi(me.lat, me.lng, p.lat, p.lng) - public.road_mi(f.lat, f.lng, p.lat, p.lng))))::int end,
         f.max_detour_min, p.name
  from families f
  join family_teams ft on ft.family_id = f.id
  join teams t on t.id = ft.team_id and t.active
  cross join me
  left join lateral (select * from public.team_park(t.id)) p on true
  where ft.team_id in (select public.my_team_ids()) and f.id <> auth.uid();
$$;

-- Contact details, only for a connected family or a carpool-mate
create or replace function public.family_contact(other uuid)
returns table (family_name text, email text, phone text)
language sql stable security definer set search_path = public as $$
  select f.family_name, u.email::text, f.phone
  from families f join auth.users u on u.id = f.id
  where f.id = other and (public.is_connected(other) or public.is_admin());
$$;

-- Join a team with its code (codes are not readable by parents, so this is the only way in)
create or replace function public.join_team(code text, player text default null)
returns table (team_id text, team_name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare t teams;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from families where id = auth.uid()) then raise exception 'Set up your family first'; end if;
  select * into t from teams where upper(join_code) = upper(trim(code)) and active;
  if not found then raise exception 'That team code didn''t match. Check it with your coach.'; end if;
  insert into family_teams(family_id, team_id, player_first_name) values (auth.uid(), t.id, nullif(trim(player), ''))
    on conflict (family_id, team_id) do update set player_first_name = coalesce(excluded.player_first_name, family_teams.player_first_name);
  return query select t.id, t.name;
end $$;

-- Carpool members with names, pickup plan and home address (addresses only ever go to families in the same carpool)
create or replace function public.carpool_people(cp uuid)
returns table (family_id uuid, family_name text, town text, can_drive boolean, seats smallint,
               pickup_pref text, meet_spot text, street text, city text, zip text)
language sql stable security definer set search_path = public as $$
  select f.id, f.family_name, f.town, f.can_drive, f.seats, m.pickup_pref, m.meet_spot,
         f.street, coalesce(f.city, f.town), f.zip
  from carpool_members m join families f on f.id = m.family_id
  where m.carpool_id = cp and (public.is_member(cp) or public.is_admin());
$$;

-- Trips for a carpool: its team's sessions, plus any plus-one sibling sessions on the same day at the same park
create or replace function public.carpool_trips(cp uuid, from_day date, to_day date)
returns table (session_id bigint, starts_on date, time_label text, field text, kind text, team_id text, team_name text, main boolean)
language sql stable security definer set search_path = public as $$
  with c as (select * from carpools where id = cp and (public.is_member(cp) or public.is_admin())),
  main_s as (select s.* from sessions s join c on s.team_id = c.team_id where s.starts_on between from_day and to_day)
  select s.id, s.starts_on, s.time_label, s.field, s.kind, s.team_id, t.name, true from main_s s join teams t on t.id = s.team_id
  union all
  select s.id, s.starts_on, s.time_label, s.field, s.kind, s.team_id, t.name, false
  from sessions s join teams t on t.id = s.team_id
  where s.team_id in (select r.team_id from carpool_riders r join c on r.carpool_id = c.id)
    and exists (select 1 from main_s m where m.starts_on = s.starts_on and public.park_of(m.field) = public.park_of(s.field))
  order by 2, 3;
$$;

-- Who rides in a carpool: each member's player on the carpool's team, plus plus-ones
create or replace function public.carpool_kids(cp uuid)
returns table (family_id uuid, player_first_name text, team_id text, team_name text, plus_one boolean)
language sql stable security definer set search_path = public as $$
  select m.family_id, ft.player_first_name, c.team_id, t.name, false
  from carpools c join carpool_members m on m.carpool_id = c.id
  join family_teams ft on ft.family_id = m.family_id and ft.team_id = c.team_id join teams t on t.id = c.team_id
  where c.id = cp and (public.is_member(cp) or public.is_admin())
  union all
  select r.family_id, r.player_first_name, r.team_id, t.name, true
  from carpool_riders r join teams t on t.id = r.team_id
  where r.carpool_id = cp and (public.is_member(cp) or public.is_admin());
$$;

-- Create a carpool and add yourself in one step
create or replace function public.create_carpool(team text, cp_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if team not in (select public.my_team_ids()) then raise exception 'Join that team first'; end if;
  insert into carpools(team_id, name, created_by) values (team, cp_name, auth.uid()) returning id into new_id;
  insert into carpool_members(carpool_id, family_id) values (new_id, auth.uid());
  return new_id;
end $$;

-- Admin: teams with join codes and family counts
create or replace function public.admin_teams()
returns table (id text, name text, coach text, join_code text, active boolean, families bigint, carpools bigint)
language sql stable security definer set search_path = public as $$
  select t.id, t.name, t.coach, t.join_code, t.active,
         (select count(*) from family_teams ft where ft.team_id = t.id),
         (select count(*) from carpools c where c.team_id = t.id)
  from teams t where public.is_admin() order by t.name;
$$;

-- Admin: new join code for a team (e.g. if it was shared too widely)
create or replace function public.admin_new_code(team text) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  c := upper(substr(encode(gen_random_bytes(4),'hex'),1,6));
  update teams set join_code = c where id = team;
  return c;
end $$;

-- keep updated_at fresh
create or replace function public.touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger families_touch before update on public.families for each row execute function public.touch();
create trigger rides_touch before update on public.rides for each row execute function public.touch();

-- realtime for chat and rides
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages, public.rides;
  end if;
end $$;

-- table access for signed-in users (row level security above decides which rows); nothing for signed-out visitors
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;

grant execute on function public.family_directory(), public.family_contact(uuid), public.join_team(text, text),
  public.carpool_people(uuid), public.carpool_trips(uuid, date, date), public.carpool_kids(uuid), public.create_carpool(text, text), public.admin_teams(), public.admin_new_code(text) to authenticated;
revoke execute on function public.family_directory(), public.family_contact(uuid), public.join_team(text, text),
  public.carpool_people(uuid), public.carpool_trips(uuid, date, date), public.carpool_kids(uuid), public.create_carpool(text, text), public.admin_teams(), public.admin_new_code(text) from anon;
-- Velocity Carpool: club admin and teams (same team ids as the Spring Practice Board). Run after schema.sql.
insert into public.admins(email) values ('kupono@carolinavelocity.com') on conflict do nothing;

insert into public.teams(id, name, coach) values
  ('U12GirlsPreGAAspire', 'U12 Girls Pre GA Aspire', 'Kupono'),
  ('U13GirlsGAAspire', 'U13 Girls GA Aspire', 'Kupono'),
  ('U14GirlsGAAspire', 'U14 Girls GA Aspire', 'Harry'),
  ('U15U19GirlsHSgroup', 'U15–U19 Girls (HS group)', 'Kupono/Harry'),
  ('U13BoysMLSNext', 'U13 Boys MLS Next', 'Shaun'),
  ('U14BoysMLSNext', 'U14 Boys MLS Next', 'Billy'),
  ('U15BoysMLSNext', 'U15 Boys MLS Next', 'Billy'),
  ('U16BoysMLSNext', 'U16 Boys MLS Next', 'Shaun'),
  ('U17BoysMLSNext', 'U17 Boys MLS Next', 'Dewan'),
  ('U19BoysMLSNext', 'U19 Boys MLS Next', 'Dewan'),
  ('U13BoysNAL', 'U13 Boys NAL', 'Cisse'),
  ('U14BoysNAL', 'U14 Boys NAL', 'Oronde'),
  ('U15BoysNAL', 'U15 Boys NAL', 'Oronde'),
  ('U16BoysNAL', 'U16 Boys NAL', 'Cisse'),
  ('U17BoysNAL', 'U17 Boys NAL', 'Max'),
  ('U19BoysNAL', 'U19 Boys NAL', 'Max'),
  ('U13BoysBurgundy', 'U13 Boys Burgundy', 'Shaun'),
  ('U14BoysBurgundy', 'U14 Boys Burgundy', 'Harry'),
  ('U15BoysBurgundy', 'U15 Boys Burgundy', 'Daniel'),
  ('U17BoysBurgundy', 'U17 Boys Burgundy', 'Andres'),
  ('U11BoysBurgundy', 'U11 Boys Burgundy', 'Osman'),
  ('U11PreMLS', 'U11 Pre MLS', 'Osman'),
  ('U11PreNAL', 'U11 Pre NAL', 'Harun'),
  ('U12BoysBurgundy', 'U12 Boys Burgundy', 'Harun'),
  ('U12BoysGrey', 'U12 Boys Grey', 'Aiden'),
  ('U12BoysPreMLS', 'U12 Boys Pre MLS', 'Osman'),
  ('U12BoysPreNAL', 'U12 Boys Pre NAL', 'Harun')
on conflict (id) do update set name = excluded.name, coach = excluded.coach;

-- parks used in the schedule (the admin screen finds their map location)
insert into public.parks(key, name, address) values
  ('middle creek', 'Middle Creek School Park', '151 Middle Creek Park Ave, Apex, NC 27539'),
  ('pleasant park', 'Pleasant Park', '3400 Pleasant Plains Rd, Apex, NC 27502'),
  ('wmsp', 'WakeMed Soccer Park', '201 Soccer Park Dr, Cary, NC 27511'),
  ('mills park', 'Mills School Park', '425 Mills Park Dr, Cary, NC 27519'),
  ('sofive raleigh', 'SoFive Soccer Center Raleigh', 'SoFive Soccer Center, Raleigh, NC'),
  ('lee county', 'Lee County Athletic Park', 'Lee County Athletic Park, Sanford, NC')
on conflict (key) do update set name = excluded.name, address = excluded.address;
