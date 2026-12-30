-- À coller dans Supabase > SQL Editor, APRÈS avoir créé le compte des employés.
-- Peut être relancé sans perdre de données.

create table if not exists public.docs (
  collection text not null,
  id text not null,
  data jsonb not null,
  maj timestamptz not null default now(),
  primary key (collection, id)
);
create table if not exists public.employes (uid uuid primary key references auth.users(id) on delete cascade);
alter table public.docs enable row level security;
alter table public.employes enable row level security;
revoke all on public.employes from anon, authenticated;

-- Autorise le compte employé (le seul compte existant à ce moment).
do $$
begin
  if not exists (select 1 from public.employes) then
    if (select count(*) from auth.users) <> 1 then
      raise exception 'Il faut exactement un compte dans Authentication > Users. Creez le compte employes, puis relancez.';
    end if;
    insert into public.employes select id from auth.users;
  end if;
end $$;

create or replace function public.est_employe() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.employes where uid = (select auth.uid())) $$;
revoke all on function public.est_employe() from public;
grant execute on function public.est_employe() to anon, authenticated;

-- Tout le monde lit le catalogue ; seuls les employés écrivent.
grant select on public.docs to anon, authenticated;
grant insert, update, delete on public.docs to authenticated;
drop policy if exists "lecture" on public.docs;
drop policy if exists "ajout" on public.docs;
drop policy if exists "modification" on public.docs;
drop policy if exists "suppression" on public.docs;
create policy "lecture" on public.docs for select to anon, authenticated
  using (collection in ('vehicles', 'equipe', 'settings') or (select public.est_employe()));
create policy "ajout" on public.docs for insert to authenticated with check ((select public.est_employe()));
create policy "modification" on public.docs for update to authenticated
  using ((select public.est_employe())) with check ((select public.est_employe()));
create policy "suppression" on public.docs for delete to authenticated using ((select public.est_employe()));

-- Mise à jour en direct.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'docs') then
    alter publication supabase_realtime add table public.docs;
  end if;
end $$;

-- Photos : visibles par tous, envoyées et supprimées par les employés.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
drop policy if exists "photos lecture employes" on storage.objects;
drop policy if exists "photos ajout employes" on storage.objects;
drop policy if exists "photos suppression employes" on storage.objects;
create policy "photos lecture employes" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (select public.est_employe()));
create policy "photos ajout employes" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select public.est_employe()));
create policy "photos suppression employes" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select public.est_employe()));
