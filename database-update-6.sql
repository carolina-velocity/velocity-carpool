-- Teamtrek update 6: club logo uploads and club admins editing their own look.

-- public image bucket for club logos (images only, up to 2 MB; the app shrinks logos to 512px PNG before upload)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-logos', 'club-logos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

-- the Teamtrek owner can upload any logo; a club admin only into their own club's folder
drop policy if exists "club logos upload" on storage.objects;
create policy "club logos upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'club-logos'
  and (public.is_owner() or (storage.foldername(name))[1] in (select x::text from public.my_admin_clubs() x)));

-- club admins set their own logo, colors and motto (not the name, web name or plan)
create or replace function public.admin_save_brand(club uuid, v jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if club is null or not exists (select 1 from public.my_admin_clubs() x where x = club) then raise exception 'Admins of this club only'; end if;
  if coalesce(v->>'logo_url', '') <> '' and v->>'logo_url' !~ '^https://' and v->>'logo_url' <> 'crest.png' then
    raise exception 'The logo link must start with https://';
  end if;
  update clubs set
    motto = nullif(trim(v->>'motto'), ''),
    logo_url = nullif(trim(v->>'logo_url'), ''),
    color_primary = coalesce(nullif(v->>'color_primary', ''), color_primary),
    color_dark = coalesce(nullif(v->>'color_dark', ''), color_dark),
    color_accent = coalesce(nullif(v->>'color_accent', ''), color_accent)
  where id = club;
end $$;
grant execute on function public.admin_save_brand(uuid, jsonb) to authenticated;
revoke execute on function public.admin_save_brand(uuid, jsonb) from anon;
