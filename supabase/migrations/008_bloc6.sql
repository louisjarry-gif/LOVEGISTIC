-- =====================================================================
-- Lot 6 (retours de Louis, 12/12/2026)
-- Rôles, dépôts (K-Noisy / K-Montreuil) et transferts, superficie de stockage,
-- refacturation, kits et animations.
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- ---------- Rôles ----------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in
  ('admin','client','client_com','logistique','regisseur','commercial','chef_projet','animateur'));

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, first_name, last_name, role)
  values (
    new.id, new.email,
    coalesce(new.raw_app_meta_data->>'first_name', ''),
    coalesce(new.raw_app_meta_data->>'last_name', ''),
    case
      when lower(new.email) = 'louisjarry.pro@gmail.com' then 'admin'
      when new.raw_app_meta_data->>'role' in ('admin','client','client_com','logistique','regisseur','commercial','chef_projet','animateur')
        then new.raw_app_meta_data->>'role'
      else 'client'
    end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- Lecture seule : Commercial (Keemia) ; Animateur : aucun droit pour l'instant
create or replace function public.block_readonly() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() in ('commercial','animateur') then raise exception 'Accès en lecture seule'; end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.block_readonly() from public, anon, authenticated;

-- Peut faire des devis : admin, logistique, chef de projet
create or replace function public.can_quote() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin','logistique','chef_projet'), false)
$$;
-- Bureau Keemia (refacturation) : admin, logistique, commercial, chef de projet
create or replace function public.is_office() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin','logistique','commercial','chef_projet'), false)
$$;

drop policy if exists p_quotes_read on public.quotes;
create policy p_quotes_read on public.quotes for select to authenticated
  using (public.is_staff() or public.my_role() in ('commercial','chef_projet') or (public.my_role() = 'client' and status <> 'brouillon'));
drop policy if exists p_qlines_read on public.quote_lines;
create policy p_qlines_read on public.quote_lines for select to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_id
                 and (public.is_staff() or public.my_role() in ('commercial','chef_projet') or (public.my_role() = 'client' and q.status <> 'brouillon'))));
drop policy if exists p_rates_read on public.quote_rates;
create policy p_rates_read on public.quote_rates for select to authenticated using (public.can_quote());
drop policy if exists p_mov_read on public.stock_movements;
create policy p_mov_read on public.stock_movements for select to authenticated using (public.is_staff() or public.my_role() = 'chef_projet');

drop policy if exists budgets_write on public.budgets;
create policy budgets_write on public.budgets for all to authenticated
  using (public.my_role() in ('client','client_com','chef_projet','admin')) with check (public.my_role() in ('client','client_com','chef_projet','admin'));
drop policy if exists groups_write on public.request_groups;
create policy groups_write on public.request_groups for all to authenticated
  using (public.my_role() in ('client','client_com','chef_projet','admin')) with check (public.my_role() in ('client','client_com','chef_projet','admin'));
drop policy if exists p_sites_update on public.sites;
create policy p_sites_update on public.sites for update to authenticated
  using (created_by = auth.uid() or public.is_staff() or public.my_role() in ('client','client_com','chef_projet'));

