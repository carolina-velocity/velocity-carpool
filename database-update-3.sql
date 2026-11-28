-- Velocity Carpool update 3: alerts, open seats, ride history, notification settings, live trips, Pro switch.
-- Safe to run once on top of database-setup.sql + database-update-2.sql.

-- ---------- Pro switch (one per club; Carolina Velocity has it on) ----------
create table if not exists public.app_settings (key text primary key, value jsonb not null);
alter table public.app_settings enable row level security;
grant select on public.app_settings to authenticated;
grant insert, update on public.app_settings to authenticated;
create policy settings_read on public.app_settings for select using (auth.uid() is not null);
create policy settings_admin on public.app_settings for all using (public.is_admin()) with check (public.is_admin());
insert into public.app_settings values ('pro', '{"enabled": true}') on conflict (key) do nothing;

create or replace function public.is_pro() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'enabled')::boolean from app_settings where key = 'pro'), false);
$$;

-- ---------- notification settings per family ----------
alter table public.families add column if not exists notify jsonb not null default
  '{"remind_driver":true,"remind_rider":true,"remind_unfilled":true,"when":"evening","email_needed":false,"app_requests":true,"app_updates":true,"app_chat":true}';

create or replace function public.pref(f public.families, k text) returns boolean language sql stable as $$
  select coalesce((f.notify->>k)::boolean, k <> 'email_needed');
$$;

-- ---------- in-app alerts ----------
create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  family_id uuid not null references public.families(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  ref text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_family on public.notifications(family_id, created_at desc);
alter table public.notifications enable row level security;
grant select, update, delete on public.notifications to authenticated;
create policy notif_read on public.notifications for select using (family_id = auth.uid());
create policy notif_mark on public.notifications for update using (family_id = auth.uid()) with check (family_id = auth.uid());
create policy notif_clear on public.notifications for delete using (family_id = auth.uid());

create or replace function public.notify_family(fid uuid, k text, t text, b text, l text, r text default null) returns void
language sql security definer set search_path = public as $$
  insert into notifications(family_id, kind, title, body, link, ref) values (fid, k, t, b, l, r);
$$;
revoke execute on function public.notify_family(uuid, text, text, text, text, text) from public, anon, authenticated;

create or replace function public.sess_label(sid bigint) returns text language sql stable security definer set search_path = public as $$
  select to_char(starts_on, 'Dy Mon FMDD') || ' · ' || split_part(time_label, '–', 1) || ' · ' || field from sessions where id = sid;
$$;
create or replace function public.fam_name(fid uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select family_name from families where id = fid), 'A Velocity family');
$$;

-- ride requests: new request -> everyone else on the team; taken / given back / cancelled -> the other family
create or replace function public.trg_ride_requests() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'open' then
    insert into notifications(family_id, kind, title, body, link, ref)
    select f.id, 'request', fam_name(new.family_id) || ' needs a ride', sess_label(new.session_id) || ' · ' || new.riders || ' player' || case when new.riders > 1 then 's' else '' end, '#home', new.id::text
    from family_teams ft join families f on f.id = ft.family_id
    where ft.team_id = new.team_id and f.id <> new.family_id and pref(f, 'app_requests');
  elsif tg_op = 'INSERT' and new.status = 'taken' then
    perform notify_family(new.driver, 'update', fam_name(new.family_id) || ' is riding with you', sess_label(new.session_id), '#home', new.id::text)
      from families f where f.id = new.driver and pref(f, 'app_updates');
  elsif tg_op = 'UPDATE' and old.status = 'open' and new.status = 'taken' then
    perform notify_family(new.family_id, 'update', fam_name(new.driver) || ' will drive', sess_label(new.session_id), '#home', new.id::text)
      from families f where f.id = new.family_id and pref(f, 'app_updates');
    delete from notifications where kind = 'request' and ref = new.id::text;
  elsif tg_op = 'UPDATE' and old.status = 'taken' and new.status = 'open' then
    perform notify_family(new.family_id, 'update', fam_name(old.driver) || ' can’t drive anymore', sess_label(new.session_id) || ' · your request is open again', '#home', new.id::text)
      from families f where f.id = new.family_id and pref(f, 'app_updates');
  elsif tg_op = 'DELETE' then
    delete from notifications where kind = 'request' and ref = old.id::text;
    if old.status = 'taken' and old.driver is not null then
      perform notify_family(old.driver, 'update', fam_name(old.family_id) || ' doesn’t need the ride anymore', sess_label(old.session_id), '#home', old.id::text)
        from families f where f.id = old.driver and pref(f, 'app_updates');
    end if;
    return old;
  end if;
  return new;
