-- =====================================================================
-- LOVEGISTIC : schéma de base (étape 1)
-- À exécuter une seule fois dans Supabase > SQL Editor.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Profils utilisateurs
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  first_name text default '',
  last_name text default '',
  phone text default '',
  role text not null default 'client' check (role in ('admin','client','logistique')),
  email_notifications boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin','logistique'), false)
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

-- Création automatique du profil quand un compte est créé (invitation)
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
      when new.raw_app_meta_data->>'role' in ('admin','client','logistique') then new.raw_app_meta_data->>'role'
      else 'client'
    end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Articles, unités individualisées, photos
-- ---------------------------------------------------------------------
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  name_fr text not null default '',
  name_en text not null default '',
  name_pt text not null default '',
  category text not null default '',
  subcategory text not null default '',
  conditioning text default '',      -- Conditionnement / état / DLUO
  comment text default '',
  instruction text default '',
  dluo date,
  individualized boolean not null default false,
  qty_good integer not null default 0 check (qty_good >= 0),
  qty_medium integer not null default 0 check (qty_medium >= 0),
  qty_bad integer not null default 0 check (qty_bad >= 0),
  qty_hs integer not null default 0 check (qty_hs >= 0),
  alert_threshold integer,
  last_use date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.article_units (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  num integer not null check (num between 1 and 999),
  state text not null default 'bon' check (state in ('bon','moyen','mauvais','hs')),
  in_stock boolean not null default true,
  comment text default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (article_id, num)
);

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references public.articles(id) on delete cascade,
  unit_id uuid references public.article_units(id) on delete cascade,
  url text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

-- Quantités physiquement en stock (articles individualisés : calcul depuis les unités)
create or replace view public.article_stock with (security_invoker = true) as
select a.id as article_id,
  case when a.individualized then coalesce(u.good,0) else a.qty_good end as good,
  case when a.individualized then coalesce(u.medium,0) else a.qty_medium end as medium,
  case when a.individualized then coalesce(u.bad,0) else a.qty_bad end as bad,
  case when a.individualized then coalesce(u.hs,0) else a.qty_hs end as hs
from public.articles a
left join (
  select article_id,
    count(*) filter (where state='bon') as good,
    count(*) filter (where state='moyen') as medium,
    count(*) filter (where state='mauvais') as bad,
    count(*) filter (where state='hs') as hs
  from public.article_units where active and in_stock group by article_id
) u on u.article_id = a.id;

-- ---------------------------------------------------------------------
-- Sites (lieux de livraison / récupération) et favoris
-- ---------------------------------------------------------------------
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null,
  postal_code text default '',
  city text default '',
  contact_name text not null,
  phone text not null,
  hours text not null,
  email text default '',
  comments text default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.site_favorites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  primary key (user_id, site_id)
);

-- ---------------------------------------------------------------------
-- Demandes (requests)
-- ---------------------------------------------------------------------
-- Statuts :
--   reservation      : pré-réservation SuperBock (bloque le stock, pas encore envoyée)
--   en_demande       : envoyée à Keemia
--   en_preparation   : prise en compte par Keemia
--   preparee         : préparation validée (stock déduit) = en attente de livraison
--   livree           : livrée
--   recuperee        : récupérée sur site, contrôle retour à faire
--   terminee         : retour validé (stock réintégré) ou livraison sans retour
--   annulee
create sequence if not exists public.request_number_seq start 1001;

create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique default nextval('public.request_number_seq'),
  title text not null,
  status text not null default 'reservation' check (status in
    ('reservation','en_demande','en_preparation','preparee','livree','recuperee','terminee','annulee')),
  period_mode text not null default 'periode' check (period_mode in ('periode','ponctuelle')),
  has_delivery boolean not null default true,
  has_pickup boolean not null default true,
  delivery_site_id uuid references public.sites(id),
  delivery_at timestamptz,
  delivery_installation boolean not null default false,
  delivery_comment text default '',
  pickup_site_id uuid references public.sites(id),
  pickup_at timestamptz,
  pickup_uninstallation boolean not null default false,
  pickup_comment text default '',
  comments text default '',
  modified_since_ack boolean not null default false,
  last_change jsonb,
  created_by uuid not null references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (has_delivery or has_pickup)
);