-- ---------- Dépôts ----------
create table if not exists public.depots (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  address text not null default '',
  is_default boolean not null default false,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.depots enable row level security;
drop policy if exists depots_read on public.depots;
create policy depots_read on public.depots for select to authenticated using (true);
drop policy if exists depots_write on public.depots;
create policy depots_write on public.depots for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.depots to authenticated;
insert into public.depots(name, is_default, position) values ('K-Noisy', true, 1) on conflict (name) do nothing;
insert into public.depots(name, is_default, position) values ('K-Montreuil', false, 2) on conflict (name) do nothing;

create or replace function public.default_depot() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.depots where is_default order by position limit 1
$$;

-- Quantités dans les dépôts autres que le dépôt principal (le dépôt principal = le reste)
create table if not exists public.article_depots (
  article_id uuid not null references public.articles(id) on delete cascade,
  depot_id uuid not null references public.depots(id) on delete cascade,
  qty integer not null default 0 check (qty >= 0),
  primary key (article_id, depot_id)
);
alter table public.article_depots enable row level security;
drop policy if exists article_depots_read on public.article_depots;
create policy article_depots_read on public.article_depots for select to authenticated using (true);
grant select on public.article_depots to authenticated;

alter table public.article_units add column if not exists depot_id uuid references public.depots(id) on delete set null;
alter table public.requests add column if not exists depot_id uuid references public.depots(id) on delete set null;

create or replace view public.article_depot_stock with (security_invoker = true) as
with dd as (select public.default_depot() as id)
select u.article_id, coalesce(u.depot_id, (select id from dd)) as depot_id, count(*)::int as qty
  from public.article_units u join public.articles a on a.id = u.article_id and a.individualized
  where u.active and u.in_stock group by 1, 2
union all
select ad.article_id, ad.depot_id, ad.qty
  from public.article_depots ad join public.articles a on a.id = ad.article_id and not a.individualized
  where ad.qty > 0 and ad.depot_id <> (select id from dd)
union all
select a.id, (select id from dd),
  greatest(a.qty_good + a.qty_medium + a.qty_bad + a.qty_hs
    - coalesce((select sum(x.qty) from public.article_depots x where x.article_id = a.id and x.depot_id <> (select id from dd)), 0), 0)::int
  from public.articles a where not a.individualized;
grant select on public.article_depot_stock to authenticated;

-- Chaque mouvement de stock est appliqué au dépôt concerné :
-- dépôt fixé par la fonction appelante, sinon dépôt de la demande, sinon dépôt principal
create or replace function public.apply_depot_movement() returns trigger
language plpgsql security definer set search_path = public as $$
declare a public.articles; d uuid; dd uuid := public.default_depot(); cur int; tot int; excess int; r record; take int;
begin
  if new.kind = 'transfert' or dd is null then return new; end if;
  select * into a from public.articles where id = new.article_id;
  if not found then return new; end if;
  d := nullif(current_setting('lovegistic.depot', true), '')::uuid;
  if d is null and new.request_id is not null then select depot_id into d from public.requests where id = new.request_id; end if;
  d := coalesce(d, dd);
  if a.individualized then
    if new.unit_id is not null and new.qty > 0 then
      update public.article_units set depot_id = nullif(d, dd) where id = new.unit_id;
    end if;
    return new;
  end if;
  if d <> dd and new.qty <> 0 then
    insert into public.article_depots(article_id, depot_id, qty) values (a.id, d, greatest(new.qty, 0))
      on conflict (article_id, depot_id) do update set qty = greatest(public.article_depots.qty + new.qty, 0);
  end if;
  -- Le total des dépôts secondaires ne peut pas dépasser le stock réel
  tot := a.qty_good + a.qty_medium + a.qty_bad + a.qty_hs;
  select coalesce(sum(qty), 0) into cur from public.article_depots where article_id = a.id and depot_id <> dd;
  excess := cur - tot;
  for r in select * from public.article_depots where article_id = a.id and depot_id <> dd and qty > 0
           order by (depot_id = d), qty desc loop
    exit when excess <= 0;
    take := least(r.qty, excess);
    update public.article_depots set qty = qty - take where article_id = r.article_id and depot_id = r.depot_id;
    excess := excess - take;
  end loop;
  return new;
end $$;
revoke execute on function public.apply_depot_movement() from public, anon, authenticated;
drop trigger if exists trg_depot_movement on public.stock_movements;
create trigger trg_depot_movement after insert on public.stock_movements
  for each row execute function public.apply_depot_movement();

-- Transfert entre dépôts (Keemia)
create or replace function public.transfer_stock(p_article uuid, p_from uuid, p_to uuid, p_qty int, p_units uuid[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare a public.articles; dd uuid := public.default_depot(); v_avail int; n int; fname text; tname text;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  if p_from = p_to then raise exception 'Choisis deux dépôts différents'; end if;
  select * into a from public.articles where id = p_article for update;
  if not found then raise exception 'Article introuvable'; end if;
  select name into fname from public.depots where id = p_from;
  select name into tname from public.depots where id = p_to;
  if fname is null or tname is null then raise exception 'Dépôt inconnu'; end if;
  if a.individualized then
    update public.article_units set depot_id = nullif(p_to, dd)
      where article_id = p_article and id = any(coalesce(p_units, '{}')) and active and in_stock and coalesce(depot_id, dd) = p_from;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Aucune pièce à transférer'; end if;
  else
    n := coalesce(p_qty, 0);
    if n <= 0 then raise exception 'Quantité invalide'; end if;
    select coalesce(sum(qty), 0) into v_avail from public.article_depot_stock where article_id = p_article and depot_id = p_from;
    if v_avail < n then raise exception 'Seulement % pièce(s) à %', v_avail, fname; end if;
    if p_from <> dd then update public.article_depots set qty = qty - n where article_id = p_article and depot_id = p_from; end if;
    if p_to <> dd then
      insert into public.article_depots(article_id, depot_id, qty) values (p_article, p_to, n)
        on conflict (article_id, depot_id) do update set qty = public.article_depots.qty + n;
    end if;
  end if;
  insert into public.stock_movements(article_id, kind, qty, note)
    values (p_article, 'transfert', n, fname || ' → ' || tname);
end $$;

-- Dépôt d'une demande (préparation, mise à disposition, livraison au dépôt)
create or replace function public.set_request_depot(p_id uuid, p_depot uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_name text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() in ('client','chef_projet')) then raise exception 'Non autorisé'; end if;
  if r.depot_id is not distinct from p_depot then return; end if;
  if (r.kind <> 'depot' and r.status in ('preparee','en_livraison','livree','recuperee','terminee','annulee'))
     or (r.kind = 'depot' and r.status in ('terminee','annulee')) then
    raise exception 'Le dépôt ne peut plus être changé : le stock a déjà bougé';
  end if;
  select name into v_name from public.depots where id = coalesce(p_depot, public.default_depot());
  update public.requests set depot_id = p_depot, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'depot', 'Dépôt : ' || coalesce(v_name, '—'));
end $$;

-- Demandes en cours qui puisent dans un autre dépôt que le leur (transfert à prévoir)
create or replace function public.requests_needing_transfer()
returns table(request_id uuid, article_id uuid, needed int, at_depot int, elsewhere int)
language sql stable security definer set search_path = public as $$
  with dd as (select public.default_depot() as id),
  need as (
    select r.id as request_id, coalesce(r.depot_id, (select id from dd)) as depot_id, l.article_id, sum(l.qty_delivery)::int as needed
    from public.requests r join public.request_lines l on l.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation') and r.kind in ('evenement','retrait') and l.qty_delivery > 0
    group by 1, 2, 3)
  select n.request_id, n.article_id, n.needed,
    coalesce((select sum(s.qty) from public.article_depot_stock s where s.article_id = n.article_id and s.depot_id = n.depot_id), 0)::int,
    coalesce((select sum(s.qty) from public.article_depot_stock s where s.article_id = n.article_id and s.depot_id <> n.depot_id), 0)::int
  from need n
  where (select count(*) from public.depots where active) > 1
    and n.needed > coalesce((select sum(s.qty) from public.article_depot_stock s where s.article_id = n.article_id and s.depot_id = n.depot_id), 0)
    and coalesce((select sum(s.qty) from public.article_depot_stock s where s.article_id = n.article_id and s.depot_id <> n.depot_id), 0) > 0
$$;

-- ---------- Superficie de stockage ----------
alter table public.articles add column if not exists area_units integer check (area_units is null or area_units > 0);
alter table public.articles add column if not exists area_m2 numeric check (area_m2 is null or area_m2 >= 0);
insert into public.settings(key, value) values ('storage', '{"adjust_pct":0,"adjust_m2":0,"rate_m2":0,"rate_pallet":0}'::jsonb) on conflict do nothing;

-- m² occupés par n pièces d'un article (null = surface inconnue)
create or replace function public.article_area(a public.articles, n int) returns numeric
language sql immutable as $$
  select case
    when n <= 0 then 0
    when a.area_units > 0 and a.area_m2 is not null then ceil(n::numeric / a.area_units) * a.area_m2
    when a.length_cm > 0 and a.width_cm > 0 then n * a.length_cm * a.width_cm / 10000.0
    when a.diameter_cm > 0 then n * a.diameter_cm * a.diameter_cm / 10000.0
    else null end
$$;

-- Surface brute occupée par dépôt (stock présent au dépôt)
create or replace function public.storage_raw()
returns table(depot_id uuid, m2 numeric, missing int)
language sql stable security definer set search_path = public as $$
  select s.depot_id, coalesce(sum(public.article_area(a, s.qty)), 0),
    count(*) filter (where public.article_area(a, s.qty) is null)::int
  from public.article_depot_stock s join public.articles a on a.id = s.article_id
  where s.qty > 0 and a.active and not a.pending
  group by s.depot_id
$$;

-- Résumé pour l'affichage. Super Bock : total ajusté seulement. Keemia : détail, coût, dépôts.
create or replace function public.storage_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st jsonb; pct numeric; fix numeric; raw numeric; adj numeric; res jsonb; deps jsonb;
begin
  if public.my_role() is null or public.my_role() in ('regisseur','animateur') then raise exception 'Non autorisé'; end if;
  select value into st from public.settings where key = 'storage';
  pct := coalesce((st->>'adjust_pct')::numeric, 0); fix := coalesce((st->>'adjust_m2')::numeric, 0);
  select coalesce(sum(m2), 0) into raw from public.storage_raw();
  adj := raw * (1 + pct / 100) + fix;
  res := jsonb_build_object('m2', round(adj, 2), 'pallets', round(adj / 0.96, 1));
  if public.is_staff() or public.my_role() in ('commercial','chef_projet') then
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name,
        'raw', round(coalesce(s.m2, 0), 2),
        'm2', round(coalesce(s.m2, 0) * (1 + pct / 100) + case when raw > 0 then fix * coalesce(s.m2, 0) / raw else 0 end, 2),
        'missing', coalesce(s.missing, 0)) order by d.position), '[]'::jsonb)
      into deps from public.depots d left join public.storage_raw() s on s.depot_id = d.id where d.active;
    res := res || jsonb_build_object('raw', round(raw, 2), 'adjust_pct', pct, 'adjust_m2', fix,
      'rate_m2', coalesce((st->>'rate_m2')::numeric, 0), 'rate_pallet', coalesce((st->>'rate_pallet')::numeric, 0),
      'cost', round(adj * coalesce((st->>'rate_m2')::numeric, 0) + (adj / 0.96) * coalesce((st->>'rate_pallet')::numeric, 0), 2),
      'depots', deps);
  end if;
  return res;