end $$;
drop trigger if exists ride_requests_notify on public.ride_requests;
create trigger ride_requests_notify after insert or update or delete on public.ride_requests for each row execute function public.trg_ride_requests();

-- carpool asks and answers
create or replace function public.trg_connections() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform notify_family(new.to_family, 'connect', fam_name(new.from_family) || ' wants to carpool', 'Open Families to accept or decline', '#find', new.id::text)
      from families f where f.id = new.to_family and pref(f, 'app_updates');
  elsif new.status = 'accepted' and old.status <> 'accepted' then
    perform notify_family(new.from_family, 'connect', fam_name(new.to_family) || ' said yes to carpooling', 'You can now see each other’s contact details and start a carpool', '#find', new.id::text)
      from families f where f.id = new.from_family and pref(f, 'app_updates');
  end if;
  return new;
end $$;
drop trigger if exists connections_notify on public.connections;
create trigger connections_notify after insert or update on public.connections for each row execute function public.trg_connections();

-- added to a carpool by someone else
create or replace function public.trg_carpool_members() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.family_id <> coalesce(auth.uid(), new.family_id) then
    perform notify_family(new.family_id, 'carpool', 'You were added to ' || c.name, 'Set how your player gets to the driver', '#carpools/' || c.id, c.id::text)
      from carpools c join families f on f.id = new.family_id where c.id = new.carpool_id and pref(f, 'app_updates');
  end if;
  return new;
end $$;
drop trigger if exists carpool_members_notify on public.carpool_members;
create trigger carpool_members_notify after insert on public.carpool_members for each row execute function public.trg_carpool_members();

-- new chat message: one unread alert per carpool, not one per message
create or replace function public.trg_messages() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(family_id, kind, title, body, link, ref)
  select m.family_id, 'chat', 'New message in ' || c.name, fam_name(new.family_id) || ': ' || left(new.body, 80), '#carpools/' || c.id, c.id::text
  from carpool_members m join carpools c on c.id = m.carpool_id join families f on f.id = m.family_id
  where m.carpool_id = new.carpool_id and m.family_id <> new.family_id and pref(f, 'app_chat')
    and not exists (select 1 from notifications n where n.family_id = m.family_id and n.kind = 'chat' and n.ref = c.id::text and n.read_at is null);
  update notifications n set body = fam_name(new.family_id) || ': ' || left(new.body, 80), created_at = now()
  where n.kind = 'chat' and n.ref = new.carpool_id::text and n.read_at is null and n.family_id <> new.family_id;
  return new;
end $$;
drop trigger if exists messages_notify on public.messages;
create trigger messages_notify after insert on public.messages for each row execute function public.trg_messages();