create table if not exists public.request_lines (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  article_id uuid not null references public.articles(id),
  unit_id uuid references public.article_units(id),
  qty_delivery integer not null default 0 check (qty_delivery >= 0),
  qty_pickup integer not null default 0 check (qty_pickup >= 0),
  comment text default '',
  -- préparation : répartition par état (ou unités attribuées) décidée par Keemia
  prepared jsonb,
  -- retour : quantités revenues par état
  returned jsonb,
  added_at_return boolean not null default false,
  position integer not null default 0
);

create table if not exists public.request_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  user_id uuid references public.profiles(id) default auth.uid(),
  kind text not null,
  message text default '',
  data jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  unit_id uuid references public.article_units(id) on delete set null,
  request_id uuid references public.requests(id) on delete set null,
  kind text not null,              -- sortie, retour, ajustement, annulation_preparation
  state text,                      -- bon, moyen, mauvais, hs
  qty integer not null,
  note text default '',
  user_id uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text default '',
  link text default '',
  read_at timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null
);
insert into public.settings(key, value) values ('alert_emails', '[]'::jsonb) on conflict do nothing;

create index if not exists idx_lines_request on public.request_lines(request_id);
create index if not exists idx_lines_article on public.request_lines(article_id);
create index if not exists idx_events_request on public.request_events(request_id);
create index if not exists idx_notif_user on public.notifications(user_id, read_at);
create index if not exists idx_photos_article on public.photos(article_id);
create index if not exists idx_units_article on public.article_units(article_id);
create index if not exists idx_mov_article on public.stock_movements(article_id);