end $$;

-- Pic mensuel (sert à la refacturation du stockage)
create table if not exists public.storage_months (
  month date primary key,
  peak_raw numeric not null default 0,
  peak_m2 numeric not null default 0,
  peak_at timestamptz,
  settings jsonb,
  fmp_at timestamptz,
  fmp_by uuid references public.profiles(id) on delete set null
);
alter table public.storage_months enable row level security;
drop policy if exists storage_months_read on public.storage_months;
create policy storage_months_read on public.storage_months for select to authenticated using (public.is_office());
grant select on public.storage_months to authenticated;

create or replace function public.record_storage_peak_now() returns void
language plpgsql security definer set search_path = public as $$
declare st jsonb; raw numeric; adj numeric; m date := date_trunc('month', now() at time zone 'Europe/Paris')::date;
begin
  select value into st from public.settings where key = 'storage';
  select coalesce(sum(m2), 0) into raw from public.storage_raw();
  adj := raw * (1 + coalesce((st->>'adjust_pct')::numeric, 0) / 100) + coalesce((st->>'adjust_m2')::numeric, 0);
  insert into public.storage_months(month, peak_raw, peak_m2, peak_at, settings) values (m, raw, adj, now(), st)
    on conflict (month) do update set
      peak_raw = case when excluded.peak_m2 > public.storage_months.peak_m2 then excluded.peak_raw else public.storage_months.peak_raw end,
      peak_at = case when excluded.peak_m2 > public.storage_months.peak_m2 then excluded.peak_at else public.storage_months.peak_at end,
      peak_m2 = greatest(public.storage_months.peak_m2, excluded.peak_m2),
      settings = excluded.settings;
end $$;
create or replace function public.record_storage_peak() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.record_storage_peak_now();
  return null;
end $$;
revoke execute on function public.record_storage_peak() from public, anon, authenticated;
drop trigger if exists trg_storage_peak_mov on public.stock_movements;
create trigger trg_storage_peak_mov after insert on public.stock_movements
  for each statement execute function public.record_storage_peak();
drop trigger if exists trg_storage_peak_art on public.articles;
create trigger trg_storage_peak_art after insert or update on public.articles
  for each statement execute function public.record_storage_peak();
drop trigger if exists trg_storage_peak_settings on public.settings;
create trigger trg_storage_peak_settings after insert or update on public.settings
  for each statement execute function public.record_storage_peak();

-- ---------- Refacturation : « affecté dans FMP » ----------
alter table public.quotes add column if not exists fmp_at timestamptz;
alter table public.quotes add column if not exists fmp_by uuid references public.profiles(id) on delete set null;

create or replace function public.set_fmp(p_kind text, p_id text, p_done boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or public.my_role() = 'chef_projet') then raise exception 'Non autorisé'; end if;
  if p_kind = 'quote' then
    update public.quotes set fmp_at = case when p_done then now() end, fmp_by = case when p_done then auth.uid() end
      where id = p_id::uuid and status = 'validee';
  elsif p_kind = 'storage' then
    update public.storage_months set fmp_at = case when p_done then now() end, fmp_by = case when p_done then auth.uid() end
      where month = p_id::date;
  else raise exception 'Type inconnu'; end if;
end $$;

-- ---------- Kits ----------
alter table public.articles add column if not exists is_kit boolean not null default false;
alter table public.articles add column if not exists kit_animations boolean not null default false;
create table if not exists public.kit_components (
  kit_id uuid not null references public.articles(id) on delete cascade,
  article_id uuid not null references public.articles(id) on delete restrict,
  qty integer not null default 1 check (qty > 0),
  return_mode text not null default 'doit' check (return_mode in ('doit','facultatif','non')),
  position integer not null default 0,
  primary key (kit_id, article_id),
  check (kit_id <> article_id)
);
alter table public.kit_components enable row level security;
drop policy if exists kit_components_read on public.kit_components;
create policy kit_components_read on public.kit_components for select to authenticated using (true);
drop policy if exists kit_components_write on public.kit_components;
create policy kit_components_write on public.kit_components for all to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.kit_components to authenticated;
drop trigger if exists trg_block_readonly on public.kit_components;
create trigger trg_block_readonly before insert or update or delete on public.kit_components
  for each row execute function public.block_readonly();