-- ---------- anyone on the team can drive once (no need to switch to Drive first) ----------
create or replace function public.take_ride_request(req uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r ride_requests;
begin
  select * into r from ride_requests where id = req for update;
  if not found then raise exception 'That request is gone.'; end if;
  if r.status <> 'open' then raise exception 'Another family already took this ride.'; end if;
  if r.family_id = auth.uid() then raise exception 'That is your own request.'; end if;
  if r.team_id not in (select public.my_team_ids()) then raise exception 'Join that team first.'; end if;
  update ride_requests set status = 'taken', driver = auth.uid(), taken_at = now() where id = req;
end $$;

-- ---------- open seats: "I'm driving to this practice and have room" ----------
create table if not exists public.ride_offers (
  id uuid primary key default gen_random_uuid(),
  session_id bigint not null references public.sessions(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  team_id text not null references public.teams(id) on delete cascade,
  seats smallint not null check (seats between 1 and 6),
  note text check (char_length(note) <= 160),
  created_at timestamptz not null default now(),
  unique (session_id, family_id)
);
alter table public.ride_offers enable row level security;
grant select, insert, update, delete on public.ride_offers to authenticated;
create policy ro_read on public.ride_offers for select using (team_id in (select public.my_team_ids()) or family_id = auth.uid() or public.is_admin());
create policy ro_create on public.ride_offers for insert with check (
  family_id = auth.uid() and team_id in (select public.my_team_ids())
  and exists (select 1 from public.sessions s where s.id = session_id and s.team_id = ride_offers.team_id and s.starts_on >= current_date));
create policy ro_edit on public.ride_offers for update using (family_id = auth.uid()) with check (family_id = auth.uid());
create policy ro_cancel on public.ride_offers for delete using (family_id = auth.uid() or public.is_admin());

create or replace function public.trg_ride_offers() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(family_id, kind, title, body, link, ref)
  select f.id, 'offer', fam_name(new.family_id) || ' has ' || new.seats || ' open seat' || case when new.seats > 1 then 's' else '' end, sess_label(new.session_id), '#home', new.id::text
  from family_teams ft join families f on f.id = ft.family_id
  where ft.team_id = new.team_id and f.id <> new.family_id and pref(f, 'app_requests');
  return new;
end $$;
drop trigger if exists ride_offers_notify on public.ride_offers;
create trigger ride_offers_notify after insert on public.ride_offers for each row execute function public.trg_ride_offers();

create or replace function public.offer_seats_left(offer uuid) returns int language sql stable security definer set search_path = public as $$
  select o.seats - coalesce((select sum(q.riders) from ride_requests q where q.session_id = o.session_id and q.driver = o.family_id and q.status = 'taken'), 0)::int
  from ride_offers o where o.id = offer;
$$;

create or replace function public.claim_offer(offer uuid, players int default 1) returns void
language plpgsql security definer set search_path = public as $$
declare o ride_offers; q ride_requests;
begin
  select * into o from ride_offers where id = offer for update;
  if not found then raise exception 'Those seats are gone.'; end if;
  if o.family_id = auth.uid() then raise exception 'That is your own offer.'; end if;
  if o.team_id not in (select public.my_team_ids()) then raise exception 'Join that team first.'; end if;
  if not exists (select 1 from sessions where id = o.session_id and starts_on >= current_date) then raise exception 'That practice already happened.'; end if;
  if public.offer_seats_left(offer) < greatest(players, 1) then raise exception 'Not enough seats left. Try Need a ride instead.'; end if;
  select * into q from ride_requests where session_id = o.session_id and family_id = auth.uid();
  if found and q.status = 'taken' then raise exception 'You already have a ride for this practice.'; end if;
  if found then
    update ride_requests set status = 'taken', driver = o.family_id, taken_at = now(), riders = greatest(players, 1) where id = q.id;
  else
    insert into ride_requests(session_id, family_id, team_id, riders, status, driver, taken_at)
    values (o.session_id, auth.uid(), o.team_id, greatest(players, 1), 'taken', o.family_id, now());
  end if;
end $$;
grant execute on function public.claim_offer(uuid, int), public.offer_seats_left(uuid) to authenticated;
revoke execute on function public.claim_offer(uuid, int), public.offer_seats_left(uuid) from anon;

-- ---------- live trips (Pro): the driver shares location while the app is open ----------
create table if not exists public.trip_locations (
  session_id bigint not null references public.sessions(id) on delete cascade,
  driver uuid not null references public.families(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, driver)
);
alter table public.trip_locations enable row level security;
grant select, insert, update, delete on public.trip_locations to authenticated;

-- families riding with this driver to this session (carpool members, plus ones at the same park, one-off riders)
create or replace function public.trip_riders(sid bigint, drv uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select q.family_id from ride_requests q where q.session_id = sid and q.driver = drv and q.status = 'taken'
  union
  select m.family_id from rides r join carpool_members m on m.carpool_id = r.carpool_id
  where r.session_id = sid and r.driver = drv and m.family_id <> drv;
$$;
create or replace function public.is_trip_driver(sid bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ride_requests where session_id = sid and driver = auth.uid() and status = 'taken')
      or exists (select 1 from rides where session_id = sid and driver = auth.uid())
      or exists (select 1 from ride_offers where session_id = sid and family_id = auth.uid());
$$;
create policy tl_driver on public.trip_locations for all using (driver = auth.uid())
  with check (driver = auth.uid() and public.is_pro() and public.is_trip_driver(session_id));
create policy tl_riders on public.trip_locations for select using (
  updated_at > now() - interval '3 hours' and auth.uid() in (select public.trip_riders(session_id, driver)));

create or replace function public.trg_trip_start() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(family_id, kind, title, body, link, ref)
  select f.id, 'trip', fam_name(new.driver) || ' is on the way', sess_label(new.session_id) || ' · tap to see where they are', '#track/' || new.session_id || '/' || new.driver, new.session_id::text
  from families f where f.id in (select public.trip_riders(new.session_id, new.driver)) and pref(f, 'app_updates');
  return new;
end $$;
drop trigger if exists trip_start_notify on public.trip_locations;
create trigger trip_start_notify after insert on public.trip_locations for each row execute function public.trg_trip_start();

-- ---------- ride history (Pro) ----------
create or replace function public.my_history(from_day date default null)
returns table (day date, time_label text, field text, team text, how text, role text, other text, est_miles numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pro() then raise exception 'Ride history is part of Velocity Carpool Pro.'; end if;
  return query
  select s.starts_on, s.time_label, s.field, t.name, 'carpool'::text,
         case when r.driver = auth.uid() then 'drove' else 'rode' end,
         case when r.driver = auth.uid() then c.name else fam_name(r.driver) end,
         case when r.driver = auth.uid() then round(2 * public.road_mi(d.lat, d.lng, p.lat, p.lng), 0) end
  from rides r join sessions s on s.id = r.session_id join carpools c on c.id = r.carpool_id join teams t on t.id = s.team_id
  join families d on d.id = r.driver left join parks p on p.key = public.park_of(s.field)
  where r.driver is not null and s.starts_on < current_date and s.starts_on >= coalesce(from_day, current_date - 365)
    and (r.driver = auth.uid() or exists (select 1 from carpool_members m where m.carpool_id = r.carpool_id and m.family_id = auth.uid()))
  union all
  select s.starts_on, s.time_label, s.field, t.name, 'one-off',
         case when q.driver = auth.uid() then 'drove' else 'rode' end,
         case when q.driver = auth.uid() then fam_name(q.family_id) else fam_name(q.driver) end,
         case when q.driver = auth.uid() then round(2 * public.road_mi(d.lat, d.lng, p.lat, p.lng), 0) end
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families d on d.id = q.driver left join parks p on p.key = public.park_of(s.field)
  where q.status = 'taken' and s.starts_on < current_date and s.starts_on >= coalesce(from_day, current_date - 365)
    and auth.uid() in (q.driver, q.family_id)
  order by 1 desc, 2;
end $$;
grant execute on function public.my_history(date), public.is_pro() to authenticated;
revoke execute on function public.my_history(date) from anon;

-- ---------- reminders honour each family's settings; morning or evening ----------
drop function if exists public.reminder_digest(text, date);
create or replace function public.reminder_digest(code text, for_day date, slot text default 'evening')
returns table (kind text, to_email text, to_family text, starts_on date, time_label text, field text, park text, team text, details jsonb)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from app_secrets where name = 'reminders' and hash = encode(digest(code, 'sha256'), 'hex')) then
    raise exception 'not allowed';
  end if;
  return query
  with x as (
  -- carpool drivers
  select 'driver'::text k, d.id fid, s.starts_on d0, s.time_label tl, s.field fl, coalesce(p.address, s.field) pk, t.name tn,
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
  where s.starts_on = for_day and r.driver is not null
  union all
  -- one-off drivers
  select 'driver', d.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         jsonb_build_object('one_off', true, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', jsonb_build_array(jsonb_build_object('family', f.family_name, 'players', q.riders::text || ' player(s)',
             'plan', 'pickup', 'where', concat_ws(', ', f.street, coalesce(f.city, f.town)), 'phone', f.phone, 'note', q.note)))
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families d on d.id = q.driver join families f on f.id = q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and q.status = 'taken'
  union all
  -- one-off riders: confirmed or still unfilled
  select case when q.status = 'taken' then 'rider' else 'unfilled' end, f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         case when q.status = 'taken' then jsonb_build_object('driver', d.family_name, 'driver_phone', d.phone) else '{}'::jsonb end
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families f on f.id = q.family_id left join families d on d.id = q.driver
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day
  union all
  -- families who asked to be emailed about rides still needed on their teams
  select 'needed', f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         jsonb_build_object('family', rf.family_name, 'players', q.riders, 'town', rf.town, 'note', q.note)
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families rf on rf.id = q.family_id
  join family_teams ft on ft.team_id = q.team_id join families f on f.id = ft.family_id and f.id <> q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and q.status = 'open'
  )
  select x.k, u.email::text, f.family_name, x.d0, x.tl, x.fl, x.pk, x.tn, x.det
  from x join families f on f.id = x.fid join auth.users u on u.id = f.id
  where (case x.k when 'driver' then public.pref(f, 'remind_driver') when 'rider' then public.pref(f, 'remind_rider')
                  when 'unfilled' then public.pref(f, 'remind_unfilled') else public.pref(f, 'email_needed') end)
    and (coalesce(f.notify->>'when', 'evening') in (slot, 'both'));
end $$;
grant execute on function public.reminder_digest(text, date, text) to anon, authenticated;

-- ---------- realtime for alerts and live trips ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications, public.trip_locations;
  end if;
exception when duplicate_object then null; end $$;
