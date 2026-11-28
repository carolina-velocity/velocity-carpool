-- Teamtrek update 5: many clubs on one app. Clubs, club admins, a platform owner, per-club branding and Pro.
-- Carolina Velocity becomes club #1; its families, teams, codes and link keep working.

-- ---------- clubs ----------
create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,30}$'),
  name text not null check (char_length(name) between 2 and 60),
  short_name text not null check (char_length(short_name) between 2 and 24),
  motto text check (char_length(motto) <= 40),
  logo_url text check (char_length(logo_url) <= 400),
  color_primary text not null default '#7c1416' check (color_primary ~ '^#[0-9a-fA-F]{6}$'),
  color_dark text not null default '#3f0a17' check (color_dark ~ '^#[0-9a-fA-F]{6}$'),
  color_accent text not null default '#d4bd71' check (color_accent ~ '^#[0-9a-fA-F]{6}$'),
  pro boolean not null default false,
  status text not null default 'active' check (status in ('active','paused')),
  contact_email text,
  created_at timestamptz not null default now()
);
alter table public.clubs enable row level security;
grant select on public.clubs to authenticated;

create table if not exists public.club_admins (
  club_id uuid not null references public.clubs(id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  added_at timestamptz not null default now(),
  primary key (club_id, email)
);
alter table public.club_admins enable row level security;
revoke all on public.club_admins from anon, authenticated;

create table if not exists public.platform_owners (email text primary key);
alter table public.platform_owners enable row level security;
revoke all on public.platform_owners from anon, authenticated;

create or replace function public.is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_owners o join auth.users u on lower(u.email) = lower(o.email) where u.id = auth.uid());
$$;
create or replace function public.my_admin_clubs() returns setof uuid language sql stable security definer set search_path = public as $$
  select ca.club_id from club_admins ca join auth.users u on lower(u.email) = lower(ca.email) where u.id = auth.uid();
$$;
grant execute on function public.is_owner(), public.my_admin_clubs() to authenticated;

-- ---------- Carolina Velocity becomes club #1 ----------
insert into public.clubs (slug, name, short_name, motto, logo_url, color_primary, color_dark, color_accent, pro, contact_email)
values ('velocity', 'Carolina Velocity FC', 'Velocity', 'The Velocity Way', 'crest.png', '#7c1416', '#3f0a17', '#d4bd71', true, 'kupono@carolinavelocity.com')
on conflict (slug) do nothing;
alter table public.teams add column if not exists club_id uuid references public.clubs(id) on delete cascade;
update public.teams set club_id = (select id from public.clubs where slug = 'velocity') where club_id is null;
alter table public.teams alter column club_id set not null;
create index if not exists teams_club on public.teams(club_id);
insert into public.club_admins (club_id, email) select (select id from public.clubs where slug = 'velocity'), lower(email) from public.admins on conflict do nothing;
insert into public.platform_owners (email) values ('kupono@carolinavelocity.com') on conflict do nothing;

create or replace function public.team_admin(team text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from teams t where t.id = team and t.club_id in (select public.my_admin_clubs()));
$$;
grant execute on function public.team_admin(text) to authenticated;

-- ---------- the old app-wide admin is retired: admin rights now come only from club_admins, scoped to that club ----------
create or replace function public.is_admin() returns boolean language sql stable as $$ select false $$;

-- club admins manage their own club's teams, schedule, team managers; they can see family names on their teams (not contact details)
create policy teams_club_admin on public.teams for all using (club_id in (select public.my_admin_clubs())) with check (club_id in (select public.my_admin_clubs()));
create policy sess_club_admin on public.sessions for all using (public.team_admin(team_id)) with check (public.team_admin(team_id));
create policy ft_club_admin on public.family_teams for select using (public.team_admin(team_id));
create policy families_club_admin on public.families for select using (exists (select 1 from public.family_teams ft where ft.family_id = families.id and public.team_admin(ft.team_id)));
drop policy if exists tm_admin on public.team_managers;
create policy tm_club_admin on public.team_managers for all using (public.team_admin(team_id)) with check (public.team_admin(team_id));
create policy tm_club_admin_read on public.team_managers for select using (public.team_admin(team_id));
create policy parks_club_admin on public.parks for all using (exists (select 1 from public.my_admin_clubs()) or public.is_owner()) with check (exists (select 1 from public.my_admin_clubs()) or public.is_owner());