-- Monter des kits : les composants sont retirés du stock (bon, puis moyen, puis mauvais)
create or replace function public.build_kits(p_kit uuid, p_count int, p_depot uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare k public.articles; c record; a public.articles; need int; take int; st text; col text; avail int;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Nombre de kits invalide'; end if;
  select * into k from public.articles where id = p_kit for update;
  if not found or not k.is_kit then raise exception 'Cet article n''est pas un kit'; end if;
  if not exists (select 1 from public.kit_components where kit_id = p_kit) then raise exception 'Ajoute d''abord les composants du kit'; end if;
  perform set_config('lovegistic.depot', coalesce(p_depot, public.default_depot())::text, true);
  for c in select kc.*, ar.reference from public.kit_components kc join public.articles ar on ar.id = kc.article_id where kc.kit_id = p_kit loop
    select * into a from public.articles where id = c.article_id for update;
    if a.individualized then raise exception 'Le composant % est individualisé : retire l''individualisation ou retire-le du kit', a.reference; end if;
    need := c.qty * p_count;
    if a.qty_good + a.qty_medium + a.qty_bad < need then
      raise exception 'Stock insuffisant pour % : % nécessaire(s), % disponible(s)', a.reference, need, a.qty_good + a.qty_medium + a.qty_bad;
    end if;
    foreach st in array array['bon','moyen','mauvais'] loop
      exit when need <= 0;
      col := 'qty_' || case st when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end;
      execute format('select %I from public.articles where id = $1', col) into avail using a.id;
      take := least(avail, need);
      if take > 0 then
        execute format('update public.articles set %1$I = %1$I - $1, updated_at = now() where id = $2', col) using take, a.id;
        insert into public.stock_movements(article_id, kind, state, qty, note)
          values (a.id, 'kit_montage', st, -take, 'Montage de ' || p_count || ' kit(s) ' || k.reference);
        need := need - take;
      end if;
    end loop;
  end loop;
  update public.articles set qty_good = qty_good + p_count, updated_at = now() where id = p_kit;
  insert into public.stock_movements(article_id, kind, state, qty, note) values (p_kit, 'kit_montage', 'bon', p_count, p_count || ' kit(s) monté(s)');
end $$;

-- Démonter des kits : les composants reviennent en stock (état bon)
create or replace function public.dismantle_kits(p_kit uuid, p_count int, p_depot uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare k public.articles; c record;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Nombre de kits invalide'; end if;
  select * into k from public.articles where id = p_kit for update;
  if not found or not k.is_kit then raise exception 'Cet article n''est pas un kit'; end if;
  if k.qty_good < p_count then raise exception 'Seulement % kit(s) monté(s) en bon état', k.qty_good; end if;
  perform set_config('lovegistic.depot', coalesce(p_depot, public.default_depot())::text, true);
  update public.articles set qty_good = qty_good - p_count, updated_at = now() where id = p_kit;
  insert into public.stock_movements(article_id, kind, state, qty, note) values (p_kit, 'kit_demontage', 'bon', -p_count, p_count || ' kit(s) démonté(s)');
  for c in select * from public.kit_components where kit_id = p_kit loop
    update public.articles set qty_good = qty_good + c.qty * p_count, updated_at = now() where id = c.article_id and not individualized;
    if found then
      insert into public.stock_movements(article_id, kind, state, qty, note)
        values (c.article_id, 'kit_demontage', 'bon', c.qty * p_count, 'Démontage de ' || p_count || ' kit(s) ' || k.reference);
    end if;
  end loop;
end $$;

-- Ajustement manuel : on peut préciser le dépôt concerné
drop function if exists public.log_adjustment(uuid, jsonb, jsonb, text);
create or replace function public.log_adjustment(p_article uuid, p_before jsonb, p_after jsonb, p_note text, p_depot uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not public.is_staff() then raise exception 'Non autorisé'; end if;
  if p_depot is not null then perform set_config('lovegistic.depot', p_depot::text, true); end if;
  for k in select unnest(array['bon','moyen','mauvais','hs']) loop
    if coalesce((p_after->>k)::int,0) <> coalesce((p_before->>k)::int,0) then
      insert into public.stock_movements(article_id, kind, state, qty, note)
        values (p_article, 'ajustement', k, coalesce((p_after->>k)::int,0) - coalesce((p_before->>k)::int,0), coalesce(p_note,''));
    end if;
  end loop;
end $$;

-- Individualiser : les nouvelles unités gardent la répartition par dépôt
create or replace function public.individualize_article(p_article uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.articles; n int := 0; k text; c int; i int; d record; dd uuid := public.default_depot();
begin
  if not public.is_staff() then raise exception 'Non autorisé'; end if;
  select * into a from public.articles where id = p_article for update;
  if a.individualized then return; end if;
  if a.qty_good + a.qty_medium + a.qty_bad + a.qty_hs > 999 then raise exception 'Trop de pièces pour individualiser (999 max)'; end if;
  select coalesce(max(num),0) into n from public.article_units where article_id = p_article;
  foreach k in array array['bon','moyen','mauvais','hs'] loop
    c := case k when 'bon' then a.qty_good when 'moyen' then a.qty_medium when 'mauvais' then a.qty_bad else a.qty_hs end;
    for i in 1..c loop
      n := n + 1;
      insert into public.article_units(article_id, num, state) values (p_article, n, k);
    end loop;
  end loop;
  for d in select * from public.article_depots where article_id = p_article and depot_id <> dd and qty > 0 loop
    update public.article_units set depot_id = d.depot_id where id in (
      select id from public.article_units where article_id = p_article and active and in_stock and depot_id is null
      order by num desc limit d.qty);
  end loop;
  delete from public.article_depots where article_id = p_article;
  update public.articles set individualized = true, updated_at = now() where id = p_article;
  insert into public.stock_movements(article_id, kind, qty, note) values (p_article, 'ajustement', 0, 'Article individualisé (' || n || ' unités)');
end $$;

create or replace function public.unindividualize_article(p_article uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.articles; n_out int; dd uuid := public.default_depot();
begin
  if not public.is_staff() then raise exception 'Non autorisé'; end if;
  select * into a from public.articles where id = p_article for update;
  if not found then raise exception 'Article introuvable'; end if;
  if not a.individualized then return; end if;
  select count(*) into n_out from public.article_units where article_id = p_article and active and not in_stock;
  if n_out > 0 then raise exception 'Impossible : % pièce(s) sont encore sorties sur une demande. Attends leur retour.', n_out; end if;
  if exists (select 1 from public.request_lines rl join public.requests r on r.id = rl.request_id
             join public.article_units u on u.id = rl.unit_id
             where u.article_id = p_article and r.status in ('reservation','en_demande','en_preparation','preparee','en_livraison','livree','recuperee')) then
    raise exception 'Impossible : des demandes en cours réservent des références précises de cet article.';
  end if;
  delete from public.article_depots where article_id = p_article;
  insert into public.article_depots(article_id, depot_id, qty)
    select p_article, depot_id, count(*) from public.article_units
    where article_id = p_article and active and in_stock and depot_id is not null and depot_id <> dd group by depot_id;
  update public.articles set
    qty_good = (select count(*) from public.article_units where article_id = p_article and active and in_stock and state = 'bon'),
    qty_medium = (select count(*) from public.article_units where article_id = p_article and active and in_stock and state = 'moyen'),
    qty_bad = (select count(*) from public.article_units where article_id = p_article and active and in_stock and state = 'mauvais'),
    qty_hs = (select count(*) from public.article_units where article_id = p_article and active and in_stock and state = 'hs'),
    individualized = false, updated_at = now()
  where id = p_article;
  update public.article_units set active = false where article_id = p_article and active;
  insert into public.stock_movements(article_id, kind, qty, note) values (p_article, 'ajustement', 0, 'Individualisation retirée');
end $$;

create or replace function public.delete_budget(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('client','client_com','chef_projet','admin') then raise exception 'Non autorisé'; end if;
  if exists (select 1 from public.requests where budget_id = p_id) then
    update public.budgets set active = false where id = p_id;
    return 'archive';
  end if;
  delete from public.budgets where id = p_id;
  return 'supprime';
end $$;


create or replace function public.save_quote(p_id uuid, p_request uuid, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare q public.quotes; v_id uuid; x jsonb; i int := 0; v_total numeric := 0; v_req uuid := p_request;
begin
  if not public.can_quote() then raise exception 'Réservé à Keemia'; end if;
  if p_id is not null then
    select * into q from public.quotes where id = p_id for update;
    if not found then raise exception 'Devis introuvable'; end if;
    v_req := q.request_id;
  end if;
  if p_id is not null and q.status = 'brouillon' then
    v_id := p_id;
  else
    insert into public.quotes(request_id, version, status, replaces)
      values (v_req, coalesce((select max(version) from public.quotes where request_id = v_req), 0) + 1, 'brouillon',
              case when p_id is not null then p_id end)
      returning id into v_id;
  end if;
  delete from public.quote_lines where quote_id = v_id;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    insert into public.quote_lines(quote_id, category, subcategory, label, unit, qty, unit_price, position)
      values (v_id, x->>'category', coalesce(x->>'subcategory',''), coalesce(nullif(x->>'label',''), '—'), coalesce(x->>'unit','forfait'),
              coalesce((x->>'qty')::numeric, 0), coalesce((x->>'unit_price')::numeric, 0), i);
    v_total := v_total + coalesce((x->>'qty')::numeric, 0) * coalesce((x->>'unit_price')::numeric, 0);
    i := i + 1;
  end loop;
  update public.quotes set notes = coalesce(p_notes, ''), total_ht = round(v_total, 2), updated_at = now() where id = v_id;
  return v_id;
end $$;

create or replace function public.send_quote(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare q public.quotes; r public.requests;
begin
  if not public.can_quote() then raise exception 'Réservé à Keemia'; end if;
  select * into q from public.quotes where id = p_id for update;
  if q.status <> 'brouillon' then raise exception 'Ce devis a déjà été envoyé'; end if;
  if not exists (select 1 from public.quote_lines where quote_id = p_id) then raise exception 'Le devis est vide'; end if;
  update public.quotes set status = 'a_valider_sb', keemia_validated_by = auth.uid(), keemia_validated_at = now(), updated_at = now() where id = p_id;
  select * into r from public.requests where id = q.request_id;
  insert into public.request_events(request_id, kind, message)
    values (q.request_id, 'devis', 'Devis v' || q.version || ' validé par Keemia, en attente de validation Super Bock');
  perform public.notify(r.created_by, case when q.replaces is null then 'Nouveau devis à valider' else 'Devis modifié à valider' end,
    '#' || r.number || ' ' || r.title || ' · v' || q.version, '/devis/' || p_id);
  perform public.notify_role(array['client'], case when q.replaces is null then 'Nouveau devis à valider' else 'Devis modifié à valider' end,
    '#' || r.number || ' ' || r.title || ' · v' || q.version, '/devis/' || p_id, r.created_by);
end $$;

create or replace function public.delete_quote(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_quote() then raise exception 'Réservé à Keemia'; end if;
  if not exists (select 1 from public.quotes where id = p_id and status = 'brouillon') then
    raise exception 'Seul un brouillon peut être supprimé';
  end if;
  delete from public.quotes where id = p_id;
end $$;

create or replace function public.delete_request_group(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('client','client_com','chef_projet','admin') then raise exception 'Non autorisé'; end if;
  delete from public.request_groups where id = p_id;
end $$;

create or replace function public.save_request(p_id uuid, p_header jsonb, p_lines jsonb, p_submit boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.requests;
  v_id uuid := p_id;
  v_old_lines jsonb;
  v_diff jsonb;
  v_conf int;
  v_role text := public.my_role();
  v_new_status text;
  v_was_ack boolean := false;
  v_old_header jsonb;
  v_link text;
begin
  if v_role is null or v_role in ('commercial','animateur','regisseur') then raise exception 'Non autorisé'; end if;
  if v_role = 'client_com' and exists (select 1 from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) l
      join public.articles a on a.id = (l->>'article_id')::uuid where not (a.is_kit and a.kit_animations)) then
    raise exception 'Tu peux seulement demander des kits Animations';
  end if;
  if nullif(p_header->>'budget_id','') is null then raise exception 'Choisis le budget de la demande'; end if;
  if coalesce(p_header->>'kind','evenement') not in ('evenement','retrait') then raise exception 'Type de demande invalide'; end if;
  if jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'La demande doit contenir au moins un article';
  end if;

  if p_id is null then
    insert into public.requests(title, status, created_by, kind) values (p_header->>'title', 'reservation', auth.uid(), coalesce(p_header->>'kind','evenement'))
    returning id into v_id;
    v_new_status := case when p_submit then 'en_demande' else 'reservation' end;
  else
    select * into r from public.requests where id = p_id for update;
    if not found then raise exception 'Demande introuvable'; end if;
    if r.status in ('en_livraison','livree','recuperee','terminee','annulee') or r.kind not in ('evenement','retrait') then
      raise exception 'Cette demande ne peut plus être modifiée (statut : %)', r.status;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('article_id', article_id, 'unit_id', unit_id,
      'qty_delivery', qty_delivery, 'qty_pickup', qty_pickup)), '[]'::jsonb)
      into v_old_lines from public.request_lines where request_id = p_id;
    v_old_header := jsonb_build_object('delivery_at', r.delivery_at, 'pickup_at', r.pickup_at,
      'delivery_site_id', r.delivery_site_id, 'pickup_site_id', r.pickup_site_id,
      'has_delivery', r.has_delivery, 'has_pickup', r.has_pickup,
      'delivery_installation', r.delivery_installation, 'pickup_uninstallation', r.pickup_uninstallation);
    v_was_ack := r.status in ('en_preparation','preparee');
    if r.status = 'preparee' then
      perform public.revert_preparation(p_id);
    end if;
    v_new_status := case
      when r.status = 'reservation' and not p_submit then 'reservation'
      else 'en_demande' end;
  end if;

  -- Vérification de disponibilité (blocage en cas de conflit)
  select count(*) into v_conf from public.check_availability(
    p_lines, (p_header->>'delivery_at')::timestamptz, (p_header->>'pickup_at')::timestamptz,
    coalesce((p_header->>'has_pickup')::boolean, true), v_id)
  where coalesce((p_header->>'has_delivery')::boolean, true);
  -- Bloc 3 : un manque de stock ne bloque plus la demande (la préparation reste bloquée tant que le matériel manque)

  update public.requests set
    title = coalesce(p_header->>'title', title),
    kind = coalesce(p_header->>'kind', 'evenement'),
    budget_id = nullif(p_header->>'budget_id','')::uuid,
    group_id = nullif(p_header->>'group_id','')::uuid,
    depot_id = case when p_header ? 'depot_id' then nullif(p_header->>'depot_id','')::uuid else depot_id end,
    presentation_url = nullif(p_header->>'presentation_url',''),
    presentation_name = nullif(p_header->>'presentation_name',''),
    status = v_new_status,
    period_mode = coalesce(p_header->>'period_mode', 'periode'),
    has_delivery = coalesce((p_header->>'has_delivery')::boolean, true),
    has_pickup = coalesce((p_header->>'has_pickup')::boolean, true),
    delivery_site_id = case when p_header->>'kind' = 'retrait' then null else nullif(p_header->>'delivery_site_id','')::uuid end,
    delivery_at = (p_header->>'delivery_at')::timestamptz,
    delivery_installation = coalesce((p_header->>'delivery_installation')::boolean, false),
    delivery_comment = coalesce(p_header->>'delivery_comment',''),
    pickup_site_id = case when p_header->>'kind' = 'retrait' then null else nullif(p_header->>'pickup_site_id','')::uuid end,
    pickup_at = (p_header->>'pickup_at')::timestamptz,
    pickup_uninstallation = coalesce((p_header->>'pickup_uninstallation')::boolean, false),
    pickup_comment = coalesce(p_header->>'pickup_comment',''),
    comments = coalesce(p_header->>'comments',''),
    modified_since_ack = case when v_was_ack then true else modified_since_ack end,
    updated_at = now()
  where id = v_id;

  delete from public.request_lines where request_id = v_id;
  insert into public.request_lines(request_id, article_id, unit_id, qty_delivery, qty_pickup, comment, position)
  select v_id, (l->>'article_id')::uuid, nullif(l->>'unit_id','')::uuid,
    coalesce((l->>'qty_delivery')::int,0), coalesce((l->>'qty_pickup')::int,0), coalesce(l->>'comment',''), ord::int
  from jsonb_array_elements(p_lines) with ordinality as t(l, ord);

  v_link := '/demandes/' || v_id;
  if p_id is null then
    insert into public.request_events(request_id, kind, message)
      values (v_id, 'creation', case when p_submit then 'Demande créée et envoyée' else 'Pré-réservation créée' end);
    if p_submit then
      perform public.notify_role(array['logistique','admin'], 'Nouvelle demande',
        (select title from public.requests where id = v_id), v_link, auth.uid());
    end if;
  else
    v_diff := public.lines_diff(v_old_lines, p_lines);
    update public.requests set last_change = jsonb_build_object(
        'at', now(), 'by', auth.uid(), 'lines', v_diff, 'old_header', v_old_header, 'previous_status', r.status)
      where id = v_id;
    insert into public.request_events(request_id, kind, message, data)
      values (v_id, 'modification',
        case when v_was_ack then 'Demande modifiée : elle repasse en « en demande »'
             when r.status = 'reservation' and p_submit then 'Pré-réservation envoyée à Keemia'
             else 'Demande modifiée' end,
        jsonb_build_object('lines', v_diff, 'old_header', v_old_header, 'previous_status', r.status));
    if v_new_status = 'en_demande' then
      perform public.notify_role(array['logistique','admin'],
        case when r.status = 'reservation' then 'Nouvelle demande' else 'Demande modifiée' end,
        (select title from public.requests where id = v_id), v_link, auth.uid());
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.set_request_status(p_id uuid, p_status text, p_message text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_label text; v_link text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if public.my_role() in ('commercial','animateur') then raise exception 'Accès en lecture seule'; end if;
  if p_status = 'annulee' then
    if r.status in ('livree','recuperee','terminee') then raise exception 'Trop tard pour annuler'; end if;
    if r.kind = 'depot' and not public.is_staff() and r.created_by <> auth.uid() and public.my_role() not in ('client','chef_projet') then raise exception 'Non autorisé'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() in ('client','chef_projet')) then raise exception 'Non autorisé'; end if;
    if r.status in ('preparee','en_livraison') then perform public.revert_preparation(p_id); end if;
  elsif not public.is_staff() then
    raise exception 'Réservé à la logistique';
  elsif not (
    (r.status = 'en_demande' and p_status = 'en_preparation') or
    (r.status = 'en_livraison' and p_status = 'livree' and r.kind = 'evenement') or
    (r.status = 'preparee' and r.kind = 'retrait' and p_status = 'livree' and r.has_pickup) or
    (r.status = 'preparee' and r.kind = 'retrait' and p_status = 'terminee' and not r.has_pickup) or
    (r.status = 'livree' and p_status = 'recuperee' and r.has_pickup) or
    (r.status = 'livree' and p_status = 'terminee' and not r.has_pickup) or
    (r.status = 'en_preparation' and p_status = 'recuperee' and not r.has_delivery)
  ) then
    raise exception 'Changement de statut impossible (% vers %)', r.status, p_status;
  end if;

  update public.requests set status = p_status, updated_at = now(),
    modified_since_ack = case when p_status = 'en_preparation' then false else modified_since_ack end
  where id = p_id;

  v_label := case
    when r.kind = 'retrait' and p_status = 'livree' then 'Matériel récupéré au dépôt par le client'
    when r.kind = 'retrait' and p_status = 'terminee' and r.status = 'preparee' then 'Matériel récupéré au dépôt, demande clôturée'
    when r.kind = 'retrait' and p_status = 'recuperee' then 'Matériel rapporté au dépôt, retour à contrôler'
    else case p_status
    when 'en_preparation' then 'Demande prise en compte par Keemia'
    when 'livree' then 'Matériel livré' when 'en_livraison' then 'Livraison en cours'
    when 'recuperee' then 'Matériel récupéré sur site'
    when 'terminee' then 'Demande terminée'
    when 'annulee' then 'Demande annulée' else p_status end end;
  insert into public.request_events(request_id, kind, message) values (p_id, p_status, v_label || coalesce(nullif(' : ' || p_message, ' : '), ''));
  v_link := '/demandes/' || p_id;
  if r.created_by <> auth.uid() then
    perform public.notify(r.created_by, v_label, r.title, v_link);
  end if;
  if p_status = 'annulee' then
    perform public.notify_role(array['logistique','admin'], v_label, r.title, v_link, auth.uid());
  end if;
end $$;

create or replace function public.validate_return(p_id uuid, p_returns jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; x jsonb; l public.request_lines; art public.articles; k text; v int; ux jsonb; v_line uuid;
  v_summary jsonb := '[]'::jsonb; v_planned int; v_back int; c record; cx jsonb; v_got int; v_kits int; v_ecart boolean;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'recuperee' then raise exception 'La demande doit être « récupérée »'; end if;

  for x in select * from jsonb_array_elements(p_returns) loop
    if x ? 'line_id' and nullif(x->>'line_id','') is not null then
      select * into l from public.request_lines where id = (x->>'line_id')::uuid and request_id = p_id;
      v_line := l.id;
    else
      insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, added_at_return, comment, position)
        values (p_id, (x->>'article_id')::uuid, 0, 0, true, coalesce(x->>'comment',''), 999)
        returning * into l;
      v_line := l.id;
    end if;
    select * into art from public.articles where id = l.article_id for update;
    v_back := 0;
    if art.is_kit then
      -- Kits revenus complets : remis en stock comme kits ; le reste revient pièce par pièce
      v_kits := least(greatest(coalesce((x->>'kits')::int, 0), 0), l.qty_pickup);
      if v_kits > 0 then
        update public.articles set qty_good = qty_good + v_kits, updated_at = now() where id = art.id;
        insert into public.stock_movements(article_id, request_id, kind, state, qty, note) values (art.id, p_id, 'retour', 'bon', v_kits, 'Kits complets');
      end if;
      v_ecart := false;
      for c in select kc.*, ca.reference, ca.name_fr from public.kit_components kc join public.articles ca on ca.id = kc.article_id where kc.kit_id = art.id loop
        cx := coalesce(x->'components'->(c.article_id::text), '{}'::jsonb);
        v_got := 0;
        for k in select unnest(array['bon','moyen','mauvais','hs']) loop
          v := greatest(coalesce((cx->>k)::int, 0), 0);
          if v > 0 then
            execute format('update public.articles set %1$I = %1$I + $1, updated_at = now() where id = $2 and not individualized',
              'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end) using v, c.article_id;
            insert into public.stock_movements(article_id, request_id, kind, state, qty, note) values (c.article_id, p_id, 'retour', k, v, 'Kit ' || art.reference);
            v_got := v_got + v;
            if k <> 'bon' then v_ecart := true; end if;
          end if;
        end loop;
        if c.return_mode = 'doit' and v_got < (l.qty_pickup - v_kits) * c.qty then v_ecart := true; end if;
      end loop;
      update public.request_lines set returned = x where id = v_line;
      if v_ecart then
        v_summary := v_summary || jsonb_build_object('reference', art.reference, 'name', art.name_fr,
          'planned', l.qty_pickup, 'returned', v_kits, 'detail', x, 'added', false, 'kit', true);
      end if;
      continue;
    end if;
    if art.individualized then
      for ux in select * from jsonb_array_elements(coalesce(x->'units','[]'::jsonb)) loop
        if coalesce((ux->>'returned')::boolean, false) then
          update public.article_units set in_stock = true, state = coalesce(ux->>'state', state) where id = (ux->>'id')::uuid;
          insert into public.stock_movements(article_id, unit_id, request_id, kind, state, qty)
            values (art.id, (ux->>'id')::uuid, p_id, 'retour', ux->>'state', 1);
          v_back := v_back + 1;
        end if;
      end loop;
    else
      for k in select unnest(array['bon','moyen','mauvais','hs']) loop
        v := coalesce((x->>k)::int, 0);
        if v > 0 then
          execute format('update public.articles set %1$I = %1$I + $1, updated_at = now() where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end) using v, art.id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty) values (art.id, p_id, 'retour', k, v);
          v_back := v_back + v;
        end if;
      end loop;
    end if;
    update public.request_lines set returned = x where id = v_line;
    v_planned := l.qty_pickup;
    if v_back <> v_planned or coalesce((x->>'moyen')::int,0) + coalesce((x->>'mauvais')::int,0) + coalesce((x->>'hs')::int,0) > 0
       or l.added_at_return then
      v_summary := v_summary || jsonb_build_object('reference', art.reference, 'name', art.name_fr,
        'planned', v_planned, 'returned', v_back, 'detail', x, 'added', l.added_at_return);
    end if;
  end loop;

  update public.requests set status = 'terminee', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message, data)
    values (p_id, 'retour', case when jsonb_array_length(v_summary) = 0 then 'Retour validé, conforme'
      else 'Retour validé avec ' || jsonb_array_length(v_summary) || ' écart(s)' end, jsonb_build_object('ecarts', v_summary));
  perform public.notify(r.created_by,
    case when jsonb_array_length(v_summary) = 0 then 'Retour conforme' else 'Retour avec écarts' end,
    '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

create or replace function public.revert_return(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; k text; v int; ux jsonb; col text; cur int; cx record;
begin
  for l in select rl.*, a.individualized, a.is_kit from public.request_lines rl join public.articles a on a.id = rl.article_id
           where rl.request_id = p_request and rl.returned is not null loop
    if l.is_kit then
      v := coalesce((l.returned->>'kits')::int, 0);
      if v > 0 then
        select qty_good into cur from public.articles where id = l.article_id for update;
        if cur < v then raise exception 'Impossible d''annuler le retour : les kits ont déjà bougé depuis'; end if;
        update public.articles set qty_good = qty_good - v, updated_at = now() where id = l.article_id;
        insert into public.stock_movements(article_id, request_id, kind, state, qty, note) values (l.article_id, p_request, 'annulation_retour', 'bon', -v, 'Retour annulé');
      end if;
      for cx in select key, value from jsonb_each(coalesce(l.returned->'components', '{}'::jsonb)) loop
        for k in select unnest(array['bon','moyen','mauvais','hs']) loop
          v := coalesce((cx.value->>k)::int, 0);
          if v > 0 then
            col := 'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end;
            execute format('select %I from public.articles where id = $1 for update', col) into cur using cx.key::uuid;
            if cur < v then raise exception 'Impossible d''annuler le retour : le stock d''un composant a déjà bougé depuis'; end if;
            execute format('update public.articles set %1$I = %1$I - $1, updated_at = now() where id = $2', col) using v, cx.key::uuid;
            insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
              values (cx.key::uuid, p_request, 'annulation_retour', k, -v, 'Retour annulé');
          end if;
        end loop;
      end loop;
      update public.request_lines set returned = null where id = l.id;
      continue;
    end if;
    if l.individualized then
      for ux in select * from jsonb_array_elements(coalesce(l.returned->'units','[]'::jsonb)) loop
        if coalesce((ux->>'returned')::boolean, false) then
          update public.article_units set in_stock = false where id = (ux->>'id')::uuid;
          insert into public.stock_movements(article_id, unit_id, request_id, kind, state, qty, note)
            values (l.article_id, (ux->>'id')::uuid, p_request, 'annulation_retour', ux->>'state', -1, 'Retour annulé');
        end if;
      end loop;
    else
      for k in select unnest(array['bon','moyen','mauvais','hs']) loop
        v := coalesce((l.returned->>k)::int, 0);
        if v > 0 then
          col := 'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end;
          execute format('select %I from public.articles where id = $1 for update', col) into cur using l.article_id;
          if cur < v then
            raise exception 'Impossible d''annuler le retour : le stock « % » de cet article a déjà été modifié depuis', k;
          end if;
          execute format('update public.articles set %1$I = %1$I - $1, updated_at = now() where id = $2', col) using v, l.article_id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (l.article_id, p_request, 'annulation_retour', k, -v, 'Retour annulé');
        end if;
      end loop;
    end if;
    if l.added_at_return then
      delete from public.request_lines where id = l.id;
    else
      update public.request_lines set returned = null where id = l.id;
    end if;
  end loop;
end $$;

create or replace function public.validate_preparation(p_id uuid, p_alloc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_rows int; r public.requests; a jsonb; l public.request_lines; art public.articles; k text; v int; u text; n int;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'en_preparation' then raise exception 'La demande doit être « en préparation »'; end if;

  for a in select * from jsonb_array_elements(p_alloc) loop
    select * into l from public.request_lines where id = (a->>'line_id')::uuid and request_id = p_id;
    if not found then raise exception 'Ligne inconnue'; end if;
    if l.qty_delivery = 0 then continue; end if;
    select * into art from public.articles where id = l.article_id for update;
    if art.pending then raise exception 'Valide d''abord la nouvelle référence proposée « % » dans le stock', art.name_fr; end if;
    if art.individualized then
      n := 0;
      for u in select jsonb_array_elements_text(coalesce(a->'units','[]'::jsonb)) loop
        update public.article_units set in_stock = false where id = u::uuid and article_id = art.id and in_stock;
        if not found then raise exception 'Unité % déjà sortie', u; end if;
        insert into public.stock_movements(article_id, unit_id, request_id, kind, qty) values (art.id, u::uuid, p_id, 'sortie', -1);
        n := n + 1;
      end loop;
      if n <> l.qty_delivery then raise exception 'Nombre d''unités différent de la quantité demandée pour %', art.reference; end if;
      update public.request_lines set prepared = jsonb_build_object('units', a->'units') where id = l.id;
    else
      n := 0;
      for k in select unnest(array['bon','moyen','mauvais']) loop
        v := coalesce((a->>k)::int, 0);
        if v < 0 then raise exception 'Quantité négative'; end if;
        if v > 0 then
          execute format('update public.articles set %1$I = %1$I - $1, last_use = current_date, updated_at = now() where id = $2 and %1$I >= $1',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) using v, art.id;
          get diagnostics v_rows = row_count;
          if v_rows = 0 then raise exception 'Stock insuffisant pour % (%)', art.reference, k; end if;
          insert into public.stock_movements(article_id, request_id, kind, state, qty) values (art.id, p_id, 'sortie', k, -v);
          n := n + v;
        end if;
      end loop;
      if n <> l.qty_delivery then raise exception 'Répartition différente de la quantité demandée pour %', art.reference; end if;
      update public.request_lines set prepared = jsonb_build_object('bon', coalesce((a->>'bon')::int,0),
        'moyen', coalesce((a->>'moyen')::int,0), 'mauvais', coalesce((a->>'mauvais')::int,0)) where id = l.id;
    end if;
  end loop;

  if exists (select 1 from public.request_lines where request_id = p_id and qty_delivery > 0 and prepared is null) then
    raise exception 'Toutes les lignes doivent être préparées';
  end if;

  update public.articles set last_use = current_date
    where id in (select article_id from public.request_lines where request_id = p_id);
  update public.requests set status = 'preparee', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'preparee', 'Préparation validée, stock déduit');
  perform public.notify(r.created_by, 'Préparation terminée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

-- Lecture seule (Commercial, Animateur) sur les nouvelles tables
do $$ declare t text; begin
  foreach t in array array['requests','request_lines','sites','site_favorites','quotes','quote_lines','articles','article_units','photos','budgets','request_groups','kit_components','depots'] loop
    execute format('drop trigger if exists trg_block_readonly on public.%I', t);
    execute format('create trigger trg_block_readonly before insert or update or delete on public.%I for each row execute function public.block_readonly()', t);
  end loop;
end $$;

grant execute on all functions in schema public to authenticated;
revoke execute on function public.apply_depot_movement() from public, anon, authenticated;
revoke execute on function public.record_storage_peak() from public, anon, authenticated;
revoke execute on function public.block_readonly() from public, anon, authenticated;
revoke execute on function public.answer_quote_by_token(text, boolean, text, text) from public, anon, authenticated;

-- Premier relevé de surface du mois
select public.record_storage_peak_now();

notify pgrst, 'reload schema';

