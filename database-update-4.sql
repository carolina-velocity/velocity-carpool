-- Velocity Carpool update 4: games (opponent, home/away, cancel), team managers, game alerts.
-- Safe to run once on top of updates 1-3.

-- ---------- games ----------
alter table public.sessions add column if not exists opponent text check (char_length(opponent) <= 60);
alter table public.sessions add column if not exists home_away text check (home_away in ('home','away'));
alter table public.sessions add column if not exists status text not null default 'scheduled' check (status in ('scheduled','cancelled'));
alter table public.sessions add column if not exists note text check (char_length(note) <= 160);

-- ---------- team managers: parents the club trusts to keep their team's games up to date ----------
create table if not exists public.team_managers (
  team_id text not null references public.teams(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (team_id, family_id)
);
alter table public.team_managers enable row level security;
grant select, insert, delete on public.team_managers to authenticated;
create policy tm_read on public.team_managers for select using (team_id in (select public.my_team_ids()) or family_id = auth.uid() or public.is_admin());
create policy tm_admin on public.team_managers for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.is_team_manager(team text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_managers where team_id = team and family_id = auth.uid());
$$;
grant execute on function public.is_team_manager(text) to authenticated;

-- team managers add, edit, cancel and delete GAMES for their own team (practices stay with the club)
create policy sess_tm_add on public.sessions for insert with check (kind = 'Game' and public.is_team_manager(team_id));
create policy sess_tm_edit on public.sessions for update using (kind = 'Game' and public.is_team_manager(team_id)) with check (kind = 'Game' and public.is_team_manager(team_id));
create policy sess_tm_delete on public.sessions for delete using (kind = 'Game' and public.is_team_manager(team_id));

-- ---------- game alerts to the team (only for games in the next 3 weeks, so a season import doesn't flood anyone) ----------
create or replace function public.trg_sessions_game() returns trigger language plpgsql security definer set search_path = public as $$
declare r sessions; t text; lbl text; was text := '';
begin
  r := case when tg_op = 'DELETE' then old else new end;
  if r.kind <> 'Game' or r.starts_on < current_date or r.starts_on > current_date + 21 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then t := 'New game';
  elsif tg_op = 'DELETE' then t := 'Game removed';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then t := 'Game cancelled';
  elsif new.status = 'scheduled' and old.status = 'cancelled' then t := 'Game back on';
  elsif (new.starts_on, new.time_label, new.field) is distinct from (old.starts_on, old.time_label, old.field) then
    t := 'Game changed';
    was := ' (was ' || to_char(old.starts_on, 'Dy Mon FMDD') || ' · ' || split_part(old.time_label, '–', 1) || ' · ' || old.field || ')';
  else return new; end if;
  lbl := to_char(r.starts_on, 'Dy Mon FMDD') || ' · ' || split_part(r.time_label, '–', 1) || ' · ' || r.field || was;
  insert into notifications(family_id, kind, title, body, link, ref)
  select f.id, 'game', t || ': ' || tm.name || coalesce(' vs ' || r.opponent, ''), lbl, '#home', r.id::text
  from family_teams ft join families f on f.id = ft.family_id join teams tm on tm.id = ft.team_id
  where ft.team_id = r.team_id and f.id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid) and pref(f, 'app_updates');
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists sessions_game_notify on public.sessions;
create trigger sessions_game_notify after insert or update or delete on public.sessions for each row execute function public.trg_sessions_game();

-- no new ride requests or open seats on a cancelled game
drop policy if exists rr_create on public.ride_requests;
create policy rr_create on public.ride_requests for insert with check (
  family_id = auth.uid() and status = 'open' and driver is null and team_id in (select public.my_team_ids())
  and exists (select 1 from public.sessions s where s.id = session_id and s.team_id = ride_requests.team_id and s.starts_on >= current_date and s.status = 'scheduled'));
drop policy if exists ro_create on public.ride_offers;
create policy ro_create on public.ride_offers for insert with check (
  family_id = auth.uid() and team_id in (select public.my_team_ids())
  and exists (select 1 from public.sessions s where s.id = session_id and s.team_id = ride_offers.team_id and s.starts_on >= current_date and s.status = 'scheduled'));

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
  where s.starts_on = for_day and s.status = 'scheduled' and r.driver is not null
  union all
  -- one-off drivers
  select 'driver', d.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         jsonb_build_object('one_off', true, 'driver_address', concat_ws(', ', d.street, coalesce(d.city, d.town)),
           'riders', jsonb_build_array(jsonb_build_object('family', f.family_name, 'players', q.riders::text || ' player(s)',
             'plan', 'pickup', 'where', concat_ws(', ', f.street, coalesce(f.city, f.town)), 'phone', f.phone, 'note', q.note)))
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families d on d.id = q.driver join families f on f.id = q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled' and q.status = 'taken'
  union all
  -- one-off riders: confirmed or still unfilled
  select case when q.status = 'taken' then 'rider' else 'unfilled' end, f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         case when q.status = 'taken' then jsonb_build_object('driver', d.family_name, 'driver_phone', d.phone) else '{}'::jsonb end
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families f on f.id = q.family_id left join families d on d.id = q.driver
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled'
  union all
  -- families who asked to be emailed about rides still needed on their teams
  select 'needed', f.id, s.starts_on, s.time_label, s.field, coalesce(p.address, s.field), t.name,
         jsonb_build_object('family', rf.family_name, 'players', q.riders, 'town', rf.town, 'note', q.note)
  from ride_requests q join sessions s on s.id = q.session_id join teams t on t.id = s.team_id
  join families rf on rf.id = q.family_id
  join family_teams ft on ft.team_id = q.team_id join families f on f.id = ft.family_id and f.id <> q.family_id
  left join parks p on p.key = public.park_of(s.field)
  where s.starts_on = for_day and s.status = 'scheduled' and q.status = 'open'
  )
  select x.k, u.email::text, f.family_name, x.d0, x.tl, x.fl, x.pk, x.tn, x.det
  from x join families f on f.id = x.fid join auth.users u on u.id = f.id
  where (case x.k when 'driver' then public.pref(f, 'remind_driver') when 'rider' then public.pref(f, 'remind_rider')
                  when 'unfilled' then public.pref(f, 'remind_unfilled') else public.pref(f, 'email_needed') end)
    and (coalesce(f.notify->>'when', 'evening') in (slot, 'both'));
end $$;
grant execute on function public.reminder_digest(text, date, text) to anon, authenticated;