-- ---------------------------------------------------------------------
-- Sécurité (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.articles enable row level security;
alter table public.article_units enable row level security;
alter table public.photos enable row level security;
alter table public.sites enable row level security;
alter table public.site_favorites enable row level security;
alter table public.requests enable row level security;
alter table public.request_lines enable row level security;
alter table public.request_events enable row level security;
alter table public.stock_movements enable row level security;
alter table public.notifications enable row level security;
alter table public.settings enable row level security;

-- Profils : chacun voit les profils actifs (pour afficher les noms), modifie le sien ; l'admin modifie tout
drop policy if exists p_profiles_read on public.profiles;
create policy p_profiles_read on public.profiles for select to authenticated using (true);
drop policy if exists p_profiles_update_self on public.profiles;
create policy p_profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- Empêche un non-admin de changer son propre rôle
create or replace function public.protect_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- auth.uid() is null for the server (service key) and the SQL editor: allowed
  if (new.role is distinct from old.role or new.active is distinct from old.active)
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'Seul un administrateur peut changer un rôle';
  end if;
  return new;
end $$;
drop trigger if exists trg_protect_role on public.profiles;
create trigger trg_protect_role before update on public.profiles
  for each row execute function public.protect_role();

-- Stock : lecture pour tous les connectés, écriture Keemia / admin
drop policy if exists p_articles_read on public.articles;
create policy p_articles_read on public.articles for select to authenticated using (true);
drop policy if exists p_articles_write on public.articles;
create policy p_articles_write on public.articles for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists p_units_read on public.article_units;
create policy p_units_read on public.article_units for select to authenticated using (true);
drop policy if exists p_units_write on public.article_units;
create policy p_units_write on public.article_units for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists p_photos_read on public.photos;
create policy p_photos_read on public.photos for select to authenticated using (true);
drop policy if exists p_photos_write on public.photos;
create policy p_photos_write on public.photos for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Sites : tout le monde lit et crée ; modification par le créateur ou Keemia/admin
drop policy if exists p_sites_read on public.sites;
create policy p_sites_read on public.sites for select to authenticated using (true);
drop policy if exists p_sites_insert on public.sites;
create policy p_sites_insert on public.sites for insert to authenticated with check (true);
drop policy if exists p_sites_update on public.sites;
create policy p_sites_update on public.sites for update to authenticated
  using (created_by = auth.uid() or public.is_staff() or public.my_role() = 'client');
drop policy if exists p_sites_delete on public.sites;
create policy p_sites_delete on public.sites for delete to authenticated using (public.is_staff());

drop policy if exists p_fav_all on public.site_favorites;
create policy p_fav_all on public.site_favorites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Demandes : lecture pour tous les connectés (un seul client : SuperBock).
-- Les écritures passent par les fonctions ci-dessous.
drop policy if exists p_req_read on public.requests;
create policy p_req_read on public.requests for select to authenticated using (true);
drop policy if exists p_lines_read on public.request_lines;
create policy p_lines_read on public.request_lines for select to authenticated using (true);
drop policy if exists p_events_read on public.request_events;
create policy p_events_read on public.request_events for select to authenticated using (true);
drop policy if exists p_mov_read on public.stock_movements;
create policy p_mov_read on public.stock_movements for select to authenticated using (public.is_staff());

drop policy if exists p_notif_own on public.notifications;
create policy p_notif_own on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists p_notif_update on public.notifications;
create policy p_notif_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists p_settings_read on public.settings;
create policy p_settings_read on public.settings for select to authenticated using (public.is_admin());
drop policy if exists p_settings_write on public.settings;
create policy p_settings_write on public.settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- Fonctions métier
-- ---------------------------------------------------------------------

-- Fenêtre occupée par une demande : de la livraison à la récupération
-- (sans récupération : le matériel ne revient pas, la fenêtre est ouverte)
create or replace function public.req_window(r public.requests)
returns tstzrange language sql immutable as $$
  select case
    when not r.has_delivery then 'empty'::tstzrange
    else tstzrange(coalesce(r.delivery_at, now()),
                   case when r.has_pickup and r.pickup_at is not null then r.pickup_at else 'infinity'::timestamptz end,
                   '[]')
  end
$$;

-- Notifie un utilisateur
create or replace function public.notify(p_user uuid, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, title, body, link) values (p_user, p_title, p_body, p_link);
$$;

create or replace function public.notify_role(p_roles text[], p_title text, p_body text, p_link text, p_except uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, title, body, link)
  select id, p_title, p_body, p_link from public.profiles
  where active and role = any(p_roles) and (p_except is null or id <> p_except);
$$;

-- Disponibilité d'un ensemble de lignes sur une fenêtre, en excluant une demande.
-- Renvoie une ligne par article (ou unité) en conflit, avec les demandes concurrentes.
create or replace function public.check_availability(
  p_lines jsonb,            -- [{article_id, unit_id, qty_delivery}]
  p_delivery_at timestamptz,
  p_pickup_at timestamptz,
  p_has_pickup boolean,
  p_exclude uuid default null
) returns table (
  article_id uuid, unit_id uuid, requested integer, available integer, conflicts jsonb
) language plpgsql stable security definer set search_path = public as $$
declare
  w tstzrange := tstzrange(coalesce(p_delivery_at, now()),
                           case when p_has_pickup and p_pickup_at is not null then p_pickup_at else 'infinity'::timestamptz end, '[]');
begin
  return query
  with wanted as (
    select (l->>'article_id')::uuid as a_id,
           nullif(l->>'unit_id','')::uuid as u_id,
           coalesce((l->>'qty_delivery')::int, 0) as q
    from jsonb_array_elements(p_lines) l
  ),
  wanted_art as (
    select a_id, sum(q)::int as q from wanted where q > 0 group by a_id
  ),
  others as (
    select r.id, r.number, r.title, r.status, r.created_by, rl.article_id as a_id, rl.unit_id as u_id, rl.qty_delivery as q
    from public.requests r join public.request_lines rl on rl.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation')
      and r.has_delivery
      and (p_exclude is null or r.id <> p_exclude)
      and public.req_window(r) && w
      and rl.qty_delivery > 0
  ),
  art as (
    select wa.a_id, wa.q,
      (select (s.good + s.medium + s.bad) from public.article_stock s where s.article_id = wa.a_id)::int as phys,
      coalesce((select sum(o.q) from others o where o.a_id = wa.a_id), 0)::int as booked
    from wanted_art wa
  )
  select art.a_id, null::uuid, art.q, greatest(art.phys - art.booked, 0),
    coalesce((select jsonb_agg(distinct jsonb_build_object(
        'request_id', o.id, 'number', o.number, 'title', o.title, 'status', o.status,
        'creator', trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), 'creator_email', p.email, 'qty', o.q))
      from others o left join public.profiles p on p.id = o.created_by where o.a_id = art.a_id), '[]'::jsonb)
  from art where art.q > art.phys - art.booked
  union all
  -- unités précises demandées déjà prises ou indisponibles
  select w2.a_id, w2.u_id, 1, 0,
    coalesce((select jsonb_agg(jsonb_build_object(
        'request_id', o.id, 'number', o.number, 'title', o.title, 'status', o.status,
        'creator', trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), 'creator_email', p.email, 'qty', 1))
      from others o left join public.profiles p on p.id = o.created_by where o.u_id = w2.u_id), '[]'::jsonb)
  from wanted w2 join public.article_units u on u.id = w2.u_id
  where w2.u_id is not null and w2.q > 0 and (
    not u.in_stock or u.state = 'hs' or not u.active
    or exists (select 1 from others o where o.u_id = w2.u_id)
  );
