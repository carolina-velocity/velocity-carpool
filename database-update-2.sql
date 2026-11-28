-- Velocity Carpool update 2: one-off ride requests + day-before reminder digest. Safe to run once on top of database-setup.sql.

-- one-off "need a ride for this practice" requests
create table if not exists public.ride_requests (
  id uuid primary key default gen_random_uuid(),
  session_id bigint not null references public.sessions(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  team_id text not null references public.teams(id) on delete cascade,
  riders smallint not null default 1 check (riders between 1 and 6),
  note text check (char_length(note) <= 160),
  status text not null default 'open' check (status in ('open','taken')),
  driver uuid references public.families(id) on delete set null,
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  unique (session_id, family_id)
);
create index if not exists ride_requests_team on public.ride_requests(team_id, status);
alter table public.ride_requests enable row level security;
grant select, insert, delete on public.ride_requests to authenticated;

create policy rr_read on public.ride_requests for select using (
  team_id in (select public.my_team_ids()) or family_id = auth.uid() or driver = auth.uid() or public.is_admin());
create policy rr_create on public.ride_requests for insert with check (
  family_id = auth.uid() and status = 'open' and driver is null and team_id in (select public.my_team_ids())
  and exists (select 1 from public.sessions s where s.id = session_id and s.team_id = ride_requests.team_id and s.starts_on >= current_date));
create policy rr_cancel on public.ride_requests for delete using (family_id = auth.uid() or public.is_admin());

-- a driver on the same team takes an open request
create or replace function public.take_ride_request(req uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r ride_requests;
begin
  select * into r from ride_requests where id = req for update;
  if not found then raise exception 'That request is gone.'; end if;
  if r.status <> 'open' then raise exception 'Another family already took this ride.'; end if;
  if r.family_id = auth.uid() then raise exception 'That is your own request.'; end if;
  if r.team_id not in (select public.my_team_ids()) then raise exception 'Join that team first.'; end if;
  if not exists (select 1 from families where id = auth.uid() and can_drive) then raise exception 'Set your family to Drive or Take turns first (Family tab).'; end if;
  update ride_requests set status = 'taken', driver = auth.uid(), taken_at = now() where id = req;
end $$;

-- the driver backs out; the request opens again
create or replace function public.release_ride_request(req uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update ride_requests set status = 'open', driver = null, taken_at = null where id = req and driver = auth.uid();
  if not found then raise exception 'You are not driving this one.'; end if;
end $$;

-- details for the two families on a taken ride: each sees the other's name, email, phone and address
create or replace function public.ride_request_contact(req uuid)
returns table (family_name text, email text, phone text, street text, city text, zip text, role text)
language sql stable security definer set search_path = public as $$
  select f.family_name, u.email::text, f.phone, f.street, coalesce(f.city, f.town), f.zip,
         case when f.id = r.driver then 'driver' else 'rider' end
  from ride_requests r
  join families f on f.id = case when auth.uid() = r.family_id then r.driver else r.family_id end
  join auth.users u on u.id = f.id
  where r.id = req and r.status = 'taken' and auth.uid() in (r.family_id, r.driver);
$$;

-- families on a taken one-off ride also count as connected (contact details)
create or replace function public.is_connected(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from connections where status = 'accepted'
                 and ((from_family = auth.uid() and to_family = other) or (to_family = auth.uid() and from_family = other)))
      or exists (select 1 from carpool_members a join carpool_members b on a.carpool_id = b.carpool_id
                 where a.family_id = auth.uid() and b.family_id = other)
      or exists (select 1 from ride_requests where status = 'taken'
                 and ((family_id = auth.uid() and driver = other) or (driver = auth.uid() and family_id = other)));
$$;

grant execute on function public.take_ride_request(uuid), public.release_ride_request(uuid), public.ride_request_contact(uuid) to authenticated;
revoke execute on function public.take_ride_request(uuid), public.release_ride_request(uuid), public.ride_request_contact(uuid) from anon;

-- ---------- day-before reminders ----------
-- The club's scheduled reminder job calls reminder_digest with a private code. Only a hash of the code is stored.
create table if not exists public.app_secrets (name text primary key, hash text not null);
alter table public.app_secrets enable row level security;   -- no policies: nobody can read it through the app
revoke all on public.app_secrets from anon, authenticated;

-- Everything tomorrow's emails need, for one day:
--   kind 'driver'     -> to the driving family: who to pick up, where, when
--   kind 'rider'      -> to a family with a one-off ride: who is driving
--   kind 'unfilled'   -> to a family whose one-off request still has no driver
create or replace function public.reminder_digest(code text, for_day date)
returns table (kind text, to_email text, to_family text, starts_on date, time_label text, field text, park text, team text, details jsonb)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from app_secrets where name = 'reminders' and hash = encode(digest(code, 'sha256'), 'hex')) then
    raise exception 'not allowed';
  end if;
  return query
  -- carpool drivers
  select 'driver'::text, u.email::text, d.family_name, s.starts_on, s.time_label, s.field,
         coalesce(p.address, s.field), t.name,
         jsonb_build_object('carpool', c.name, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', (select jsonb_agg(jsonb_build_object('family', f.family_name,
                         'players', (select string_agg(coalesce(k.player_first_name, 'player'), ', ') from public.carpool_kids_internal(c.id) k
                                     where k.family_id = f.id and (k.team_id = c.team_id or exists (select 1 from sessions s2 where s2.team_id = k.team_id and s2.starts_on = s.starts_on and public.park_of(s2.field) = public.park_of(s.field)))),
                         'plan', coalesce(m.pickup_pref, 'not set'),
                         'where', case m.pickup_pref when 'pickup' then concat_ws(', ', f.street, coalesce(f.city, f.town)) when 'meet' then m.meet_spot else null end,
                         'phone', f.phone))
                      from carpool_members m join families f on f.id = m.family_id
                      where m.carpool_id = c.id and m.family_id <> r.driver))
  from rides r join sessions s on s.id = r.session_id join carpools c on c.id = r.carpool_id join teams t on t.id = s.team_id
  join families d on d.id = r.driver join auth.users u on u.id = d.id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and r.driver is not null
  union all
  -- one-off drivers
  select 'driver', u.email::text, d.family_name, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         jsonb_build_object('one_off', true, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', jsonb_build_array(jsonb_build_object('family', f.family_name, 'players', q.riders::text || ' player(s)',
             'plan', 'pickup', 'where', concat_ws(', ', f.street, coalesce(f.city, f.town)), 'phone', f.phone, 'note', q.note)))
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families d on d.id = q.driver join auth.users u on u.id = d.id join families f on f.id = q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and q.status = 'taken'
  union all
  -- one-off riders: confirmed or still unfilled
  select case when q.status = 'taken' then 'rider' else 'unfilled' end, u.email::text, f.family_name, s.starts_on, s.time_label, s.field,
         coalesce(p.address, s.field), t.name,
         case when q.status = 'taken' then jsonb_build_object('driver', d.family_name, 'driver_phone', d.phone) else '{}'::jsonb end
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families f on f.id = q.family_id join auth.users u on u.id = f.id
  left join families d on d.id = q.driver
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day;
end $$;

-- carpool kids without the membership check (used only inside reminder_digest)
create or replace function public.carpool_kids_internal(cp uuid)
returns table (family_id uuid, player_first_name text, team_id text)
language sql stable security definer set search_path = public as $$
  select m.family_id, ft.player_first_name, c.team_id
  from carpools c join carpool_members m on m.carpool_id = c.id join family_teams ft on ft.family_id = m.family_id and ft.team_id = c.team_id
  where c.id = cp
  union all
  select r.family_id, r.player_first_name, r.team_id from carpool_riders r where r.carpool_id = cp;
$$;
revoke execute on function public.carpool_kids_internal(uuid) from anon, authenticated, public;
grant execute on function public.reminder_digest(text, date) to anon, authenticated;

-- reminder code (only its hash is stored)
insert into public.app_secrets(name, hash) values ('reminders', 'ae5607baad489c24dbcc3f457208d35702293fcd985bd41362e547681189e73e') on conflict (name) do update set hash = excluded.hash;