-- families see their own clubs; admins see the clubs they run; the owner sees all
create policy clubs_read on public.clubs for select using (
  id in (select t.club_id from public.teams t where t.id in (select public.my_team_ids()))
  or id in (select public.my_admin_clubs()) or public.is_owner());

-- branding for the sign-in page (before anyone is signed in): only public fields of an active club
create or replace function public.club_public(club_slug text)
returns table (slug text, name text, short_name text, motto text, logo_url text, color_primary text, color_dark text, color_accent text)
language sql stable security definer set search_path = public as $$
  select slug, name, short_name, motto, logo_url, color_primary, color_dark, color_accent from clubs where slug = lower(club_slug) and status = 'active';
$$;
grant execute on function public.club_public(text) to anon, authenticated;

-- teams of paused clubs disappear for families; paused clubs can't be joined
create or replace view public.my_teams with (security_invoker = true) as
  select t.id, t.name, t.coach, ft.player_first_name, t.club_id
  from public.teams t join public.family_teams ft on ft.team_id = t.id and ft.family_id = auth.uid()
  where t.active and exists (select 1 from public.clubs c where c.id = t.club_id and c.status = 'active');
grant select on public.my_teams to authenticated;

create or replace function public.join_team(code text, player text default null)
returns table (team_id text, team_name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare t teams;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from families where id = auth.uid()) then raise exception 'Set up your family first'; end if;
  select tt.* into t from teams tt join clubs c on c.id = tt.club_id where upper(tt.join_code) = upper(trim(code)) and tt.active and c.status = 'active';
  if not found then raise exception 'That team code didn''t match. Check it with your coach.'; end if;
  insert into family_teams(family_id, team_id, player_first_name) values (auth.uid(), t.id, nullif(trim(player), ''))
    on conflict (family_id, team_id) do update set player_first_name = coalesce(excluded.player_first_name, family_teams.player_first_name);
  return query select t.id, t.name;
end $$;

-- Pro is per club now
create or replace function public.is_pro() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_teams ft join teams t on t.id = ft.team_id join clubs c on c.id = t.club_id
                 where ft.family_id = auth.uid() and c.pro and c.status = 'active');
$$;

-- ---------- club admin RPCs, scoped to the clubs you run ----------
drop function if exists public.admin_teams();
create or replace function public.admin_teams()
returns table (id text, name text, coach text, join_code text, active boolean, families bigint, carpools bigint, club_id uuid)
language sql stable security definer set search_path = public as $$
  select t.id, t.name, t.coach, t.join_code, t.active,
         (select count(*) from family_teams ft where ft.team_id = t.id),
         (select count(*) from carpools c where c.team_id = t.id), t.club_id
  from teams t where t.club_id in (select public.my_admin_clubs()) order by t.name;
$$;
create or replace function public.admin_new_code(team text) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.team_admin(team) then raise exception 'Admins of this club only'; end if;
  c := upper(substr(encode(gen_random_bytes(4),'hex'),1,6));
  update teams set join_code = c where id = team;
  return c;
end $$;
create or replace function public.admin_add_team(club uuid, team_name text, coach_name text default null) returns text
language plpgsql security definer set search_path = public as $$
declare s text; tid text;
begin
  if club not in (select public.my_admin_clubs()) then raise exception 'Admins of this club only'; end if;
  select slug into s from clubs where id = club;
  tid := s || '-' || lower(regexp_replace(team_name, '[^A-Za-z0-9]+', '', 'g'));
  if exists (select 1 from teams where id = tid) then raise exception 'That team already exists.'; end if;
  insert into teams(id, name, coach, club_id) values (tid, trim(team_name), nullif(trim(coach_name), ''), club);
  return tid;
end $$;
grant execute on function public.admin_teams(), public.admin_new_code(text), public.admin_add_team(uuid, text, text) to authenticated;