end $$;

-- Calcule et décrit les différences entre anciennes et nouvelles lignes
create or replace function public.lines_diff(p_old jsonb, p_new jsonb)
returns jsonb language sql immutable as $$
  with o as (
    select (x->>'article_id') a, coalesce(x->>'unit_id','') u,
      sum(coalesce((x->>'qty_delivery')::int,0)) d, sum(coalesce((x->>'qty_pickup')::int,0)) p
    from jsonb_array_elements(coalesce(p_old,'[]')) x group by 1,2
  ), n as (
    select (x->>'article_id') a, coalesce(x->>'unit_id','') u,
      sum(coalesce((x->>'qty_delivery')::int,0)) d, sum(coalesce((x->>'qty_pickup')::int,0)) p
    from jsonb_array_elements(coalesce(p_new,'[]')) x group by 1,2
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'article_id', coalesce(n.a, o.a), 'unit_id', nullif(coalesce(n.u, o.u),''),
      'old_delivery', coalesce(o.d,0), 'new_delivery', coalesce(n.d,0),
      'old_pickup', coalesce(o.p,0), 'new_pickup', coalesce(n.p,0))), '[]'::jsonb)
  from o full join n on o.a = n.a and o.u = n.u
  where coalesce(o.d,0) <> coalesce(n.d,0) or coalesce(o.p,0) <> coalesce(n.p,0)
$$;

-- Annule une préparation déjà validée (remet le stock)
create or replace function public.revert_preparation(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; k text; v int; u text;
begin
  for l in select * from public.request_lines where request_id = p_request and prepared is not null loop
    if l.prepared ? 'units' then
      for u in select jsonb_array_elements_text(l.prepared->'units') loop
        update public.article_units set in_stock = true where id = u::uuid;
        insert into public.stock_movements(article_id, unit_id, request_id, kind, qty, note)
          values (l.article_id, u::uuid, p_request, 'annulation_preparation', 1, 'Demande modifiée');
      end loop;
    else
      for k, v in select key, value::int from jsonb_each_text(l.prepared) where key in ('bon','moyen','mauvais') loop
        if v > 0 then
          execute format('update public.articles set %I = %I + $1 where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end,
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) using v, l.article_id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (l.article_id, p_request, 'annulation_preparation', k, v, 'Demande modifiée');
        end if;
      end loop;
    end if;
    update public.request_lines set prepared = null where id = l.id;
  end loop;
end $$;

-- Création / modification d'une demande (SuperBock ou Keemia)
-- p_header : champs de la demande ; p_lines : [{article_id, unit_id, qty_delivery, qty_pickup, comment}]
-- p_submit : true = envoyer à Keemia (statut en_demande), false = garder en réservation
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
  if v_role is null then raise exception 'Non autorisé'; end if;
  if jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'La demande doit contenir au moins un article';
  end if;

  if p_id is null then
    insert into public.requests(title, status, created_by) values (p_header->>'title', 'reservation', auth.uid())
    returning id into v_id;
    v_new_status := case when p_submit then 'en_demande' else 'reservation' end;
  else
    select * into r from public.requests where id = p_id for update;
    if not found then raise exception 'Demande introuvable'; end if;
    if r.status in ('livree','recuperee','terminee','annulee') then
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
  if v_conf > 0 then
    raise exception 'CONFLIT_STOCK';
  end if;

  update public.requests set
    title = coalesce(p_header->>'title', title),
    status = v_new_status,
    period_mode = coalesce(p_header->>'period_mode', 'periode'),
    has_delivery = coalesce((p_header->>'has_delivery')::boolean, true),
    has_pickup = coalesce((p_header->>'has_pickup')::boolean, true),
    delivery_site_id = nullif(p_header->>'delivery_site_id','')::uuid,
    delivery_at = (p_header->>'delivery_at')::timestamptz,
    delivery_installation = coalesce((p_header->>'delivery_installation')::boolean, false),
    delivery_comment = coalesce(p_header->>'delivery_comment',''),
    pickup_site_id = nullif(p_header->>'pickup_site_id','')::uuid,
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
        (select '#' || number || ' ' || title from public.requests where id = v_id), v_link, auth.uid());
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
        (select '#' || number || ' ' || title from public.requests where id = v_id), v_link, auth.uid());
    end if;
  end if;
  return v_id;
end $$;

