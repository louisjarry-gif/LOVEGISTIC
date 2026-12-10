-- =====================================================================
-- Bloc de modifications n°4 (Louis, 10/12/2026)
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- Supprimer un véhicule ne casse pas l'historique (le libellé reste sur la livraison)
alter table public.request_assignments drop constraint if exists request_assignments_vehicle_id_fkey;
alter table public.request_assignments add constraint request_assignments_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles(id) on delete set null;

-- ---------- Catégories et sous-catégories gérées dans l'Admin ----------
create table if not exists public.categories (
  code text primary key,
  name_fr text not null,
  name_en text not null default '',
  name_pt text not null default '',
  position integer not null default 0
);
create table if not exists public.subcategories (
  id uuid primary key default gen_random_uuid(),
  category text not null references public.categories(code) on update cascade on delete cascade,
  name text not null,
  unique (category, name)
);

insert into public.categories(code, name_fr, name_en, name_pt, position) values
  ('BAR VISIBILITY','Visibilité bar','Bar visibility','Visibilidade de bar',1),
  ('DRINKS','Boissons','Drinks','Bebidas',2),
  ('FURNITURES','Mobilier','Furniture','Mobiliário',3),
  ('GOODIES','Goodies','Goodies','Brindes',4),
  ('OUTFIT','Textile','Outfit','Vestuário',5),
  ('POS ADVERTISING','PLV','POS advertising','Publicidade PDV',6),
  ('SIGN','Signalétique','Signs','Sinalética',7),
  ('TECH','Technique','Tech','Técnica',8),
  ('OTHER','Autre','Other','Outros',9)
on conflict (code) do nothing;
-- catégories utilisées par des articles mais inconnues
insert into public.categories(code, name_fr, position)
select distinct a.category, initcap(a.category), 50 from public.articles a
where a.category <> '' and not exists (select 1 from public.categories c where c.code = a.category)
on conflict (code) do nothing;
insert into public.subcategories(category, name)
select distinct category, subcategory from public.articles where subcategory <> '' and category <> ''
on conflict (category, name) do nothing;

-- Toute sous-catégorie utilisée par un article est ajoutée à la liste
create or replace function public.sync_subcategory() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.category,'') <> '' then
    insert into public.categories(code, name_fr, position) values (new.category, initcap(new.category), 50) on conflict (code) do nothing;
    if coalesce(new.subcategory,'') <> '' then
      insert into public.subcategories(category, name) values (new.category, new.subcategory) on conflict (category, name) do nothing;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists articles_sync_subcategory on public.articles;
create trigger articles_sync_subcategory after insert or update of category, subcategory on public.articles
  for each row execute function public.sync_subcategory();

alter table public.categories enable row level security;
alter table public.subcategories enable row level security;
drop policy if exists "categories_read" on public.categories;
create policy "categories_read" on public.categories for select to authenticated using (true);
drop policy if exists "categories_admin" on public.categories;
create policy "categories_admin" on public.categories for all to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
drop policy if exists "subcategories_read" on public.subcategories;
create policy "subcategories_read" on public.subcategories for select to authenticated using (true);
drop policy if exists "subcategories_staff_insert" on public.subcategories;
create policy "subcategories_staff_insert" on public.subcategories for insert to authenticated with check (public.is_staff());
grant select, insert, update, delete on public.categories, public.subcategories to authenticated;

-- Renommer une sous-catégorie (met à jour les articles)
create or replace function public.rename_subcategory(p_category text, p_old text, p_new text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := upper(trim(coalesce(p_new,'')));
begin
  if public.my_role() <> 'admin' then raise exception 'Réservé à l''administrateur'; end if;
  if v = '' then raise exception 'Nom vide'; end if;
  if v = p_old then return; end if;
  insert into public.subcategories(category, name) values (p_category, v) on conflict (category, name) do nothing;
  update public.articles set subcategory = v, updated_at = now() where category = p_category and subcategory = p_old;
  delete from public.subcategories where category = p_category and name = p_old;
end $$;

-- Supprimer une sous-catégorie / une catégorie : seulement si aucun article ne l'utilise
create or replace function public.delete_subcategory(p_category text, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if public.my_role() <> 'admin' then raise exception 'Réservé à l''administrateur'; end if;
  select count(*) into n from public.articles where category = p_category and subcategory = p_name and active;
  if n > 0 then raise exception 'Impossible : % article(s) utilisent encore cette sous-catégorie. Change-les d''abord ou renomme la sous-catégorie.', n; end if;
  delete from public.subcategories where category = p_category and name = p_name;
end $$;
create or replace function public.delete_category(p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if public.my_role() <> 'admin' then raise exception 'Réservé à l''administrateur'; end if;
  select count(*) into n from public.articles where category = p_code and active;
  if n > 0 then raise exception 'Impossible : % article(s) sont encore dans cette catégorie. Déplace-les d''abord.', n; end if;
  delete from public.categories where code = p_code;
end $$;
grant execute on function public.rename_subcategory(text, text, text) to authenticated;
grant execute on function public.delete_subcategory(text, text) to authenticated;
grant execute on function public.delete_category(text) to authenticated;
revoke execute on function public.sync_subcategory() from public, anon, authenticated;

notify pgrst, 'reload schema';