-- ---------- platform owner (Teamtrek) RPCs: numbers and club settings, never family details ----------
create or replace function public.owner_clubs()
returns table (id uuid, slug text, name text, short_name text, motto text, logo_url text, color_primary text, color_dark text, color_accent text,
               pro boolean, status text, contact_email text, created_at timestamptz, admins text[], teams bigint, families bigint, carpools bigint,
               rides_30d bigint, alerts_7d bigint, last_active timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Teamtrek owners only'; end if;
  return query
  select c.id, c.slug, c.name, c.short_name, c.motto, c.logo_url, c.color_primary, c.color_dark, c.color_accent, c.pro, c.status, c.contact_email, c.created_at,
    coalesce((select array_agg(a.email order by a.email) from club_admins a where a.club_id = c.id), '{}'),
    (select count(*) from teams t where t.club_id = c.id and t.active),
    (select count(distinct ft.family_id) from family_teams ft join teams t on t.id = ft.team_id where t.club_id = c.id),
    (select count(*) from carpools cp join teams t on t.id = cp.team_id where t.club_id = c.id),
    (select count(*) from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
       where t.club_id = c.id and q.status = 'taken' and s.starts_on between current_date - 30 and current_date)
    + (select count(*) from rides r join sessions s on s.id = r.session_id join teams t on t.id = s.team_id
       where t.club_id = c.id and r.driver is not null and s.starts_on between current_date - 30 and current_date),
    (select count(*) from notifications n join family_teams ft on ft.family_id = n.family_id join teams t on t.id = ft.team_id
       where t.club_id = c.id and n.created_at > now() - interval '7 days'),
    greatest((select max(f.updated_at) from families f join family_teams ft on ft.family_id = f.id join teams t on t.id = ft.team_id where t.club_id = c.id),
             (select max(n.created_at) from notifications n join family_teams ft on ft.family_id = n.family_id join teams t on t.id = ft.team_id where t.club_id = c.id))
  from clubs c order by c.created_at;
end $$;

create or replace function public.owner_save_club(club uuid, v jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not public.is_owner() then raise exception 'Teamtrek owners only'; end if;
  if club is null then
    insert into clubs (slug, name, short_name, motto, logo_url, color_primary, color_dark, color_accent, pro, contact_email)
    values (lower(v->>'slug'), v->>'name', v->>'short_name', nullif(v->>'motto', ''), nullif(v->>'logo_url', ''),
            coalesce(nullif(v->>'color_primary', ''), '#1f4e79'), coalesce(nullif(v->>'color_dark', ''), '#0f2740'), coalesce(nullif(v->>'color_accent', ''), '#f2b632'),
            coalesce((v->>'pro')::boolean, false), nullif(lower(v->>'contact_email'), ''))
    returning id into cid;
    if coalesce(v->>'contact_email', '') <> '' then insert into club_admins values (cid, lower(v->>'contact_email')) on conflict do nothing; end if;
  else
    update clubs set
      name = coalesce(v->>'name', name), short_name = coalesce(v->>'short_name', short_name),
      motto = case when v ? 'motto' then nullif(v->>'motto', '') else motto end,
      logo_url = case when v ? 'logo_url' then nullif(v->>'logo_url', '') else logo_url end,
      color_primary = coalesce(v->>'color_primary', color_primary), color_dark = coalesce(v->>'color_dark', color_dark), color_accent = coalesce(v->>'color_accent', color_accent),
      pro = coalesce((v->>'pro')::boolean, pro), status = coalesce(v->>'status', status),
      contact_email = case when v ? 'contact_email' then nullif(lower(v->>'contact_email'), '') else contact_email end
    where id = club returning id into cid;
  end if;
  return cid;
end $$;

create or replace function public.owner_club_admin(club uuid, admin_email text, add boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Teamtrek owners only'; end if;
  if add then insert into club_admins values (club, lower(trim(admin_email))) on conflict do nothing;
  else delete from club_admins where club_id = club and email = lower(trim(admin_email)); end if;
end $$;
grant execute on function public.owner_clubs(), public.owner_save_club(uuid, jsonb), public.owner_club_admin(uuid, text, boolean) to authenticated;
revoke execute on function public.owner_clubs(), public.owner_save_club(uuid, jsonb), public.owner_club_admin(uuid, text, boolean) from anon;

-- ---------- reminders honour each family's settings; morning or evening ----------
drop function if exists public.reminder_digest(text, date);
drop function if exists public.reminder_digest(text, date, text);
create or replace function public.reminder_digest(code text, for_day date, slot text default 'evening')
returns table (kind text, to_email text, to_family text, starts_on date, time_label text, field text, park text, team text, details jsonb, club text, club_motto text)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from app_secrets where name = 'reminders' and hash = encode(digest(code, 'sha256'), 'hex')) then
    raise exception 'not allowed';
  end if;
  return query
  with x as (
  -- carpool drivers
  select 'driver'::text k, d.id fid, s.starts_on d0, s.time_label tl, s.field fl, coalesce(p.address, s.field) pk, t.name tn, t.club_id cid,
         jsonb_build_object('carpool', c.name, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', (select jsonb_agg(jsonb_build_object('family', f.family_name,
                         'players', (select string_agg(coalesce(kk.player_first_name, 'player'), ', ') from public.carpool_kids_internal(c.id) kk
                                     where kk.family_id = f.id and (kk.team_id = c.team_id or exists (select 1 from sessions s2 where s2.team_id = kk.team_id and s2.starts_on = s.starts_on and public.park_of(s2.field) = public.park_of(s.field)))),
                         'plan', coalesce(m.pickup_pref, 'not set'),
                         'where', case m.pickup_pref when 'pickup' then concat_ws(', ', f.street, coalesce(f.city, f.town)) when 'meet' then m.meet_spot else null end,
                         'phone', f.phone))
                      from carpool_members m join families f on f.id = m.family_id
                      where m.carpool_id = c.id and m.family_id <> r.driver)) det
  from rides r join sessions s on s.id = r.session_id join carpools c on c.id = r.carpool_id join teams t on t.id = s.team_id
  join families d on d.id = r.driver left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled' and r.driver is not null
  union all
  -- one-off drivers
  select 'driver', d.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name, t.club_id,
         jsonb_build_object('one_off', true, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', jsonb_build_array(jsonb_build_object('family', f.family_name, 'players', q.riders::text || ' player(s)',
             'plan', 'pickup', 'where', concat_ws(', ', f.street, coalesce(f.city, f.town)), 'phone', f.phone, 'note', q.note)))
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families d on d.id = q.driver join families f on f.id = q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled' and q.status = 'taken'
  union all
  -- one-off riders: confirmed or still unfilled
  select case when q.status = 'taken' then 'rider' else 'unfilled' end, f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name, t.club_id,
         case when q.status = 'taken' then jsonb_build_object('driver', d.family_name, 'driver_phone', d.phone) else '{}'::jsonb end
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families f on f.id = q.family_id left join families d on d.id = q.driver
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled'
  union all
  -- families who asked to be emailed about rides still needed on their teams
  select 'needed', f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name, t.club_id,
         jsonb_build_object('family', rf.family_name, 'players', q.riders, 'town', rf.town, 'note', q.note)
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families rf on rf.id = q.family_id
  join family_teams ft on ft.team_id = q.team_id join families f on f.id = ft.family_id and f.id <> q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled' and q.status = 'open'
  )
  select x.k, u.email::text, f.family_name, x.d0, x.tl, x.fl, x.pk, x.tn, x.det, cl.name, cl.motto
  from x join families f on f.id = x.fid join auth.users u on u.id = f.id join clubs cl on cl.id = x.cid
  where cl.status = 'active' and (case x.k when 'driver' then public.pref(f, 'remind_driver') when 'rider' then public.pref(f, 'remind_rider')
                  when 'unfilled' then public.pref(f, 'remind_unfilled') else public.pref(f, 'email_needed') end)
    and (coalesce(f.notify->>'when', 'evening') in (slot, 'both'));
end $$;
grant execute on function public.reminder_digest(text, date, text) to anon, authenticated;