-- Changement de statut simple par Keemia / admin (prise en compte, livrée, récupérée)
-- ou par le client (annulation tant que non livrée)
create or replace function public.set_request_status(p_id uuid, p_status text, p_message text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_label text; v_link text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if p_status = 'annulee' then
    if r.status in ('livree','recuperee','terminee') then raise exception 'Trop tard pour annuler'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() = 'client') then raise exception 'Non autorisé'; end if;
    if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  elsif not public.is_staff() then
    raise exception 'Réservé à la logistique';
  elsif not (
    (r.status = 'en_demande' and p_status = 'en_preparation') or
    (r.status = 'preparee' and p_status = 'livree') or
    (r.status = 'livree' and p_status = 'recuperee' and r.has_pickup) or
    (r.status = 'livree' and p_status = 'terminee' and not r.has_pickup) or
    (r.status = 'en_preparation' and p_status = 'recuperee' and not r.has_delivery)
  ) then
    raise exception 'Changement de statut impossible (% vers %)', r.status, p_status;
  end if;

  update public.requests set status = p_status, updated_at = now(),
    modified_since_ack = case when p_status = 'en_preparation' then false else modified_since_ack end
  where id = p_id;

  v_label := case p_status
    when 'en_preparation' then 'Demande prise en compte par Keemia'
    when 'livree' then 'Matériel livré'
    when 'recuperee' then 'Matériel récupéré sur site'
    when 'terminee' then 'Demande terminée'
    when 'annulee' then 'Demande annulée' else p_status end;
  insert into public.request_events(request_id, kind, message) values (p_id, p_status, v_label || coalesce(nullif(' : ' || p_message, ' : '), ''));
  v_link := '/demandes/' || p_id;
  if r.created_by <> auth.uid() then
    perform public.notify(r.created_by, v_label, '#' || r.number || ' ' || r.title, v_link);
  end if;
  if p_status = 'annulee' then
    perform public.notify_role(array['logistique','admin'], v_label, '#' || r.number || ' ' || r.title, v_link, auth.uid());
  end if;
end $$;

-- Validation de la préparation : déduit le stock
-- p_alloc : [{line_id, bon, moyen, mauvais}] ou [{line_id, units:[uuid,...]}]
create or replace function public.validate_preparation(p_id uuid, p_alloc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; a jsonb; l public.request_lines; art public.articles; k text; v int; u text; n int;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'en_preparation' then raise exception 'La demande doit être « en préparation »'; end if;

  for a in select * from jsonb_array_elements(p_alloc) loop
    select * into l from public.request_lines where id = (a->>'line_id')::uuid and request_id = p_id;
    if not found then raise exception 'Ligne inconnue'; end if;
    if l.qty_delivery = 0 then continue; end if;
    select * into art from public.articles where id = l.article_id for update;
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
          if not found then raise exception 'Stock insuffisant pour % (%)', art.reference, k; end if;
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

-- Validation du retour : réintègre ce qui est revenu, ligne par ligne
-- p_returns : [{line_id | article_id (ajout), bon, moyen, mauvais, hs, units:[{id, state, returned}] , comment}]
create or replace function public.validate_return(p_id uuid, p_returns jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; x jsonb; l public.request_lines; art public.articles; k text; v int; ux jsonb; v_line uuid;
  v_summary jsonb := '[]'::jsonb; v_planned int; v_back int;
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

-- Ajustement manuel de stock par Keemia (trace dans l'historique)
create or replace function public.log_adjustment(p_article uuid, p_before jsonb, p_after jsonb, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not public.is_staff() then raise exception 'Non autorisé'; end if;
  for k in select unnest(array['bon','moyen','mauvais','hs']) loop
    if coalesce((p_after->>k)::int,0) <> coalesce((p_before->>k)::int,0) then
      insert into public.stock_movements(article_id, kind, state, qty, note)
        values (p_article, 'ajustement', k, coalesce((p_after->>k)::int,0) - coalesce((p_before->>k)::int,0), coalesce(p_note,''));
    end if;
  end loop;
end $$;

-- Individualise un article : crée une unité (REF-001, -002...) par pièce en stock
create or replace function public.individualize_article(p_article uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.articles; n int := 0; k text; c int; i int;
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
  update public.articles set individualized = true, updated_at = now() where id = p_article;
  insert into public.stock_movements(article_id, kind, qty, note) values (p_article, 'ajustement', 0, 'Article individualisé (' || n || ' unités)');
end $$;

grant execute on all functions in schema public to authenticated;

-- ---------------------------------------------------------------------
-- Stockage des photos (bucket public en lecture, écriture Keemia/admin)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('photos', 'photos', true) on conflict (id) do nothing;
drop policy if exists "photos_read" on storage.objects;
create policy "photos_read" on storage.objects for select using (bucket_id = 'photos');
drop policy if exists "photos_write" on storage.objects;
create policy "photos_write" on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.is_staff());
drop policy if exists "photos_delete" on storage.objects;
create policy "photos_delete" on storage.objects for delete to authenticated using (bucket_id = 'photos' and public.is_staff());

-- Temps réel pour les notifications
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when others then null; end $$;

-- =====================================================================
-- Bloc de modifications n°1 (retours de Louis, 10/12/2026)
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- 1. Dimensions et poids des articles
alter table public.articles add column if not exists length_cm numeric;
alter table public.articles add column if not exists width_cm numeric;
alter table public.articles add column if not exists height_cm numeric;
alter table public.articles add column if not exists diameter_cm numeric;
alter table public.articles add column if not exists weight_kg numeric;

-- 2. Photo de profil
alter table public.profiles add column if not exists avatar_url text;

-- Chacun peut déposer sa propre photo de profil (dossier avatars/<son id>/)
drop policy if exists "avatars_write" on storage.objects;
create policy "avatars_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'avatars/' || auth.uid()::text || '/%');
drop policy if exists "avatars_delete" on storage.objects;
create policy "avatars_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and name like 'avatars/' || auth.uid()::text || '/%');

-- 3. Annuler un contrôle de retour (remet le stock comme avant le retour)
create or replace function public.revert_return(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; k text; v int; ux jsonb; col text; cur int;
begin
  for l in select rl.*, a.individualized from public.request_lines rl join public.articles a on a.id = rl.article_id
           where rl.request_id = p_request and rl.returned is not null loop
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

create or replace function public.status_label(p text) returns text language sql immutable as $$
  select case p when 'reservation' then 'Pré-réservation' when 'en_demande' then 'En demande'
    when 'en_preparation' then 'En préparation' when 'preparee' then 'En attente de livraison'
    when 'livree' then 'Livrée' when 'recuperee' then 'Récupérée' when 'terminee' then 'Terminée'
    when 'annulee' then 'Annulée' else p end
$$;

-- 4. Revenir au statut précédent (logistique / admin), en remettant le stock d'aplomb
create or replace function public.step_back_request(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.requests; v_prev text; v_returned boolean;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;

  select exists(select 1 from public.request_lines where request_id = p_id and returned is not null) into v_returned;

  v_prev := case r.status
    when 'en_preparation' then 'en_demande'
    when 'preparee' then 'en_preparation'
    when 'livree' then 'preparee'
    when 'recuperee' then case when r.has_delivery then 'livree' else 'en_preparation' end
    when 'terminee' then case when v_returned or r.has_pickup then 'recuperee' else 'livree' end
    when 'annulee' then 'en_demande'
    else null end;
  if v_prev is null then raise exception 'Pas de statut précédent pour cette demande'; end if;

  if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  if r.status = 'terminee' and v_returned then perform public.revert_return(p_id); end if;

  update public.requests set status = v_prev, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message)
    values (p_id, 'retour_arriere', 'Retour en arrière : « ' || public.status_label(r.status) || ' » → « ' || public.status_label(v_prev) || ' »');
  if r.created_by <> auth.uid() then
    perform public.notify(r.created_by, 'Statut de la demande corrigé', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  end if;
  return v_prev;
end $$;

-- 5. Supprimer définitivement une demande
create or replace function public.delete_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_staff() or (r.created_by = auth.uid() and r.status in ('reservation','en_demande','annulee'))) then
    raise exception 'Non autorisé à supprimer cette demande';
  end if;
  if r.status in ('livree','recuperee') then
    raise exception 'Le matériel est encore sorti : contrôle le retour ou reviens en arrière avant de supprimer';
  end if;
  if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  perform public.notify_role(array['logistique','admin'], 'Demande supprimée', '#' || r.number || ' ' || r.title, '/demandes', auth.uid());
  delete from public.notifications where link = '/demandes/' || p_id;
  delete from public.requests where id = p_id;
end $$;

-- Fonctions internes : appelables seulement via les fonctions ci-dessus (qui vérifient les droits)
revoke execute on function public.revert_return(uuid) from public, anon, authenticated;
revoke execute on function public.revert_preparation(uuid) from public, anon, authenticated;
grant execute on function public.step_back_request(uuid) to authenticated;
grant execute on function public.delete_request(uuid) to authenticated;
