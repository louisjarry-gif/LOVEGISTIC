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

-- =====================================================================
-- Bloc de modifications n°2 + devis (Louis, 10/12/2026)
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- ---------- Rôles : ajout du régisseur, langue préférée ----------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','client','logistique','regisseur'));
alter table public.profiles add column if not exists lang text not null default 'fr';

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
      when new.raw_app_meta_data->>'role' in ('admin','client','logistique','regisseur') then new.raw_app_meta_data->>'role'
      else 'client'
    end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------- Demandes : type (événement / livraison au dépôt) et nouveau statut ----------
alter table public.requests add column if not exists kind text not null default 'evenement';
alter table public.requests drop constraint if exists requests_kind_check;
alter table public.requests add constraint requests_kind_check check (kind in ('evenement','depot'));
alter table public.requests drop constraint if exists requests_status_check;
alter table public.requests add constraint requests_status_check check (status in
  ('reservation','en_demande','en_preparation','preparee','en_livraison','livree','recuperee','terminee','annulee'));
alter table public.request_lines add column if not exists received jsonb;

-- ---------- Véhicules (gérés dans l'Admin) ----------
create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plate text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- Attribution de la livraison (interne Keemia : jamais visible du client) ----------
create table if not exists public.request_assignments (
  request_id uuid primary key references public.requests(id) on delete cascade,
  regisseur_id uuid not null references public.profiles(id),
  vehicle_id uuid references public.vehicles(id),
  vehicle_label text not null default '',
  assigned_by uuid references public.profiles(id) default auth.uid(),
  assigned_at timestamptz not null default now(),
  delivered_at timestamptz,
  signature_url text,
  signer_name text default '',
  photos jsonb not null default '[]'::jsonb,
  delivery_note text default ''
);

-- ---------- Articles proposés par le client (à valider par la logistique) ----------
alter table public.articles add column if not exists pending boolean not null default false;
alter table public.articles add column if not exists proposed_by uuid references public.profiles(id);

-- ---------- Articles associés ----------
create table if not exists public.article_links (
  article_id uuid not null references public.articles(id) on delete cascade,
  linked_id uuid not null references public.articles(id) on delete cascade,
  mode text not null default 'suggestion' check (mode in ('suggestion','auto')),
  qty_ratio numeric not null default 1 check (qty_ratio > 0),
  primary key (article_id, linked_id),
  check (article_id <> linked_id)
);

-- ---------- Devis ----------
create table if not exists public.quote_rates (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('gestion','transport','rh','autre')),
  subcategory text not null default '',
  label text not null,
  unit text not null default 'forfait',
  price numeric not null default 0,
  active boolean not null default true,
  position integer not null default 0
);

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests(id) on delete cascade,
  version integer not null default 1,
  status text not null default 'brouillon' check (status in ('brouillon','a_valider_sb','validee','refusee','remplacee')),
  replaces uuid references public.quotes(id) on delete set null,
  notes text default '',
  vat_rate numeric not null default 20,
  total_ht numeric not null default 0,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  keemia_validated_by uuid references public.profiles(id),
  keemia_validated_at timestamptz,
  sb_validated_by uuid references public.profiles(id),
  sb_validated_at timestamptz,
  sb_comment text default ''
);

create table if not exists public.quote_lines (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  category text not null check (category in ('gestion','transport','rh','autre')),
  subcategory text not null default '',
  label text not null,
  unit text not null default 'forfait',
  qty numeric not null default 1,
  unit_price numeric not null default 0,
  position integer not null default 0
);

-- Le régisseur ne voit que les demandes qui lui sont attribuées (en cours, ou livrées depuis moins de 24 h)
create or replace function public.regisseur_sees(p_request uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.request_assignments a join public.requests r on r.id = a.request_id
    where a.request_id = p_request and a.regisseur_id = auth.uid()
      and (r.status = 'en_livraison' or (r.status = 'livree' and a.delivered_at > now() - interval '24 hours'))
  )
$$;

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
    select a_id, sum(q)::int as q from wanted where q > 0
      and not exists (select 1 from public.articles pa where pa.id = a_id and pa.pending) group by a_id
  ),
  others as (
    select r.id, r.number, r.title, r.status, r.created_by, rl.article_id as a_id, rl.unit_id as u_id, rl.qty_delivery as q
    from public.requests r join public.request_lines rl on rl.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation')
      and r.has_delivery and r.kind = 'evenement'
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
    if r.status in ('en_livraison','livree','recuperee','terminee','annulee') or r.kind <> 'evenement' then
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

create or replace function public.set_request_status(p_id uuid, p_status text, p_message text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_label text; v_link text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if p_status = 'annulee' then
    if r.status in ('livree','recuperee','terminee') then raise exception 'Trop tard pour annuler'; end if;
    if r.kind = 'depot' and not public.is_staff() and r.created_by <> auth.uid() and public.my_role() <> 'client' then raise exception 'Non autorisé'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() = 'client') then raise exception 'Non autorisé'; end if;
    if r.status in ('preparee','en_livraison') then perform public.revert_preparation(p_id); end if;
  elsif not public.is_staff() then
    raise exception 'Réservé à la logistique';
  elsif not (
    (r.status = 'en_demande' and p_status = 'en_preparation') or
    (r.status = 'en_livraison' and p_status = 'livree' and r.kind = 'evenement') or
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
    when 'livree' then 'Matériel livré' when 'en_livraison' then 'Livraison en cours'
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

create or replace function public.step_back_request(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.requests; v_prev text; v_returned boolean; v_as public.request_assignments;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  select * into v_as from public.request_assignments where request_id = p_id;
  if not public.is_staff() then
    -- le régisseur peut revenir en arrière sur sa livraison pendant 24 h
    if not (public.my_role() = 'regisseur' and v_as.regisseur_id = auth.uid() and r.status = 'livree'
            and v_as.delivered_at > now() - interval '24 hours') then
      raise exception 'Non autorisé';
    end if;
  end if;

  select exists(select 1 from public.request_lines where request_id = p_id and returned is not null) into v_returned;

  v_prev := case r.status
    when 'en_preparation' then 'en_demande'
    when 'preparee' then 'en_preparation'
    when 'en_livraison' then 'preparee'
    when 'livree' then case when v_as.request_id is not null then 'en_livraison' else 'preparee' end
    when 'recuperee' then case when r.has_delivery then 'livree' else 'en_preparation' end
    when 'terminee' then case when r.kind = 'depot' then 'en_livraison' when v_returned or r.has_pickup then 'recuperee' else 'livree' end
    when 'annulee' then 'en_demande'
    else null end;
  if v_prev is null then raise exception 'Pas de statut précédent pour cette demande'; end if;

  if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  if r.status = 'terminee' and r.kind = 'depot' then perform public.revert_reception(p_id);
  elsif r.status = 'terminee' and v_returned then perform public.revert_return(p_id); end if;
  if r.status = 'en_livraison' and r.kind = 'evenement' then delete from public.request_assignments where request_id = p_id; end if;
  if r.status = 'livree' and v_as.request_id is not null then
    update public.request_assignments set delivered_at = null where request_id = p_id;
  end if;

  update public.requests set status = v_prev, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, user_id, kind, message)
    values (p_id, case when public.my_role() = 'regisseur' then null else auth.uid() end, 'retour_arriere', 'Retour en arrière : « ' || public.status_label(r.status) || ' » → « ' || public.status_label(v_prev) || ' »');
  if r.created_by <> auth.uid() and not (r.status = 'livree' and v_prev = 'en_livraison') then
    perform public.notify(r.created_by, 'Statut de la demande corrigé', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  end if;
  return v_prev;
end $$;

create or replace function public.delete_request(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_staff() or (r.created_by = auth.uid() and r.status in ('reservation','en_demande','annulee'))) then
    raise exception 'Non autorisé à supprimer cette demande';
  end if;
  if r.status in ('livree','recuperee') or (r.kind = 'depot' and r.status = 'terminee') then
    raise exception 'Le matériel est encore sorti : contrôle le retour ou reviens en arrière avant de supprimer';
  end if;
  if r.status in ('preparee','en_livraison') then perform public.revert_preparation(p_id); end if;
  perform public.notify_role(array['logistique','admin'], 'Demande supprimée', '#' || r.number || ' ' || r.title, '/demandes', auth.uid());
  delete from public.notifications where link = '/demandes/' || p_id;
  delete from public.requests where id = p_id;
end $$;

-- ---------- Livraison : départ (régisseur + véhicule) et validation sur site ----------
create or replace function public.start_delivery(p_id uuid, p_regisseur uuid, p_vehicle uuid, p_vehicle_label text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_label text := trim(coalesce(p_vehicle_label, ''));
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if r.kind <> 'evenement' or r.status <> 'preparee' then raise exception 'La demande doit être préparée'; end if;
  if not exists (select 1 from public.profiles where id = p_regisseur and role = 'regisseur' and active) then
    raise exception 'Choisis un régisseur';
  end if;
  if p_vehicle is not null then
    select trim(name || ' ' || plate) into v_label from public.vehicles where id = p_vehicle;
  end if;
  if coalesce(v_label, '') = '' then raise exception 'Choisis un véhicule ou saisis une immatriculation'; end if;
  insert into public.request_assignments(request_id, regisseur_id, vehicle_id, vehicle_label)
    values (p_id, p_regisseur, p_vehicle, v_label)
  on conflict (request_id) do update set regisseur_id = excluded.regisseur_id, vehicle_id = excluded.vehicle_id,
    vehicle_label = excluded.vehicle_label, assigned_by = auth.uid(), assigned_at = now(), delivered_at = null;
  update public.requests set status = 'en_livraison', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'en_livraison', 'Livraison en cours');
  perform public.notify(p_regisseur, 'Nouvelle livraison attribuée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  if r.created_by <> auth.uid() then
    perform public.notify(r.created_by, 'Livraison en cours', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  end if;
end $$;

create or replace function public.validate_delivery(p_id uuid, p_signature_url text, p_signer text, p_photos jsonb, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; a public.request_assignments;
begin
  select * into r from public.requests where id = p_id for update;
  select * into a from public.request_assignments where request_id = p_id;
  if not found or r.status <> 'en_livraison' then raise exception 'Cette livraison n''est pas en cours'; end if;
  if not (public.is_staff() or a.regisseur_id = auth.uid()) then raise exception 'Non autorisé'; end if;
  if coalesce(p_signature_url, '') = '' then raise exception 'La signature est obligatoire'; end if;
  update public.request_assignments set delivered_at = now(), signature_url = p_signature_url,
    signer_name = coalesce(p_signer, ''), photos = coalesce(a.photos, '[]'::jsonb) || coalesce(p_photos, '[]'::jsonb),
    delivery_note = coalesce(p_note, '')
  where request_id = p_id;
  update public.requests set status = 'livree', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, user_id, kind, message)
    values (p_id, null, 'livree', 'Matériel livré' || case when coalesce(p_signer,'') <> '' then ', signé par ' || p_signer else '' end);
  perform public.notify(r.created_by, 'Matériel livré', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  perform public.notify_role(array['logistique','admin'], 'Livraison validée sur site', '#' || r.number || ' ' || r.title, '/demandes/' || p_id, auth.uid());
end $$;

-- Ajout de photos après coup (régisseur pendant 24 h, ou logistique)
create or replace function public.add_delivery_photos(p_id uuid, p_photos jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare a public.request_assignments;
begin
  select * into a from public.request_assignments where request_id = p_id;
  if not found then raise exception 'Livraison introuvable'; end if;
  if not (public.is_staff() or (a.regisseur_id = auth.uid() and (a.delivered_at is null or a.delivered_at > now() - interval '24 hours'))) then
    raise exception 'Non autorisé';
  end if;
  update public.request_assignments set photos = photos || coalesce(p_photos, '[]'::jsonb) where request_id = p_id;
end $$;

-- Preuve de livraison (signature, photos) visible par tous ceux qui voient la demande ; jamais le régisseur ni le véhicule
create or replace function public.delivery_proof(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('delivered_at', a.delivered_at, 'signature_url', a.signature_url,
    'signer_name', a.signer_name, 'photos', a.photos, 'note', a.delivery_note)
  from public.request_assignments a
  where a.request_id = p_id and (public.my_role() <> 'regisseur' or public.regisseur_sees(p_id))
$$;

-- ---------- Articles proposés par le client ----------
create or replace function public.propose_article(p_data jsonb, p_photos jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := gen_random_uuid(); v_ref text; u text; i int := 0;
begin
  if public.my_role() is null or public.my_role() = 'regisseur' then raise exception 'Non autorisé'; end if;
  if coalesce(trim(p_data->>'name_fr'), '') = '' then raise exception 'Donne un nom à l''article'; end if;
  v_ref := upper(regexp_replace(coalesce(nullif(trim(p_data->>'reference'), ''), 'NOUVEAU-' || upper(substr(v_id::text, 1, 6))), '\s+', '', 'g'));
  if exists (select 1 from public.articles where reference = v_ref) then v_ref := v_ref || '-' || upper(substr(v_id::text, 1, 4)); end if;
  insert into public.articles(id, reference, name_fr, name_en, name_pt, category, subcategory, conditioning, comment,
    length_cm, width_cm, height_cm, diameter_cm, weight_kg, pending, proposed_by, qty_good, qty_medium, qty_bad, qty_hs)
  values (v_id, v_ref, p_data->>'name_fr', coalesce(p_data->>'name_en',''), coalesce(p_data->>'name_pt',''),
    coalesce(nullif(p_data->>'category',''), 'OTHER'), upper(coalesce(p_data->>'subcategory','')), coalesce(p_data->>'conditioning',''),
    coalesce(p_data->>'comment',''),
    nullif(p_data->>'length_cm','')::numeric, nullif(p_data->>'width_cm','')::numeric, nullif(p_data->>'height_cm','')::numeric,
    nullif(p_data->>'diameter_cm','')::numeric, nullif(p_data->>'weight_kg','')::numeric,
    not public.is_staff(), auth.uid(), 0, 0, 0, 0);
  for u in select jsonb_array_elements_text(coalesce(p_photos, '[]'::jsonb)) loop
    insert into public.photos(article_id, url, position) values (v_id, u, i); i := i + 1;
  end loop;
  if not public.is_staff() then
    perform public.notify_role(array['logistique','admin'], 'Nouvel article proposé', p_data->>'name_fr', '/stock/' || v_id, auth.uid());
  end if;
  return v_id;
end $$;

-- ---------- Livraison au dépôt Keemia ----------
-- p_header : {title, delivery_at (arrivée prévue), comments} ; p_lines : [{article_id, qty_delivery, comment}]
create or replace function public.save_inbound(p_id uuid, p_header jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.requests; v_id uuid := p_id; x jsonb; i int := 0;
begin
  if public.my_role() is null or public.my_role() = 'regisseur' then raise exception 'Non autorisé'; end if;
  if coalesce(trim(p_header->>'title'), '') = '' then raise exception 'Donne un titre'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then raise exception 'Ajoute au moins un article'; end if;
  if p_id is null then
    insert into public.requests(title, kind, status, has_delivery, has_pickup, period_mode, created_by)
      values (p_header->>'title', 'depot', 'en_livraison', true, false, 'ponctuelle', auth.uid()) returning id into v_id;
  else
    select * into r from public.requests where id = p_id for update;
    if not found or r.kind <> 'depot' then raise exception 'Demande introuvable'; end if;
    if r.status <> 'en_livraison' then raise exception 'Cette livraison est déjà réceptionnée ou annulée'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() = 'client') then raise exception 'Non autorisé'; end if;
  end if;
  update public.requests set title = p_header->>'title', delivery_at = nullif(p_header->>'delivery_at','')::timestamptz,
    comments = coalesce(p_header->>'comments',''), updated_at = now() where id = v_id;
  delete from public.request_lines where request_id = v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    if coalesce((x->>'qty_delivery')::int, 0) > 0 then
      insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, comment, position)
        values (v_id, (x->>'article_id')::uuid, (x->>'qty_delivery')::int, 0, coalesce(x->>'comment',''), i);
      i := i + 1;
    end if;
  end loop;
  insert into public.request_events(request_id, kind, message)
    values (v_id, 'depot', case when p_id is null then 'Livraison au dépôt annoncée' else 'Livraison au dépôt modifiée' end);
  perform public.notify_role(array['logistique','admin'],
    case when p_id is null then 'Livraison au dépôt annoncée' else 'Livraison au dépôt modifiée' end,
    p_header->>'title', '/demandes/' || v_id, auth.uid());
  return v_id;
end $$;

-- Réception au dépôt : intègre au stock (et valide les nouvelles références)
-- p_receipts : [{line_id, bon, moyen, mauvais, hs}]
create or replace function public.receive_inbound(p_id uuid, p_receipts jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; x jsonb; l public.request_lines; art public.articles; k text; v int; n int; v_units jsonb; v_uid uuid; v_num int;
  v_total int := 0; v_planned int := 0;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.kind <> 'depot' or r.status <> 'en_livraison' then raise exception 'Cette livraison n''est pas en attente de réception'; end if;
  for x in select * from jsonb_array_elements(p_receipts) loop
    select * into l from public.request_lines where id = (x->>'line_id')::uuid and request_id = p_id;
    if not found then raise exception 'Ligne inconnue'; end if;
    select * into art from public.articles where id = l.article_id for update;
    if art.pending then update public.articles set pending = false where id = art.id; end if;
    v_units := '[]'::jsonb; n := 0;
    for k in select unnest(array['bon','moyen','mauvais','hs']) loop
      v := coalesce((x->>k)::int, 0);
      if v < 0 then raise exception 'Quantité négative'; end if;
      if v > 0 then
        if art.individualized then
          for i in 1..v loop
            select coalesce(max(num), 0) + 1 into v_num from public.article_units where article_id = art.id;
            if v_num > 999 then raise exception 'Plus de 999 références pour %', art.reference; end if;
            insert into public.article_units(article_id, num, state) values (art.id, v_num, k) returning id into v_uid;
            v_units := v_units || to_jsonb(v_uid::text);
            insert into public.stock_movements(article_id, unit_id, request_id, kind, state, qty) values (art.id, v_uid, p_id, 'reception', k, 1);
          end loop;
        else
          execute format('update public.articles set %1$I = %1$I + $1, updated_at = now() where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end) using v, art.id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty) values (art.id, p_id, 'reception', k, v);
        end if;
        n := n + v;
      end if;
    end loop;
    update public.request_lines set received = x || jsonb_build_object('units', v_units) where id = l.id;
    v_total := v_total + n; v_planned := v_planned + l.qty_delivery;
  end loop;
  update public.requests set status = 'terminee', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message)
    values (p_id, 'receptionnee', 'Livraison réceptionnée au dépôt : ' || v_total || ' pièce(s) reçue(s) sur ' || v_planned || ' annoncée(s)');
  perform public.notify(r.created_by, 'Livraison réceptionnée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

create or replace function public.revert_reception(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l record; k text; v int; col text; cur int; u text;
begin
  for l in select rl.*, a.individualized from public.request_lines rl join public.articles a on a.id = rl.article_id
           where rl.request_id = p_request and rl.received is not null loop
    if l.individualized then
      for u in select jsonb_array_elements_text(coalesce(l.received->'units', '[]'::jsonb)) loop
        update public.article_units set active = false, in_stock = false where id = u::uuid;
        insert into public.stock_movements(article_id, unit_id, request_id, kind, qty, note)
          values (l.article_id, u::uuid, p_request, 'annulation_reception', -1, 'Réception annulée');
      end loop;
    else
      for k in select unnest(array['bon','moyen','mauvais','hs']) loop
        v := coalesce((l.received->>k)::int, 0);
        if v > 0 then
          col := 'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' when 'mauvais' then 'bad' else 'hs' end;
          execute format('select %I from public.articles where id = $1 for update', col) into cur using l.article_id;
          if cur < v then raise exception 'Impossible d''annuler la réception : le stock a déjà bougé depuis'; end if;
          execute format('update public.articles set %1$I = %1$I - $1, updated_at = now() where id = $2', col) using v, l.article_id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (l.article_id, p_request, 'annulation_reception', k, -v, 'Réception annulée');
        end if;
      end loop;
    end if;
    update public.request_lines set received = null where id = l.id;
  end loop;
end $$;

-- ---------- Devis ----------
-- p_lines : [{category, subcategory, label, unit, qty, unit_price}]
-- Modifier un devis déjà envoyé crée une nouvelle version (l'ancienne reste visible jusqu'à validation de la nouvelle)
create or replace function public.save_quote(p_id uuid, p_request uuid, p_notes text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare q public.quotes; v_id uuid; x jsonb; i int := 0; v_total numeric := 0; v_req uuid := p_request;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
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
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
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

create or replace function public.answer_quote(p_id uuid, p_accept boolean, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare q public.quotes; r public.requests;
begin
  if public.my_role() not in ('client','admin') then raise exception 'Réservé à Super Bock'; end if;
  select * into q from public.quotes where id = p_id for update;
  if q.status <> 'a_valider_sb' then raise exception 'Ce devis n''est pas en attente de validation'; end if;
  update public.quotes set status = case when p_accept then 'validee' else 'refusee' end,
    sb_validated_by = auth.uid(), sb_validated_at = now(), sb_comment = coalesce(p_comment, ''), updated_at = now()
  where id = p_id;
  if p_accept then
    -- les versions précédentes du même devis sont remplacées
    update public.quotes set status = 'remplacee', updated_at = now()
      where request_id = q.request_id and id <> p_id and version < q.version and status in ('validee','a_valider_sb');
  end if;
  select * into r from public.requests where id = q.request_id;
  insert into public.request_events(request_id, kind, message)
    values (q.request_id, 'devis', 'Devis v' || q.version || case when p_accept then ' validé par Super Bock' else ' refusé par Super Bock' end
      || coalesce(nullif(' : ' || p_comment, ' : '), ''));
  perform public.notify_role(array['logistique','admin'], case when p_accept then 'Devis validé par Super Bock' else 'Devis refusé par Super Bock' end,
    '#' || r.number || ' ' || r.title || ' · v' || q.version, '/devis/' || p_id, auth.uid());
end $$;

create or replace function public.delete_quote(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  if not exists (select 1 from public.quotes where id = p_id and status = 'brouillon') then
    raise exception 'Seul un brouillon peut être supprimé';
  end if;
  delete from public.quotes where id = p_id;
end $$;

-- ---------- Droits d'accès ----------
alter table public.vehicles enable row level security;
alter table public.request_assignments enable row level security;
alter table public.article_links enable row level security;
alter table public.quote_rates enable row level security;
alter table public.quotes enable row level security;
alter table public.quote_lines enable row level security;

drop policy if exists p_req_read on public.requests;
create policy p_req_read on public.requests for select to authenticated
  using (public.my_role() <> 'regisseur' or public.regisseur_sees(id));
drop policy if exists p_lines_read on public.request_lines;
create policy p_lines_read on public.request_lines for select to authenticated
  using (public.my_role() <> 'regisseur' or public.regisseur_sees(request_id));
drop policy if exists p_events_read on public.request_events;
create policy p_events_read on public.request_events for select to authenticated
  using (public.my_role() <> 'regisseur' or public.regisseur_sees(request_id));

drop policy if exists p_vehicles_read on public.vehicles;
create policy p_vehicles_read on public.vehicles for select to authenticated using (public.is_staff());
drop policy if exists p_vehicles_write on public.vehicles;
create policy p_vehicles_write on public.vehicles for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_assign_read on public.request_assignments;
create policy p_assign_read on public.request_assignments for select to authenticated
  using (public.is_staff() or (regisseur_id = auth.uid() and public.regisseur_sees(request_id)));

drop policy if exists p_links_read on public.article_links;
create policy p_links_read on public.article_links for select to authenticated using (true);
drop policy if exists p_links_write on public.article_links;
create policy p_links_write on public.article_links for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists p_rates_read on public.quote_rates;
create policy p_rates_read on public.quote_rates for select to authenticated using (public.is_staff());
drop policy if exists p_rates_write on public.quote_rates;
create policy p_rates_write on public.quote_rates for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists p_quotes_read on public.quotes;
create policy p_quotes_read on public.quotes for select to authenticated
  using (public.is_staff() or (public.my_role() = 'client' and status <> 'brouillon'));
drop policy if exists p_qlines_read on public.quote_lines;
create policy p_qlines_read on public.quote_lines for select to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_id
                 and (public.is_staff() or (public.my_role() = 'client' and q.status <> 'brouillon'))));

-- Fichiers : photos/signature de livraison, photos d'articles proposés
drop policy if exists "deliveries_write" on storage.objects;
create policy "deliveries_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'deliveries/%' and (public.is_staff() or public.my_role() = 'regisseur'));
drop policy if exists "proposals_write" on storage.objects;
create policy "proposals_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'proposals/' || auth.uid()::text || '/%');

-- Fonctions internes
revoke execute on function public.revert_reception(uuid) from public, anon, authenticated;
grant execute on function public.start_delivery(uuid, uuid, uuid, text) to authenticated;
grant execute on function public.validate_delivery(uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.add_delivery_photos(uuid, jsonb) to authenticated;
grant execute on function public.delivery_proof(uuid) to authenticated;
grant execute on function public.propose_article(jsonb, jsonb) to authenticated;
grant execute on function public.save_inbound(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.receive_inbound(uuid, jsonb) to authenticated;
grant execute on function public.save_quote(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.send_quote(uuid) to authenticated;
grant execute on function public.answer_quote(uuid, boolean, text) to authenticated;
grant execute on function public.delete_quote(uuid) to authenticated;
grant select on public.vehicles, public.request_assignments, public.article_links, public.quote_rates, public.quotes, public.quote_lines to authenticated;
grant insert, update, delete on public.vehicles, public.article_links, public.quote_rates to authenticated;

-- Quelques tarifs de départ (à ajuster dans l'Admin)
insert into public.quote_rates(category, subcategory, label, unit, price, position)
select * from (values
  ('gestion','Préparation','Préparation de commande','forfait',0,1),
  ('gestion','Stockage','Stockage mensuel','mois',0,2),
  ('transport','Livraison','Livraison Paris / IDF','trajet',0,3),
  ('transport','Livraison','Livraison province','km',0,4),
  ('rh','Installation','Installateur','heure',0,5),
  ('rh','Régie','Régisseur','jour',0,6),
  ('autre','Divers','Frais divers','forfait',0,7)
) v(category, subcategory, label, unit, price, position)
where not exists (select 1 from public.quote_rates);

notify pgrst, 'reload schema';

-- Tarifs des devis : grille Keemia (Louis, 10/12/2026). Prix de vente client HT.
-- Les tarifs d'exemple à 0 € sont désactivés. Peut être relancé sans risque.
update public.quote_rates set active = false where price = 0 and label in
  ('Préparation de commande','Stockage mensuel','Livraison Paris / IDF','Livraison province','Installateur','Régisseur','Frais divers');

insert into public.quote_rates(category, subcategory, label, unit, price, position)
select v.* from (values
  ('gestion','Logistics','Standard request: +48 hours < 1 pallet','order',45,10),
  ('gestion','Logistics','Late request: -48 hours < 1 pallet','order',85,11),
  ('gestion','Logistics','Standard request: +72 hours > 1 pallet','order',55,12),
  ('gestion','Logistics','Late request: -72 hours > 1 pallet','order',85,13),
  ('gestion','Inbound / Outbound','Number of pallets to be determined per activation','pal',15,20),
  ('gestion','Inbound / Outbound','Preparation and loading','order',47,21),
  ('gestion','Inbound / Outbound','Collection and unloading','order',47,22),
  ('transport','Transportation','Pickup / delivery Chilly','activation',210,30),
  ('transport','Transportation','Transport 10m³: 30 minutes loading & 30 minutes unloading included','activation',210,31),
  ('transport','Transportation','Transport 20m³ with tail lift: 30 minutes loading & 30 minutes unloading included','activation',320,32),
  ('transport','Transportation','Transport Heavy Truck with tail lift: 30 minutes loading & 30 minutes unloading included','activation',470,33),
  ('transport','Location','Location 5M3','activation',87,34),
  ('transport','Location','Location 10M3','activation',105,35),
  ('transport','Location','Location 20M3 avec hayon','activation',175,36),
  ('rh','Human resources','Assembly / Disassembly (simple)','activation',150,40),
  ('rh','Human resources','Assembly / Disassembly (night time)','activation',230,41),
  ('rh','Human resources','Electricity: intervention rate per hour','hour',62,42),
  ('rh','Human resources','Carpentry: intervention rate per hour','hour',55,43),
  ('rh','Human resources','[À VALIDER] Lavage tireuses','unité',45,44),
  ('rh','Cleaning','Light cleaning (30 minutes)','activation',30,45),
  ('rh','Cleaning','Medium cleaning (1h)','activation',60,46),
  ('rh','Cleaning','Ultimate cleaning (3h)','activation',130,47)
) v(category, subcategory, label, unit, price, position)
where not exists (select 1 from public.quote_rates q where q.label = v.label);


-- =====================================================================
-- Bloc de modifications n°3 (Louis, 10/12/2026)
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- Livraison au dépôt : colis, palettes, poids total
alter table public.requests add column if not exists parcels integer;
alter table public.requests add column if not exists pallets integer;
alter table public.requests add column if not exists total_weight_kg numeric;

-- Devis : signature manuscrite de Super Bock
alter table public.quotes add column if not exists sb_signature_url text;
alter table public.quotes add column if not exists sb_signer text;
drop function if exists public.answer_quote(uuid, boolean, text);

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
    if r.status in ('en_livraison','livree','recuperee','terminee','annulee') or r.kind <> 'evenement' then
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

create or replace function public.save_inbound(p_id uuid, p_header jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.requests; v_id uuid := p_id; x jsonb; i int := 0;
begin
  if public.my_role() is null or public.my_role() = 'regisseur' then raise exception 'Non autorisé'; end if;
  if coalesce(trim(p_header->>'title'), '') = '' then raise exception 'Donne un titre'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then raise exception 'Ajoute au moins un article'; end if;
  if p_id is null then
    insert into public.requests(title, kind, status, has_delivery, has_pickup, period_mode, created_by)
      values (p_header->>'title', 'depot', 'en_livraison', true, false, 'ponctuelle', auth.uid()) returning id into v_id;
  else
    select * into r from public.requests where id = p_id for update;
    if not found or r.kind <> 'depot' then raise exception 'Demande introuvable'; end if;
    if r.status <> 'en_livraison' then raise exception 'Cette livraison est déjà réceptionnée ou annulée'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() = 'client') then raise exception 'Non autorisé'; end if;
  end if;
  update public.requests set title = p_header->>'title', delivery_at = nullif(p_header->>'delivery_at','')::timestamptz,
    comments = coalesce(p_header->>'comments',''),
    parcels = nullif(p_header->>'parcels','')::int, pallets = nullif(p_header->>'pallets','')::int,
    total_weight_kg = nullif(p_header->>'total_weight_kg','')::numeric, updated_at = now() where id = v_id;
  delete from public.request_lines where request_id = v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    if coalesce((x->>'qty_delivery')::int, 0) > 0 then
      insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, comment, position)
        values (v_id, (x->>'article_id')::uuid, (x->>'qty_delivery')::int, 0, coalesce(x->>'comment',''), i);
      i := i + 1;
    end if;
  end loop;
  insert into public.request_events(request_id, kind, message)
    values (v_id, 'depot', case when p_id is null then 'Livraison au dépôt annoncée' else 'Livraison au dépôt modifiée' end);
  perform public.notify_role(array['logistique','admin'],
    case when p_id is null then 'Livraison au dépôt annoncée' else 'Livraison au dépôt modifiée' end,
    p_header->>'title', '/demandes/' || v_id, auth.uid());
  return v_id;
end $$;

create or replace function public.answer_quote(p_id uuid, p_accept boolean, p_comment text, p_signature_url text default null, p_signer text default null)
returns void language plpgsql security definer set search_path = public as $$
declare q public.quotes; r public.requests;
begin
  if public.my_role() not in ('client','admin') then raise exception 'Réservé à Super Bock'; end if;
  select * into q from public.quotes where id = p_id for update;
  if q.status <> 'a_valider_sb' then raise exception 'Ce devis n''est pas en attente de validation'; end if;
  if p_accept and coalesce(p_signature_url, '') = '' then raise exception 'La signature est obligatoire pour valider le devis'; end if;
  update public.quotes set status = case when p_accept then 'validee' else 'refusee' end,
    sb_validated_by = auth.uid(), sb_validated_at = now(), sb_comment = coalesce(p_comment, ''),
    sb_signature_url = case when p_accept then p_signature_url else null end, sb_signer = nullif(trim(coalesce(p_signer,'')), ''), updated_at = now()
  where id = p_id;
  if p_accept then
    -- les versions précédentes du même devis sont remplacées
    update public.quotes set status = 'remplacee', updated_at = now()
      where request_id = q.request_id and id <> p_id and version < q.version and status in ('validee','a_valider_sb');
  end if;
  select * into r from public.requests where id = q.request_id;
  insert into public.request_events(request_id, kind, message)
    values (q.request_id, 'devis', 'Devis v' || q.version || case when p_accept then ' validé par Super Bock' else ' refusé par Super Bock' end
      || coalesce(nullif(' : ' || p_comment, ' : '), ''));
  perform public.notify_role(array['logistique','admin'], case when p_accept then 'Devis validé par Super Bock' else 'Devis refusé par Super Bock' end,
    '#' || r.number || ' ' || r.title || ' · v' || q.version, '/devis/' || p_id, auth.uid());
end $$;

grant execute on function public.answer_quote(uuid, boolean, text, text, text) to authenticated;

drop policy if exists "quote_signatures_write" on storage.objects;
create policy "quote_signatures_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'quotes/%' and public.my_role() in ('client','admin'));

-- Véhicules Keemia (catégorie = nom)
insert into public.vehicles(name, plate)
select v.* from (values
  ('20m3','FF-412-EB'), ('20m3','FJ-680-QQ'), ('20m3','FB-613-HY'), ('20m3','EM-778-HF'),
  ('12m3','FC-369-VC'), ('12m3','FC-129-VD'), ('12m3','DH-218-MX'), ('12m3','DL-156-QH'), ('12m3','DB-112-RQ'), ('12m3','DJ-081-HQ'),
  ('5m3','FC-167-QR'), ('3m3','BA-431-LP')
) v(name, plate)
where not exists (select 1 from public.vehicles x where upper(replace(x.plate,' ','')) = v.plate);

notify pgrst, 'reload schema';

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

-- =====================================================================
-- Bloc de modifications n°5 (Louis, 11/12/2026)
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

-- ---------- Rôle « Commercial (Keemia) » : lecture seule ----------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','client','logistique','regisseur','commercial'));

create or replace function public.block_readonly() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() = 'commercial' then raise exception 'Accès en lecture seule'; end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.block_readonly() from public, anon, authenticated;

-- ---------- Budgets (gérés par Super Bock) et groupes de demandes (événements) ----------
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.request_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.budgets enable row level security;
alter table public.request_groups enable row level security;
drop policy if exists budgets_read on public.budgets;
create policy budgets_read on public.budgets for select to authenticated using (true);
drop policy if exists budgets_write on public.budgets;
create policy budgets_write on public.budgets for all to authenticated
  using (public.my_role() in ('client','admin')) with check (public.my_role() in ('client','admin'));
drop policy if exists groups_read on public.request_groups;
create policy groups_read on public.request_groups for select to authenticated using (true);
drop policy if exists groups_write on public.request_groups;
create policy groups_write on public.request_groups for all to authenticated
  using (public.my_role() in ('client','admin')) with check (public.my_role() in ('client','admin'));
grant select, insert, update, delete on public.budgets, public.request_groups to authenticated;

-- ---------- Demandes : budget, groupe, PDF de présentation, mise à disposition au dépôt ----------
alter table public.requests add column if not exists budget_id uuid references public.budgets(id);
alter table public.requests add column if not exists group_id uuid references public.request_groups(id) on delete set null;
alter table public.requests add column if not exists presentation_url text;
alter table public.requests add column if not exists presentation_name text;
alter table public.requests drop constraint if exists requests_kind_check;
alter table public.requests add constraint requests_kind_check check (kind in ('evenement','depot','retrait'));

-- Le client dépose le PDF de présentation dans requests/<son id>/
drop policy if exists "request_docs_write" on storage.objects;
create policy "request_docs_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'requests/' || auth.uid()::text || '/%' and public.my_role() <> 'commercial');

-- ---------- Articles : gabarits et mode d'emploi ----------
alter table public.articles add column if not exists template_url text;
alter table public.articles add column if not exists template_name text;
alter table public.articles add column if not exists manual_url text;
alter table public.articles add column if not exists manual_name text;

-- Retirer l'individualisation : les états des pièces sont additionnés dans les quantités
create or replace function public.unindividualize_article(p_article uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a public.articles; n_out int;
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

-- ---------- Devis : validation par email ----------
alter table public.quotes add column if not exists sb_validator_email text;
alter table public.quotes add column if not exists sb_ip text;
alter table public.quotes add column if not exists mail_sent_at timestamptz;
alter table public.quotes add column if not exists mail_sent_to text;
alter table public.quotes add column if not exists reminders integer not null default 0;
create table if not exists public.quote_tokens (
  token_hash text primary key,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
alter table public.quote_tokens enable row level security;  -- aucun accès direct : seul le serveur (clé de service) l'utilise

drop policy if exists p_quotes_read on public.quotes;
create policy p_quotes_read on public.quotes for select to authenticated
  using (public.is_staff() or public.my_role() = 'commercial' or (public.my_role() = 'client' and status <> 'brouillon'));
drop policy if exists p_qlines_read on public.quote_lines;
create policy p_qlines_read on public.quote_lines for select to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_id
                 and (public.is_staff() or public.my_role() = 'commercial' or (public.my_role() = 'client' and q.status <> 'brouillon'))));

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
    select a_id, sum(q)::int as q from wanted where q > 0
      and not exists (select 1 from public.articles pa where pa.id = a_id and pa.pending) group by a_id
  ),
  others as (
    select r.id, r.number, r.title, r.status, r.created_by, rl.article_id as a_id, rl.unit_id as u_id, rl.qty_delivery as q
    from public.requests r join public.request_lines rl on rl.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation')
      and r.has_delivery and r.kind in ('evenement','retrait')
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
  if v_role is null or v_role = 'commercial' then raise exception 'Non autorisé'; end if;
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
  if public.my_role() = 'commercial' then raise exception 'Accès en lecture seule'; end if;
  if p_status = 'annulee' then
    if r.status in ('livree','recuperee','terminee') then raise exception 'Trop tard pour annuler'; end if;
    if r.kind = 'depot' and not public.is_staff() and r.created_by <> auth.uid() and public.my_role() <> 'client' then raise exception 'Non autorisé'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or public.my_role() = 'client') then raise exception 'Non autorisé'; end if;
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

create or replace function public.step_back_request(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.requests; v_prev text; v_returned boolean; v_as public.request_assignments;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  select * into v_as from public.request_assignments where request_id = p_id;
  if not public.is_staff() then
    -- le régisseur peut revenir en arrière sur sa livraison pendant 24 h
    if not (public.my_role() = 'regisseur' and v_as.regisseur_id = auth.uid() and r.status = 'livree'
            and v_as.delivered_at > now() - interval '24 hours') then
      raise exception 'Non autorisé';
    end if;
  end if;

  select exists(select 1 from public.request_lines where request_id = p_id and returned is not null) into v_returned;

  v_prev := case r.status
    when 'en_preparation' then 'en_demande'
    when 'preparee' then 'en_preparation'
    when 'en_livraison' then 'preparee'
    when 'livree' then case when v_as.request_id is not null then 'en_livraison' else 'preparee' end
    when 'recuperee' then case when r.has_delivery then 'livree' else 'en_preparation' end
    when 'terminee' then case when r.kind = 'depot' then 'en_livraison' when r.kind = 'retrait' and not v_returned and not r.has_pickup then 'preparee' when v_returned or r.has_pickup then 'recuperee' else 'livree' end
    when 'annulee' then 'en_demande'
    else null end;
  if v_prev is null then raise exception 'Pas de statut précédent pour cette demande'; end if;

  if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  if r.status = 'terminee' and r.kind = 'depot' then perform public.revert_reception(p_id);
  elsif r.status = 'terminee' and v_returned then perform public.revert_return(p_id); end if;
  if r.status = 'en_livraison' and r.kind = 'evenement' then delete from public.request_assignments where request_id = p_id; end if;
  if r.status = 'livree' and v_as.request_id is not null then
    update public.request_assignments set delivered_at = null where request_id = p_id;
  end if;

  update public.requests set status = v_prev, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, user_id, kind, message)
    values (p_id, case when public.my_role() = 'regisseur' then null else auth.uid() end, 'retour_arriere', 'Retour en arrière : « ' || public.status_label(r.status) || ' » → « ' || public.status_label(v_prev) || ' »');
  if r.created_by <> auth.uid() and not (r.status = 'livree' and v_prev = 'en_livraison') then
    perform public.notify(r.created_by, 'Statut de la demande corrigé', r.title, '/demandes/' || p_id);
  end if;
  return v_prev;
end $$;

create or replace function public.answer_quote(p_id uuid, p_accept boolean, p_comment text, p_signature_url text default null, p_signer text default null)
returns void language plpgsql security definer set search_path = public as $$
declare q public.quotes; r public.requests;
begin
  if public.my_role() <> 'admin' then raise exception 'La validation des devis se fait par email (lien envoyé au valideur)'; end if;
  select * into q from public.quotes where id = p_id for update;
  if q.status <> 'a_valider_sb' then raise exception 'Ce devis n''est pas en attente de validation'; end if;
  update public.quotes set status = case when p_accept then 'validee' else 'refusee' end,
    sb_validated_by = auth.uid(), sb_validated_at = now(), sb_comment = coalesce(p_comment, ''),
    sb_signature_url = case when p_accept then p_signature_url else null end, sb_signer = nullif(trim(coalesce(p_signer,'')), ''), updated_at = now()
  where id = p_id;
  if p_accept then
    -- les versions précédentes du même devis sont remplacées
    update public.quotes set status = 'remplacee', updated_at = now()
      where request_id = q.request_id and id <> p_id and version < q.version and status in ('validee','a_valider_sb');
  end if;
  select * into r from public.requests where id = q.request_id;
  insert into public.request_events(request_id, kind, message)
    values (q.request_id, 'devis', 'Devis v' || q.version || case when p_accept then ' validé par Super Bock' else ' refusé par Super Bock' end
      || coalesce(nullif(' : ' || p_comment, ' : '), ''));
  perform public.notify_role(array['logistique','admin'], case when p_accept then 'Devis validé par Super Bock' else 'Devis refusé par Super Bock' end,
    r.title || ' · v' || q.version, '/devis/' || p_id, auth.uid());
end $$;

-- Réponse du valideur via le lien reçu par email (appelée uniquement par le serveur)
create or replace function public.answer_quote_by_token(p_hash text, p_accept boolean, p_comment text, p_ip text)
returns text language plpgsql security definer set search_path = public as $$
declare t public.quote_tokens; q public.quotes; r public.requests; v_title text;
begin
  select * into t from public.quote_tokens where token_hash = p_hash for update;
  if not found then raise exception 'Lien invalide'; end if;
  if t.used_at is not null then raise exception 'Ce lien a déjà été utilisé'; end if;
  if t.created_at < now() - interval '30 days' then raise exception 'Ce lien a expiré'; end if;
  select * into q from public.quotes where id = t.quote_id for update;
  if q.status <> 'a_valider_sb' then raise exception 'Ce devis n''est plus en attente de validation'; end if;
  update public.quotes set status = case when p_accept then 'validee' else 'refusee' end,
    sb_validated_by = null, sb_validated_at = now(), sb_comment = coalesce(p_comment, ''),
    sb_signer = t.email, sb_validator_email = t.email, sb_ip = p_ip, sb_signature_url = null, updated_at = now()
  where id = q.id;
  if p_accept then
    update public.quotes set status = 'remplacee', updated_at = now()
      where request_id = q.request_id and id <> q.id and version < q.version and status in ('validee','a_valider_sb');
  end if;
  update public.quote_tokens set used_at = now() where quote_id = q.id and used_at is null;
  select * into r from public.requests where id = q.request_id;
  insert into public.request_events(request_id, kind, message)
    values (q.request_id, 'devis', 'Devis v' || q.version || case when p_accept then ' validé' else ' refusé' end
      || ' par email (' || t.email || ')' || coalesce(nullif(' : ' || p_comment, ' : '), ''));
  v_title := case when p_accept then 'Devis validé par Super Bock' else 'Devis refusé par Super Bock' end;
  perform public.notify_role(array['logistique','admin'], v_title, r.title || ' · v' || q.version, '/devis/' || q.id, null);
  perform public.notify(r.created_by, v_title, r.title || ' · v' || q.version, '/devis/' || q.id);
  return case when p_accept then 'validee' else 'refusee' end;
end $$;
revoke execute on function public.answer_quote_by_token(text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.answer_quote_by_token(text, boolean, text, text) to service_role;

-- Supprimer un budget : archivé s'il est déjà utilisé par des demandes
create or replace function public.delete_budget(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('client','admin') then raise exception 'Non autorisé'; end if;
  if exists (select 1 from public.requests where budget_id = p_id) then
    update public.budgets set active = false where id = p_id;
    return 'archive';
  end if;
  delete from public.budgets where id = p_id;
  return 'supprime';
end $$;
-- Supprimer un groupe : les demandes restent, sans groupe
create or replace function public.delete_request_group(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() not in ('client','admin') then raise exception 'Non autorisé'; end if;
  delete from public.request_groups where id = p_id;
end $$;
grant execute on function public.delete_budget(uuid) to authenticated;
grant execute on function public.delete_request_group(uuid) to authenticated;
grant execute on function public.unindividualize_article(uuid) to authenticated;

-- Lecture seule du rôle Commercial : toute écriture est refusée
do $$ declare t text; begin
  foreach t in array array['requests','request_lines','sites','site_favorites','quotes','quote_lines','articles','article_units','photos','budgets','request_groups'] loop
    execute format('drop trigger if exists trg_block_readonly on public.%I', t);
    execute format('create trigger trg_block_readonly before insert or update or delete on public.%I for each row execute function public.block_readonly()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';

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


-- =====================================================================
-- Lot 6 bis (12/12/2026) : un manque de stock ne bloque jamais la préparation
-- La préparation déduit ce qui est en stock (jamais en dessous de 0) et signale l'écart.
-- =====================================================================

create or replace function public.validate_preparation(p_id uuid, p_alloc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_rows int; v_avail int; v_take int; v_short text := ''; r public.requests; a jsonb; l public.request_lines; art public.articles; k text; v int; u text; n int;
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
          -- Un manque de stock ne bloque jamais : on déduit ce qui est en stock (jamais en dessous de 0) et on le signale
          execute format('select %I from public.articles where id = $1',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) into v_avail using art.id;
          v_take := least(v, greatest(v_avail, 0));
          execute format('update public.articles set %1$I = %1$I - $1, last_use = current_date, updated_at = now() where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) using v_take, art.id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (art.id, p_id, 'sortie', k, -v_take, case when v_take < v then 'Stock théorique insuffisant : ' || (v - v_take) || ' pièce(s) sortie(s) en plus' else '' end);
          if v_take < v then v_short := v_short || case when v_short = '' then '' else ', ' end || art.reference || ' (' || k || ' : ' || (v - v_take) || ')'; end if;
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
  insert into public.request_events(request_id, kind, message) values (p_id, 'preparee', 'Préparation validée, stock déduit'
    || case when v_short <> '' then '. ⚠️ Plus de pièces sorties que le stock théorique : ' || v_short || ' (stock mis à 0, à vérifier)' else '' end);
  perform public.notify(r.created_by, 'Préparation terminée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

notify pgrst, 'reload schema';

-- Lot 7 : type de kit, vocabulaire Constituer / Déconditionner
alter table public.articles add column if not exists kit_type text;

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
          values (a.id, 'kit_montage', st, -take, 'Constitution de ' || p_count || ' kit(s) ' || k.reference);
        need := need - take;
      end if;
    end loop;
  end loop;
  update public.articles set qty_good = qty_good + p_count, updated_at = now() where id = p_kit;
  insert into public.stock_movements(article_id, kind, state, qty, note) values (p_kit, 'kit_montage', 'bon', p_count, p_count || ' kit(s) constitué(s)');
end $$;
create or replace function public.dismantle_kits(p_kit uuid, p_count int, p_depot uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare k public.articles; c record;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  if coalesce(p_count, 0) <= 0 then raise exception 'Nombre de kits invalide'; end if;
  select * into k from public.articles where id = p_kit for update;
  if not found or not k.is_kit then raise exception 'Cet article n''est pas un kit'; end if;
  if k.qty_good < p_count then raise exception 'Seulement % kit(s) constitué(s) en bon état', k.qty_good; end if;
  perform set_config('lovegistic.depot', coalesce(p_depot, public.default_depot())::text, true);
  update public.articles set qty_good = qty_good - p_count, updated_at = now() where id = p_kit;
  insert into public.stock_movements(article_id, kind, state, qty, note) values (p_kit, 'kit_demontage', 'bon', -p_count, p_count || ' kit(s) déconditionné(s)');
  for c in select * from public.kit_components where kit_id = p_kit loop
    update public.articles set qty_good = qty_good + c.qty * p_count, updated_at = now() where id = c.article_id and not individualized;
    if found then
      insert into public.stock_movements(article_id, kind, state, qty, note)
        values (c.article_id, 'kit_demontage', 'bon', c.qty * p_count, 'Déconditionnement de ' || p_count || ' kit(s) ' || k.reference);
    end if;
  end loop;
end $$;

-- =====================================================================
-- Lot 8 (14/12/2026)
-- * articles.reservable : visibles dans le Planning du matériel
-- * Disponibilité : le matériel déjà sorti mais dont le retour est prévu
--   avant la nouvelle livraison compte comme disponible
-- =====================================================================
alter table public.articles add column if not exists reservable boolean not null default false;

-- Quantités qui seront revenues au dépôt avant p_before (sorties, retour prévu)
create or replace function public.returning_lines(p_before timestamptz, p_exclude uuid default null)
returns table (request_id uuid, number int, title text, delivery_at timestamptz, pickup_at timestamptz,
  article_id uuid, qty int, units uuid[])
language sql stable security definer set search_path = public as $$
  select r.id, r.number, r.title, r.delivery_at, r.pickup_at, rl.article_id,
    least(rl.qty_pickup, rl.qty_delivery)::int,
    case when rl.prepared ? 'units' then array(select jsonb_array_elements_text(rl.prepared->'units')::uuid) else null end
  from public.requests r join public.request_lines rl on rl.request_id = r.id
  where r.status in ('preparee','en_livraison','livree','recuperee')
    and r.kind in ('evenement','retrait') and r.has_delivery and r.has_pickup
    and r.pickup_at is not null and r.pickup_at <= coalesce(p_before, now())
    and (p_exclude is null or r.id <> p_exclude)
    and rl.qty_pickup > 0 and rl.qty_delivery > 0
$$;
grant execute on function public.returning_lines(timestamptz, uuid) to authenticated;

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
    select a_id, sum(q)::int as q from wanted where q > 0
      and not exists (select 1 from public.articles pa where pa.id = a_id and pa.pending) group by a_id
  ),
  others as (
    select r.id, r.number, r.title, r.status, r.created_by, rl.article_id as a_id, rl.unit_id as u_id, rl.qty_delivery as q
    from public.requests r join public.request_lines rl on rl.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation')
      and r.has_delivery and r.kind in ('evenement','retrait')
      and (p_exclude is null or r.id <> p_exclude)
      and public.req_window(r) && w
      and rl.qty_delivery > 0
  ),
  art as (
    select wa.a_id, wa.q,
      (coalesce((select (s.good + s.medium + s.bad) from public.article_stock s where s.article_id = wa.a_id), 0)
       -- Lot 8 : matériel sorti qui sera revenu avant la livraison
       + coalesce((select sum(rt.qty) from public.returning_lines(lower(w), p_exclude) rt where rt.article_id = wa.a_id), 0))::int as phys,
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
    (not u.in_stock and not exists (select 1 from public.returning_lines(lower(w), p_exclude) rt where w2.u_id = any(rt.units)))
    or u.state = 'hs' or not u.active
    or exists (select 1 from others o where o.u_id = w2.u_id)
  );
end $$;


-- Notes « utilisé avant » : pour chaque article demandé, les demandes en cours dont il revient avant la livraison
create or replace function public.availability_notes(p_lines jsonb, p_delivery_at timestamptz, p_exclude uuid default null)
returns table (article_id uuid, request_id uuid, number int, title text, delivery_at timestamptz, pickup_at timestamptz, qty int)
language sql stable security definer set search_path = public as $$
  select rt.article_id, rt.request_id, rt.number, rt.title, rt.delivery_at, rt.pickup_at, rt.qty
  from public.returning_lines(coalesce(p_delivery_at, now()), p_exclude) rt
  where rt.article_id in (select (l->>'article_id')::uuid from jsonb_array_elements(p_lines) l where coalesce((l->>'qty_delivery')::int, 0) > 0)
  order by rt.pickup_at desc
$$;
grant execute on function public.availability_notes(jsonb, timestamptz, uuid) to authenticated;

notify pgrst, 'reload schema';

-- =====================================================================
-- Lot 9 (14/12/2026)
-- * Préparation : quantité préparée modifiable (plus ou moins que demandé),
--   la quantité demandée reste visible (request_lines.qty_requested)
-- * Validateurs de devis par budget (budgets.validators)
-- =====================================================================
alter table public.request_lines add column if not exists qty_requested integer;
alter table public.budgets add column if not exists validators text[] not null default '{}';

create or replace function public.validate_preparation(p_id uuid, p_alloc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_diff text := ''; v_rows int; v_avail int; v_take int; v_short text := ''; r public.requests; a jsonb; l public.request_lines; art public.articles; k text; v int; u text; n int;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'en_preparation' then raise exception 'La demande doit être « en préparation »'; end if;

  for a in select * from jsonb_array_elements(p_alloc) loop
    select * into l from public.request_lines where id = (a->>'line_id')::uuid and request_id = p_id;
    if not found then raise exception 'Ligne inconnue'; end if;
    if l.qty_delivery = 0 and coalesce(l.qty_requested, 0) = 0 then continue; end if;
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
      -- Lot 9 : la logistique peut préparer plus ou moins que demandé ; on garde la quantité demandée
      if n <> l.qty_delivery then
        update public.request_lines set qty_requested = coalesce(qty_requested, qty_delivery), qty_delivery = n,
          qty_pickup = case when qty_pickup = qty_delivery then n else qty_pickup end where id = l.id;
        v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_delivery || ' → ' || n || ')';
      end if;
      update public.request_lines set prepared = jsonb_build_object('units', a->'units') where id = l.id;
    else
      n := 0;
      for k in select unnest(array['bon','moyen','mauvais']) loop
        v := coalesce((a->>k)::int, 0);
        if v < 0 then raise exception 'Quantité négative'; end if;
        if v > 0 then
          -- Un manque de stock ne bloque jamais : on déduit ce qui est en stock (jamais en dessous de 0) et on le signale
          execute format('select %I from public.articles where id = $1',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) into v_avail using art.id;
          v_take := least(v, greatest(v_avail, 0));
          execute format('update public.articles set %1$I = %1$I - $1, last_use = current_date, updated_at = now() where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) using v_take, art.id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (art.id, p_id, 'sortie', k, -v_take, case when v_take < v then 'Stock théorique insuffisant : ' || (v - v_take) || ' pièce(s) sortie(s) en plus' else '' end);
          if v_take < v then v_short := v_short || case when v_short = '' then '' else ', ' end || art.reference || ' (' || k || ' : ' || (v - v_take) || ')'; end if;
          n := n + v;
        end if;
      end loop;
      -- Lot 9 : la logistique peut préparer plus ou moins que demandé ; on garde la quantité demandée
      if n <> l.qty_delivery then
        update public.request_lines set qty_requested = coalesce(qty_requested, qty_delivery), qty_delivery = n,
          qty_pickup = case when qty_pickup = qty_delivery then n else qty_pickup end where id = l.id;
        v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_delivery || ' → ' || n || ')';
      end if;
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
  insert into public.request_events(request_id, kind, message) values (p_id, 'preparee', 'Préparation validée, stock déduit'
    || case when v_diff <> '' then '. Quantités ajustées par la logistique : ' || v_diff else '' end
    || case when v_short <> '' then '. ⚠️ Plus de pièces sorties que le stock théorique : ' || v_short || ' (stock mis à 0, à vérifier)' else '' end);
  perform public.notify(r.created_by, 'Préparation terminée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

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
  -- Lot 9 : on revient aux quantités demandées par le client
  update public.request_lines set qty_delivery = qty_requested,
    qty_pickup = case when qty_pickup = qty_delivery then qty_requested else qty_pickup end, qty_requested = null
    where request_id = p_request and qty_requested is not null;
end $$;

notify pgrst, 'reload schema';

-- =====================================================================
-- Lot 10 : module Animations, récupération par le régisseur (quantités + photos)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) Les actions métier (RPC) des rôles « lecture seule » (animateur) passent le garde-fou
-- ---------------------------------------------------------------------
create or replace function public.block_readonly() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.rpc_ok', true), '') = 'on' then return coalesce(new, old); end if;
  if public.my_role() in ('commercial','animateur') then raise exception 'Accès en lecture seule'; end if;
  return coalesce(new, old);
end $$;

-- ---------------------------------------------------------------------
-- 1) Sites : Événements ou Animations
-- ---------------------------------------------------------------------
alter table public.sites add column if not exists usage text not null default 'evenement';
do $$ begin
  alter table public.sites add constraint sites_usage_check check (usage in ('evenement','animation'));
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 2) Types d'animation : matériel réutilisable + kit de consommables + quota
-- ---------------------------------------------------------------------
create table if not exists public.animation_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  kit_id uuid references public.articles(id) on delete set null,
  quota integer not null default 0 check (quota >= 0),
  photo_url text,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.animation_gear (
  type_id uuid not null references public.animation_types(id) on delete cascade,
  article_id uuid not null references public.articles(id) on delete restrict,
  qty integer not null default 1 check (qty > 0),
  position integer not null default 0,
  primary key (type_id, article_id)
);

create or replace function public.can_manage_animations() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin','logistique','chef_projet'), false)
$$;

alter table public.animation_types enable row level security;
alter table public.animation_gear enable row level security;
drop policy if exists p_anim_types_read on public.animation_types;
create policy p_anim_types_read on public.animation_types for select to authenticated using (public.my_role() <> 'regisseur');
drop policy if exists p_anim_types_write on public.animation_types;
create policy p_anim_types_write on public.animation_types for all to authenticated using (public.can_manage_animations()) with check (public.can_manage_animations());
drop policy if exists p_anim_gear_read on public.animation_gear;
create policy p_anim_gear_read on public.animation_gear for select to authenticated using (public.my_role() <> 'regisseur');
drop policy if exists p_anim_gear_write on public.animation_gear;
create policy p_anim_gear_write on public.animation_gear for all to authenticated using (public.can_manage_animations()) with check (public.can_manage_animations());
drop trigger if exists trg_block_readonly on public.animation_types;
create trigger trg_block_readonly before insert or update or delete on public.animation_types for each row execute function public.block_readonly();
drop trigger if exists trg_block_readonly on public.animation_gear;
create trigger trg_block_readonly before insert or update or delete on public.animation_gear for each row execute function public.block_readonly();

-- ---------------------------------------------------------------------
-- 3) Demandes d'animation, quantités déclarées (régisseur / animateur), récupération
-- ---------------------------------------------------------------------
alter table public.requests drop constraint if exists requests_kind_check;
alter table public.requests add constraint requests_kind_check check (kind in ('evenement','depot','retrait','animation'));
alter table public.requests add column if not exists animation_type_id uuid references public.animation_types(id) on delete set null;
alter table public.requests add column if not exists animation_dates date[];
alter table public.requests add column if not exists animateur_id uuid references public.profiles(id) on delete set null;
alter table public.requests add column if not exists animation_report jsonb;
alter table public.requests add column if not exists received_at timestamptz;

-- materiel (réutilisable, rattaché au type) / kit (consommables) / supplementaire (sur demande)
alter table public.request_lines add column if not exists anim_role text;
-- quantités déclarées sur le terrain : { "qty": n } ou, pour un kit, { "components": { article_id: n } }
alter table public.request_lines add column if not exists declared jsonb;

alter table public.request_assignments alter column regisseur_id drop not null;
alter table public.request_assignments add column if not exists pickup_regisseur_id uuid references public.profiles(id) on delete set null;
alter table public.request_assignments add column if not exists pickup_assigned_at timestamptz;
alter table public.request_assignments add column if not exists pickup_done_at timestamptz;
alter table public.request_assignments add column if not exists pickup_photos jsonb not null default '[]'::jsonb;
alter table public.request_assignments add column if not exists pickup_note text not null default '';

-- Le régisseur voit ses livraisons et ses récupérations
create or replace function public.regisseur_sees(p_request uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.request_assignments a join public.requests r on r.id = a.request_id
    where a.request_id = p_request and (
      (a.regisseur_id = auth.uid() and (r.status = 'en_livraison' or (r.status = 'livree' and a.delivered_at > now() - interval '24 hours')))
      or (a.pickup_regisseur_id = auth.uid() and (r.status = 'livree' or (r.status = 'recuperee' and a.pickup_done_at > now() - interval '24 hours')))
    )
  )
$$;
drop policy if exists p_assign_read on public.request_assignments;
create policy p_assign_read on public.request_assignments for select to authenticated
  using (public.is_staff() or ((regisseur_id = auth.uid() or pickup_regisseur_id = auth.uid()) and public.regisseur_sees(request_id)));

create or replace function public.delivery_proof(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('delivered_at', a.delivered_at, 'signature_url', a.signature_url,
    'signer_name', a.signer_name, 'photos', a.photos, 'note', a.delivery_note,
    'pickup_done_at', a.pickup_done_at, 'pickup_photos', a.pickup_photos, 'pickup_note', a.pickup_note)
  from public.request_assignments a
  where a.request_id = p_id and (public.my_role() <> 'regisseur' or public.regisseur_sees(p_id))
$$;

-- Les animations bloquent le matériel comme les événements
create or replace function public.returning_lines(p_before timestamptz, p_exclude uuid default null)
returns table(request_id uuid, number integer, title text, delivery_at timestamptz, pickup_at timestamptz, article_id uuid, qty integer, units uuid[])
language sql stable security definer set search_path = public as $$
  select r.id, r.number, r.title, r.delivery_at, r.pickup_at, rl.article_id,
    least(rl.qty_pickup, rl.qty_delivery)::int,
    case when rl.prepared ? 'units' then array(select jsonb_array_elements_text(rl.prepared->'units')::uuid) else null end
  from public.requests r join public.request_lines rl on rl.request_id = r.id
  where r.status in ('preparee','en_livraison','livree','recuperee')
    and r.kind in ('evenement','retrait','animation') and r.has_delivery and r.has_pickup
    and r.pickup_at is not null and r.pickup_at <= coalesce(p_before, now())
    and (p_exclude is null or r.id <> p_exclude)
    and rl.qty_pickup > 0 and rl.qty_delivery > 0
$$;

create or replace function public.check_availability(p_lines jsonb, p_delivery_at timestamptz, p_pickup_at timestamptz, p_has_pickup boolean, p_exclude uuid default null)
returns table(article_id uuid, unit_id uuid, requested integer, available integer, conflicts jsonb)
language plpgsql stable security definer set search_path = public as $$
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
    select a_id, sum(q)::int as q from wanted where q > 0
      and not exists (select 1 from public.articles pa where pa.id = a_id and pa.pending) group by a_id
  ),
  others as (
    select r.id, r.number, r.title, r.status, r.created_by, rl.article_id as a_id, rl.unit_id as u_id, rl.qty_delivery as q
    from public.requests r join public.request_lines rl on rl.request_id = r.id
    where r.status in ('reservation','en_demande','en_preparation')
      and r.has_delivery and r.kind in ('evenement','retrait','animation')
      and (p_exclude is null or r.id <> p_exclude)
      and public.req_window(r) && w
      and rl.qty_delivery > 0
  ),
  art as (
    select wa.a_id, wa.q,
      (coalesce((select (s.good + s.medium + s.bad) from public.article_stock s where s.article_id = wa.a_id), 0)
       + coalesce((select sum(rt.qty) from public.returning_lines(lower(w), p_exclude) rt where rt.article_id = wa.a_id), 0))::int as phys,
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
  select w2.a_id, w2.u_id, 1, 0,
    coalesce((select jsonb_agg(jsonb_build_object(
        'request_id', o.id, 'number', o.number, 'title', o.title, 'status', o.status,
        'creator', trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), 'creator_email', p.email, 'qty', 1))
      from others o left join public.profiles p on p.id = o.created_by where o.u_id = w2.u_id), '[]'::jsonb)
  from wanted w2 join public.article_units u on u.id = w2.u_id
  where w2.u_id is not null and w2.q > 0 and (
    (not u.in_stock and not exists (select 1 from public.returning_lines(lower(w), p_exclude) rt where w2.u_id = any(rt.units)))
    or u.state = 'hs' or not u.active
    or exists (select 1 from others o where o.u_id = w2.u_id)
  );
end $$;

-- ---------------------------------------------------------------------
-- 4) Indicateurs par type : quota, kits constitués / constituables, activable max
-- ---------------------------------------------------------------------
-- Pièces utilisables (bon + moyen) d'un article : en stock + sorties qui doivent revenir
create or replace function public.usable_owned(p_article uuid) returns integer
language sql stable security definer set search_path = public as $$
  select (coalesce((select s.good + s.medium from public.article_stock s where s.article_id = p_article), 0)
    + coalesce((select sum(least(rl.qty_pickup, rl.qty_delivery)) from public.request_lines rl join public.requests r on r.id = rl.request_id
        where rl.article_id = p_article and r.status in ('preparee','en_livraison','livree','recuperee') and rl.qty_pickup > 0), 0))::int
$$;

create or replace function public.animation_overview()
returns table(type_id uuid, quota integer, used integer, quota_left integer, kits_built integer, kits_constituable integer, max_activable integer, planned integer)
language sql stable security definer set search_path = public as $$
  select t.id, t.quota,
    u.used, greatest(t.quota - u.used, 0),
    coalesce((select s.good + s.medium from public.article_stock s where s.article_id = t.kit_id), 0)::int,
    (select min(floor(coalesce((select s.good + s.medium from public.article_stock s where s.article_id = kc.article_id), 0) / kc.qty))::int
       from public.kit_components kc where kc.kit_id = t.kit_id),
    (select min(floor(public.usable_owned(g.article_id) / g.qty))::int from public.animation_gear g where g.type_id = t.id),
    u.planned
  from public.animation_types t
  cross join lateral (
    select coalesce(sum(cardinality(r.animation_dates)) filter (where r.status in ('en_preparation','preparee','en_livraison','livree','recuperee','terminee')), 0)::int as used,
           coalesce(sum(cardinality(r.animation_dates)) filter (where r.status in ('en_demande','en_preparation','preparee','en_livraison','livree')), 0)::int as planned
    from public.requests r where r.kind = 'animation' and r.animation_type_id = t.id
  ) u
  where public.my_role() is not null and public.my_role() <> 'regisseur'
$$;

-- Fenêtre bloquée : du lendemain de J-1 0h au soir de J+1 (dates enchaînées = un seul bloc)
create or replace function public.anim_window_start(p_dates date[]) returns timestamptz
language sql immutable as $$ select ((select min(d) from unnest(p_dates) d) - 1)::timestamp at time zone 'Europe/Paris' $$;
create or replace function public.anim_window_end(p_dates date[]) returns timestamptz
language sql immutable as $$ select (((select max(d) from unnest(p_dates) d) + 1)::timestamp + interval '23 hours 59 minutes') at time zone 'Europe/Paris' $$;

-- Alerte de disponibilité (jamais bloquante) pour une demande d'animation
create or replace function public.animation_check(p_type uuid, p_dates date[], p_extra jsonb, p_exclude uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.animation_types; o record; v_n int := coalesce(cardinality(p_dates), 0); v_lines jsonb; v_gear jsonb;
begin
  select * into t from public.animation_types where id = p_type;
  if not found or v_n = 0 then return null; end if;
  select * into o from public.animation_overview() x where x.type_id = p_type;
  select coalesce(jsonb_agg(jsonb_build_object('article_id', g.article_id, 'qty_delivery', g.qty)), '[]'::jsonb) into v_lines
    from public.animation_gear g where g.type_id = p_type;
  v_lines := v_lines || coalesce((select jsonb_agg(jsonb_build_object('article_id', e->>'article_id', 'qty_delivery', coalesce((e->>'qty')::int, 0)))
    from jsonb_array_elements(coalesce(p_extra, '[]'::jsonb)) e), '[]'::jsonb);
  select coalesce(jsonb_agg(jsonb_build_object('article_id', c.article_id, 'requested', c.requested, 'available', c.available, 'conflicts', c.conflicts,
      'reference', a.reference, 'name', a.name_fr)), '[]'::jsonb) into v_gear
    from public.check_availability(v_lines, public.anim_window_start(p_dates), public.anim_window_end(p_dates), true, p_exclude) c
    join public.articles a on a.id = c.article_id;
  -- la demande en cours de modification ne compte pas dans le quota utilisé
  return jsonb_build_object('needed', v_n, 'quota', o.quota,
    'quota_left', o.quota_left + coalesce((select cardinality(r.animation_dates) from public.requests r where r.id = p_exclude
        and r.status in ('en_preparation','preparee','en_livraison','livree','recuperee','terminee')), 0),
    'kits_built', o.kits_built + coalesce((select sum(rl.qty_delivery) from public.request_lines rl join public.requests r on r.id = rl.request_id
        where r.id = p_exclude and rl.anim_role = 'kit' and r.status in ('preparee','en_livraison')), 0),
    'kits_constituable', o.kits_constituable, 'has_kit', t.kit_id is not null, 'gear', v_gear);
end $$;

-- ---------------------------------------------------------------------
-- 5) Enregistrer une demande d'animation
-- ---------------------------------------------------------------------
create or replace function public.save_animation_request(p_id uuid, p_header jsonb, p_extra jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.requests; t public.animation_types; s public.sites; v_id uuid := p_id; v_role text := public.my_role();
  v_dates date[]; v_n int; v_title text; v_old_lines jsonb; v_new_lines jsonb; v_old_header jsonb; v_was_ack boolean := false; v_link text;
begin
  if v_role is null or v_role not in ('admin','logistique','client','client_com','chef_projet') then raise exception 'Non autorisé'; end if;
  select * into t from public.animation_types where id = nullif(p_header->>'animation_type_id','')::uuid;
  if not found then raise exception 'Choisis le type d''animation'; end if;
  select * into s from public.sites where id = nullif(p_header->>'site_id','')::uuid;
  if not found then raise exception 'Choisis le site de l''animation'; end if;
  select array_agg(distinct d order by d) into v_dates
    from (select (jsonb_array_elements_text(coalesce(p_header->'dates', '[]'::jsonb)))::date d) x where d is not null;
  v_n := coalesce(cardinality(v_dates), 0);
  if v_n = 0 then raise exception 'Indique au moins une date d''animation'; end if;
  if v_dates[1] < (now() at time zone 'Europe/Paris')::date then raise exception 'Une date d''animation est déjà passée'; end if;

  v_title := t.name || ' – ' || s.name || ' – ' || (select string_agg(to_char(d, 'DD/MM/YYYY'), ', ' order by d) from unnest(v_dates) d);

  if p_id is null then
    if not t.active then raise exception 'Ce type d''animation n''est plus proposé'; end if;
    insert into public.requests(title, status, kind, created_by, period_mode, has_delivery, has_pickup)
      values (v_title, 'en_demande', 'animation', auth.uid(), 'periode', true, true) returning id into v_id;
  else
    select * into r from public.requests where id = p_id for update;
    if not found or r.kind <> 'animation' then raise exception 'Demande introuvable'; end if;
    if r.status in ('livree','recuperee','terminee','annulee') then raise exception 'Cette animation ne peut plus être modifiée (statut : %)', public.status_label(r.status); end if;
    if (now() at time zone 'Europe/Paris')::date > r.animation_dates[1] then raise exception 'L''animation a déjà commencé : elle ne peut plus être modifiée'; end if;
    if not (public.is_staff() or v_role = 'chef_projet' or r.created_by = auth.uid() or v_role in ('client','client_com')) then raise exception 'Non autorisé'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('article_id', article_id, 'unit_id', unit_id, 'qty_delivery', qty_delivery, 'qty_pickup', qty_pickup)), '[]'::jsonb)
      into v_old_lines from public.request_lines where request_id = p_id;
    v_old_header := jsonb_build_object('delivery_at', r.delivery_at, 'pickup_at', r.pickup_at, 'delivery_site_id', r.delivery_site_id,
      'animation_dates', to_jsonb(r.animation_dates), 'animation_type_id', r.animation_type_id);
    v_was_ack := r.status in ('en_preparation','preparee','en_livraison');
    if r.status in ('preparee','en_livraison') then perform public.revert_preparation(p_id); end if;
  end if;

  update public.requests set
    title = v_title, kind = 'animation', status = 'en_demande',
    animation_type_id = t.id, animation_dates = v_dates,
    delivery_site_id = s.id, pickup_site_id = s.id,
    delivery_at = public.anim_window_start(v_dates), pickup_at = public.anim_window_end(v_dates),
    has_delivery = true, has_pickup = true, period_mode = 'periode',
    budget_id = coalesce(nullif(p_header->>'budget_id','')::uuid, budget_id),
    comments = coalesce(p_header->>'comments', ''),
    modified_since_ack = case when v_was_ack then true else modified_since_ack end,
    updated_at = now()
  where id = v_id;

  -- Matériel : réutilisable du type, kit de consommables (un par date), compléments sur demande
  v_new_lines := '[]'::jsonb;
  delete from public.request_lines where request_id = v_id;
  insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, anim_role, position)
    select v_id, g.article_id, g.qty, g.qty, 'materiel', g.position from public.animation_gear g where g.type_id = t.id;
  if t.kit_id is not null then
    insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, anim_role, position)
      values (v_id, t.kit_id, v_n, 0, 'kit', 500);
  end if;
  insert into public.request_lines(request_id, article_id, qty_delivery, qty_pickup, comment, anim_role, position)
    select v_id, (e->>'article_id')::uuid, greatest(coalesce((e->>'qty')::int, 1), 1), greatest(coalesce((e->>'qty')::int, 1), 1),
      coalesce(e->>'comment', ''), 'supplementaire', 600 + ord::int
    from jsonb_array_elements(coalesce(p_extra, '[]'::jsonb)) with ordinality x(e, ord)
    where nullif(e->>'article_id','') is not null;

  v_link := '/demandes/' || v_id;
  if p_id is null then
    insert into public.request_events(request_id, kind, message) values (v_id, 'creation', 'Demande d''animation envoyée (' || v_n || ' date' || case when v_n > 1 then 's' else '' end || ')');
    perform public.notify_role(array['chef_projet','admin'], 'Nouvelle demande d''animation', v_title, v_link, auth.uid());
  else
    select coalesce(jsonb_agg(jsonb_build_object('article_id', article_id, 'unit_id', unit_id, 'qty_delivery', qty_delivery, 'qty_pickup', qty_pickup)), '[]'::jsonb)
      into v_new_lines from public.request_lines where request_id = v_id;
    update public.requests set last_change = jsonb_build_object('at', now(), 'by', auth.uid(), 'lines', public.lines_diff(v_old_lines, v_new_lines),
      'old_header', v_old_header, 'previous_status', r.status) where id = v_id;
    insert into public.request_events(request_id, kind, message, data) values (v_id, 'modification',
      case when v_was_ack then 'Animation modifiée : elle repasse en « en demande » (à revalider par le chef de projet)' else 'Animation modifiée' end,
      jsonb_build_object('old_header', v_old_header, 'previous_status', r.status));
    perform public.notify_role(array['chef_projet','admin'] || case when r.status in ('preparee','en_livraison') then array['logistique'] else array[]::text[] end,
      'Demande d''animation modifiée', v_title, v_link, auth.uid());
    if r.animateur_id is not null and r.animateur_id <> auth.uid() then perform public.notify(r.animateur_id, 'Animation modifiée', v_title, v_link); end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 6) Statuts : le chef de projet valide la prise en compte d'une animation
-- ---------------------------------------------------------------------
create or replace function public.status_label(p text) returns text language sql immutable as $$
  select case p when 'reservation' then 'Pré-réservation' when 'en_demande' then 'En demande'
    when 'en_preparation' then 'En préparation' when 'preparee' then 'En attente de livraison'
    when 'en_livraison' then 'En cours de livraison'
    when 'livree' then 'Livrée' when 'recuperee' then 'Récupérée' when 'terminee' then 'Terminée'
    when 'annulee' then 'Annulée' else p end
$$;

create or replace function public.set_request_status(p_id uuid, p_status text, p_message text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_label text; v_link text; v_role text := public.my_role(); v_anim boolean;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if v_role in ('commercial','animateur') then raise exception 'Accès en lecture seule'; end if;
  v_anim := r.kind = 'animation';
  if p_status = 'annulee' then
    if r.status in ('livree','recuperee','terminee') then raise exception 'Trop tard pour annuler'; end if;
    if r.kind = 'depot' and not public.is_staff() and r.created_by <> auth.uid() and v_role not in ('client','chef_projet') then raise exception 'Non autorisé'; end if;
    if not (public.is_staff() or r.created_by = auth.uid() or v_role in ('client','chef_projet') or (v_anim and v_role = 'client_com')) then raise exception 'Non autorisé'; end if;
    if r.status in ('preparee','en_livraison') then perform public.revert_preparation(p_id); end if;
  elsif v_anim then
    if not (public.is_staff() or v_role = 'chef_projet') then raise exception 'Réservé au chef de projet'; end if;
    if not (r.status = 'en_demande' and p_status = 'en_preparation') then
      raise exception 'Changement de statut impossible (% vers %)', r.status, p_status;
    end if;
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
    when v_anim and p_status = 'en_preparation' then 'Animation validée par le chef de projet, préparation à faire'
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
  if v_anim and p_status = 'en_preparation' then
    perform public.notify_role(array['logistique'], 'Animation à préparer', r.title, v_link, auth.uid());
  end if;
  if p_status = 'annulee' then
    perform public.notify_role(array['logistique','admin'] || case when v_anim then array['chef_projet'] else array[]::text[] end, v_label, r.title, v_link, auth.uid());
    if v_anim and r.animateur_id is not null then perform public.notify(r.animateur_id, 'Animation annulée', r.title, v_link); end if;
  end if;
end $$;

-- Affecter l'animateur / l'animatrice
create or replace function public.assign_animateur(p_id uuid, p_animateur uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; p public.profiles;
begin
  if not (public.is_staff() or public.my_role() = 'chef_projet') then raise exception 'Réservé au chef de projet'; end if;
  select * into r from public.requests where id = p_id for update;
  if not found or r.kind <> 'animation' then raise exception 'Animation introuvable'; end if;
  if r.status in ('recuperee','terminee','annulee') then raise exception 'Animation terminée'; end if;
  if p_animateur is not null then
    select * into p from public.profiles where id = p_animateur and role = 'animateur' and active;
    if not found then raise exception 'Choisis un animateur ou une animatrice Keemia'; end if;
  end if;
  if r.status = 'livree' and p_animateur is distinct from r.animateur_id then raise exception 'Le matériel est déjà remis : impossible de changer d''animateur'; end if;
  update public.requests set animateur_id = p_animateur, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'animateur',
    case when p_animateur is null then 'Animateur retiré' else 'Animateur affecté : ' || trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')) end);
  if p_animateur is not null then perform public.notify(p_animateur, 'Nouvelle animation confiée', r.title, '/demandes/' || p_id); end if;
end $$;

-- L'animateur confirme avoir reçu tout le matériel
create or replace function public.confirm_animation_receipt(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; v_who text;
begin
  perform set_config('app.rpc_ok', 'on', true);
  select * into r from public.requests where id = p_id for update;
  if not found or r.kind <> 'animation' then raise exception 'Animation introuvable'; end if;
  if not (public.is_staff() or r.animateur_id = auth.uid()) then raise exception 'Réservé à l''animateur affecté'; end if;
  if r.status <> 'preparee' then raise exception 'Le matériel n''est pas encore préparé'; end if;
  if r.animateur_id is null then raise exception 'Affecte d''abord un animateur ou une animatrice'; end if;
  select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) into v_who from public.profiles where id = r.animateur_id;
  update public.requests set status = 'livree', received_at = now(), updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'livree',
    'Matériel remis : ' || v_who || ' confirme avoir reçu tout le matériel listé'
    || case when r.animateur_id <> auth.uid() then ' (validé par la logistique)' else '' end
    || coalesce(nullif(' : ' || p_note, ' : '), ''));
  perform public.notify(r.created_by, 'Matériel remis à l''animateur', r.title, '/demandes/' || p_id);
  perform public.notify_role(array['logistique','admin'], 'Matériel remis à l''animateur', r.title, '/demandes/' || p_id, auth.uid());
end $$;

-- Fin d'animation : matériel restant + compte rendu, puis vérification par la logistique
create or replace function public.declare_animation_return(p_id uuid, p_lines jsonb, p_report jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; x jsonb; v_who text;
begin
  perform set_config('app.rpc_ok', 'on', true);
  select * into r from public.requests where id = p_id for update;
  if not found or r.kind <> 'animation' then raise exception 'Animation introuvable'; end if;
  if not (public.is_staff() or r.animateur_id = auth.uid()) then raise exception 'Réservé à l''animateur affecté'; end if;
  if r.status <> 'livree' then raise exception 'Le matériel doit d''abord être remis à l''animateur'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    update public.request_lines set declared = x - 'line_id' where id = (x->>'line_id')::uuid and request_id = p_id;
  end loop;
  update public.requests set status = 'recuperee', animation_report = p_report, updated_at = now() where id = p_id;
  select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) into v_who from public.profiles where id = auth.uid();
  insert into public.request_events(request_id, kind, message) values (p_id, 'recuperee',
    'Animation terminée : matériel restant déclaré par ' || v_who || ', vérification logistique à faire');
  perform public.notify_role(array['logistique','admin'], 'Retour d''animation à vérifier', r.title, '/demandes/' || p_id, auth.uid());
  perform public.notify(r.created_by, 'Animation terminée', r.title, '/demandes/' || p_id);
end $$;

-- ---------------------------------------------------------------------
-- 7) Récupération sur site par un régisseur : quantités par référence + photos
-- ---------------------------------------------------------------------
create or replace function public.assign_pickup(p_id uuid, p_regisseur uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; p public.profiles;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if not found or r.kind <> 'evenement' or r.status <> 'livree' or not r.has_pickup then raise exception 'La demande doit être livrée avec une récupération prévue'; end if;
  select * into p from public.profiles where id = p_regisseur and role in ('regisseur','logistique','admin') and active;
  if not found then raise exception 'Choisis un régisseur'; end if;
  insert into public.request_assignments(request_id, pickup_regisseur_id, pickup_assigned_at) values (p_id, p_regisseur, now())
    on conflict (request_id) do update set pickup_regisseur_id = excluded.pickup_regisseur_id, pickup_assigned_at = now();
  insert into public.request_events(request_id, kind, message) values (p_id, 'recuperation',
    'Récupération confiée à ' || trim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')));
  perform public.notify(p_regisseur, 'Récupération à faire', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $$;

create or replace function public.validate_pickup(p_id uuid, p_lines jsonb, p_photos jsonb, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; a public.request_assignments; x jsonb; l public.request_lines; art public.articles; v int; v_diff text := ''; v_who text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.status <> 'livree' or not r.has_pickup or r.kind <> 'evenement' then raise exception 'Aucune récupération en cours pour cette demande'; end if;
  select * into a from public.request_assignments where request_id = p_id;
  if not (public.is_staff() or (a.pickup_regisseur_id = auth.uid())) then raise exception 'Non autorisé'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select * into l from public.request_lines where id = (x->>'line_id')::uuid and request_id = p_id;
    if not found then continue; end if;
    v := greatest(coalesce((x->>'qty')::int, 0), 0);
    update public.request_lines set declared = jsonb_build_object('qty', v) where id = l.id;
    if v <> l.qty_pickup then
      select * into art from public.articles where id = l.article_id;
      v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_pickup || ' prévu, ' || v || ' récupéré)';
    end if;
  end loop;
  insert into public.request_assignments(request_id, pickup_regisseur_id, pickup_done_at, pickup_photos, pickup_note)
    values (p_id, auth.uid(), now(), coalesce(p_photos, '[]'::jsonb), coalesce(p_note, ''))
    on conflict (request_id) do update set pickup_regisseur_id = coalesce(public.request_assignments.pickup_regisseur_id, auth.uid()),
      pickup_done_at = now(), pickup_photos = public.request_assignments.pickup_photos || coalesce(p_photos, '[]'::jsonb), pickup_note = coalesce(p_note, '');
  update public.requests set status = 'recuperee', updated_at = now() where id = p_id;
  select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) into v_who from public.profiles where id = auth.uid();
  insert into public.request_events(request_id, user_id, kind, message) values (p_id, case when public.my_role() = 'regisseur' then null else auth.uid() end, 'recuperee',
    'Matériel récupéré sur site par ' || v_who || case when v_diff <> '' then ' · écarts déclarés : ' || v_diff else ', quantités conformes' end
    || coalesce(nullif(' · ' || p_note, ' · '), ''));
  perform public.notify(r.created_by, 'Matériel récupéré sur site', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  perform public.notify_role(array['logistique','admin'], 'Retour à contrôler', '#' || r.number || ' ' || r.title, '/demandes/' || p_id, auth.uid());
end $$;

create or replace function public.add_pickup_photos(p_id uuid, p_photos jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare a public.request_assignments;
begin
  select * into a from public.request_assignments where request_id = p_id;
  if not found then raise exception 'Récupération introuvable'; end if;
  if not (public.is_staff() or (a.pickup_regisseur_id = auth.uid() and a.pickup_done_at > now() - interval '24 hours')) then raise exception 'Non autorisé'; end if;
  update public.request_assignments set pickup_photos = pickup_photos || coalesce(p_photos, '[]'::jsonb) where request_id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- 8) Retour en arrière : animations et récupération
-- ---------------------------------------------------------------------
create or replace function public.step_back_request(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare r public.requests; v_prev text; v_returned boolean; v_as public.request_assignments; v_role text := public.my_role();
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Demande introuvable'; end if;
  select * into v_as from public.request_assignments where request_id = p_id;
  if not public.is_staff() then
    if r.kind = 'animation' and v_role = 'chef_projet' and r.status in ('en_preparation') then
      null;
    elsif v_role = 'regisseur' and v_as.regisseur_id = auth.uid() and r.status = 'livree' and v_as.delivered_at > now() - interval '24 hours' then
      null;
    elsif v_role = 'regisseur' and v_as.pickup_regisseur_id = auth.uid() and r.status = 'recuperee' and v_as.pickup_done_at > now() - interval '24 hours' then
      null;
    else
      raise exception 'Non autorisé';
    end if;
  end if;

  select exists(select 1 from public.request_lines where request_id = p_id and returned is not null) into v_returned;

  v_prev := case r.status
    when 'en_preparation' then 'en_demande'
    when 'preparee' then 'en_preparation'
    when 'en_livraison' then 'preparee'
    when 'livree' then case when v_as.regisseur_id is not null and r.kind = 'evenement' then 'en_livraison' else 'preparee' end
    when 'recuperee' then case when r.has_delivery then 'livree' else 'en_preparation' end
    when 'terminee' then case when r.kind = 'depot' then 'en_livraison' when r.kind = 'retrait' and not v_returned and not r.has_pickup then 'preparee' when v_returned or r.has_pickup then 'recuperee' else 'livree' end
    when 'annulee' then 'en_demande'
    else null end;
  if v_prev is null then raise exception 'Pas de statut précédent pour cette demande'; end if;

  if r.status = 'preparee' then perform public.revert_preparation(p_id); end if;
  if r.status = 'terminee' and r.kind = 'depot' then perform public.revert_reception(p_id);
  elsif r.status = 'terminee' and v_returned then perform public.revert_return(p_id); end if;
  if r.status = 'en_livraison' and r.kind = 'evenement' then delete from public.request_assignments where request_id = p_id; end if;
  if r.status = 'livree' and v_as.regisseur_id is not null and r.kind = 'evenement' then
    update public.request_assignments set delivered_at = null where request_id = p_id;
  end if;
  if r.status = 'livree' and r.kind = 'animation' then update public.requests set received_at = null where id = p_id; end if;
  if r.status = 'recuperee' then
    update public.request_lines set declared = null where request_id = p_id;
    update public.request_assignments set pickup_done_at = null where request_id = p_id;
  end if;

  update public.requests set status = v_prev, updated_at = now() where id = p_id;
  insert into public.request_events(request_id, user_id, kind, message)
    values (p_id, case when v_role = 'regisseur' then null else auth.uid() end, 'retour_arriere', 'Retour en arrière : « ' || public.status_label(r.status) || ' » → « ' || public.status_label(v_prev) || ' »');
  if r.created_by <> auth.uid() and not (r.status = 'livree' and v_prev = 'en_livraison') then
    perform public.notify(r.created_by, 'Statut de la demande corrigé', r.title, '/demandes/' || p_id);
  end if;
  return v_prev;
end $$;

-- L'animateur est prévenu quand son matériel est prêt
create or replace function public.notify_animation_ready() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'animation' and new.status = 'preparee' and old.status is distinct from 'preparee' and new.animateur_id is not null then
    perform public.notify(new.animateur_id, 'Matériel prêt à récupérer au dépôt', new.title, '/demandes/' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_animation_ready on public.requests;
create trigger trg_notify_animation_ready after update of status on public.requests for each row execute function public.notify_animation_ready();


-- Photos de récupération (régisseur) et d'animation (compte rendu, visuel du type)
drop policy if exists "pickups_write" on storage.objects;
create policy "pickups_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'pickups/%' and (public.is_staff() or public.my_role() = 'regisseur'));
drop policy if exists "animations_write" on storage.objects;
create policy "animations_write" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and name like 'animations/%' and public.my_role() in ('admin','logistique','chef_projet','animateur'));

-- Lot 10 : la récupération validée par le staff ne s'attribue pas au staff
create or replace function public.validate_pickup(p_id uuid, p_lines jsonb, p_photos jsonb, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; a public.request_assignments; x jsonb; l public.request_lines; art public.articles; v int; v_diff text := ''; v_who text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.status <> 'livree' or not r.has_pickup or r.kind <> 'evenement' then raise exception 'Aucune récupération en cours pour cette demande'; end if;
  select * into a from public.request_assignments where request_id = p_id;
  if not (public.is_staff() or (a.pickup_regisseur_id = auth.uid())) then raise exception 'Non autorisé'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select * into l from public.request_lines where id = (x->>'line_id')::uuid and request_id = p_id;
    if not found then continue; end if;
    v := greatest(coalesce((x->>'qty')::int, 0), 0);
    update public.request_lines set declared = jsonb_build_object('qty', v) where id = l.id;
    if v <> l.qty_pickup then
      select * into art from public.articles where id = l.article_id;
      v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_pickup || ' prévu, ' || v || ' récupéré)';
    end if;
  end loop;
  insert into public.request_assignments(request_id, pickup_regisseur_id, pickup_done_at, pickup_photos, pickup_note)
    values (p_id, case when public.my_role() = 'regisseur' then auth.uid() end, now(), coalesce(p_photos, '[]'::jsonb), coalesce(p_note, ''))
    on conflict (request_id) do update set pickup_regisseur_id = coalesce(public.request_assignments.pickup_regisseur_id, case when public.my_role() = 'regisseur' then auth.uid() end),
      pickup_done_at = now(), pickup_photos = public.request_assignments.pickup_photos || coalesce(p_photos, '[]'::jsonb), pickup_note = coalesce(p_note, '');
  update public.requests set status = 'recuperee', updated_at = now() where id = p_id;
  select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) into v_who from public.profiles where id = auth.uid();
  insert into public.request_events(request_id, user_id, kind, message) values (p_id, case when public.my_role() = 'regisseur' then null else auth.uid() end, 'recuperee',
    'Matériel récupéré sur site par ' || v_who || case when v_diff <> '' then ' · écarts déclarés : ' || v_diff else ', quantités conformes' end
    || coalesce(nullif(' · ' || p_note, ' · '), ''));
  perform public.notify(r.created_by, 'Matériel récupéré sur site', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
  perform public.notify_role(array['logistique','admin'], 'Retour à contrôler', '#' || r.number || ' ' || r.title, '/demandes/' || p_id, auth.uid());
end $$;


-- =====================================================================
-- Correctif 015 (31/12/2026)
-- 1. Les fonctions internes ne sont plus appelables par les utilisateurs
--    (la migration 008 avait rouvert les droits de toutes les fonctions).
-- 2. Annuler une préparation faite malgré un manque de stock remet seulement
--    ce qui avait été déduit. Préparer sans stock reste possible.
-- À exécuter une fois dans Supabase > SQL Editor. Peut être relancé sans risque.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.validate_preparation(p_id uuid, p_alloc jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_diff text := ''; v_rows int; v_avail int; v_take int; v_ded jsonb; v_short text := ''; r public.requests; a jsonb; l public.request_lines; art public.articles; k text; v int; u text; n int;
begin
  if not public.is_staff() then raise exception 'Réservé à la logistique'; end if;
  select * into r from public.requests where id = p_id for update;
  if r.status <> 'en_preparation' then raise exception 'La demande doit être « en préparation »'; end if;

  for a in select * from jsonb_array_elements(p_alloc) loop
    select * into l from public.request_lines where id = (a->>'line_id')::uuid and request_id = p_id;
    if not found then raise exception 'Ligne inconnue'; end if;
    if l.qty_delivery = 0 and coalesce(l.qty_requested, 0) = 0 then continue; end if;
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
      -- Lot 9 : la logistique peut préparer plus ou moins que demandé ; on garde la quantité demandée
      if n <> l.qty_delivery then
        update public.request_lines set qty_requested = coalesce(qty_requested, qty_delivery), qty_delivery = n,
          qty_pickup = case when qty_pickup = qty_delivery then n else qty_pickup end where id = l.id;
        v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_delivery || ' → ' || n || ')';
      end if;
      update public.request_lines set prepared = jsonb_build_object('units', a->'units') where id = l.id;
    else
      n := 0; v_ded := '{}'::jsonb;
      for k in select unnest(array['bon','moyen','mauvais']) loop
        v := coalesce((a->>k)::int, 0);
        if v < 0 then raise exception 'Quantité négative'; end if;
        if v > 0 then
          -- Un manque de stock ne bloque jamais : on déduit ce qui est en stock (jamais en dessous de 0) et on le signale
          execute format('select %I from public.articles where id = $1',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) into v_avail using art.id;
          v_take := least(v, greatest(v_avail, 0));
          v_ded := v_ded || jsonb_build_object(k, v_take); -- réellement déduit, pour remettre la même quantité en cas d'annulation
          execute format('update public.articles set %1$I = %1$I - $1, last_use = current_date, updated_at = now() where id = $2',
            'qty_' || case k when 'bon' then 'good' when 'moyen' then 'medium' else 'bad' end) using v_take, art.id;
          insert into public.stock_movements(article_id, request_id, kind, state, qty, note)
            values (art.id, p_id, 'sortie', k, -v_take, case when v_take < v then 'Stock théorique insuffisant : ' || (v - v_take) || ' pièce(s) sortie(s) en plus' else '' end);
          if v_take < v then v_short := v_short || case when v_short = '' then '' else ', ' end || art.reference || ' (' || k || ' : ' || (v - v_take) || ')'; end if;
          n := n + v;
        end if;
      end loop;
      -- Lot 9 : la logistique peut préparer plus ou moins que demandé ; on garde la quantité demandée
      if n <> l.qty_delivery then
        update public.request_lines set qty_requested = coalesce(qty_requested, qty_delivery), qty_delivery = n,
          qty_pickup = case when qty_pickup = qty_delivery then n else qty_pickup end where id = l.id;
        v_diff := v_diff || case when v_diff = '' then '' else ', ' end || art.reference || ' (' || l.qty_delivery || ' → ' || n || ')';
      end if;
      update public.request_lines set prepared = jsonb_build_object('bon', coalesce((a->>'bon')::int,0),
        'moyen', coalesce((a->>'moyen')::int,0), 'mauvais', coalesce((a->>'mauvais')::int,0), 'deduit', v_ded) where id = l.id;
    end if;
  end loop;

  if exists (select 1 from public.request_lines where request_id = p_id and qty_delivery > 0 and prepared is null) then
    raise exception 'Toutes les lignes doivent être préparées';
  end if;

  update public.articles set last_use = current_date
    where id in (select article_id from public.request_lines where request_id = p_id);
  update public.requests set status = 'preparee', updated_at = now() where id = p_id;
  insert into public.request_events(request_id, kind, message) values (p_id, 'preparee', 'Préparation validée, stock déduit'
    || case when v_diff <> '' then '. Quantités ajustées par la logistique : ' || v_diff else '' end
    || case when v_short <> '' then '. ⚠️ Plus de pièces sorties que le stock théorique : ' || v_short || ' (stock mis à 0, à vérifier)' else '' end);
  perform public.notify(r.created_by, 'Préparation terminée', '#' || r.number || ' ' || r.title, '/demandes/' || p_id);
end $function$

;

CREATE OR REPLACE FUNCTION public.revert_preparation(p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      for k, v in select key, value::int from jsonb_each_text(coalesce(l.prepared->'deduit', l.prepared)) where key in ('bon','moyen','mauvais') loop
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
  -- Lot 9 : on revient aux quantités demandées par le client
  update public.request_lines set qty_delivery = qty_requested,
    qty_pickup = case when qty_pickup = qty_delivery then qty_requested else qty_pickup end, qty_requested = null
    where request_id = p_request and qty_requested is not null;
end $function$

;

-- Préparations déjà faites avec un manque de stock et pas encore soldées :
-- on retrouve la quantité réellement déduite dans les mouvements.
-- (seulement si l'article n'apparaît que sur une ligne préparée de la demande)
update public.request_lines l set prepared = l.prepared || jsonb_build_object('deduit', (
    select jsonb_object_agg(s.k, coalesce(
      (select -m.qty from public.stock_movements m
        where m.request_id = l.request_id and m.article_id = l.article_id and m.kind = 'sortie' and m.state = s.k
        order by m.created_at desc limit 1), 0))
    from unnest(array['bon','moyen','mauvais']) s(k)
    where coalesce((l.prepared->>s.k)::int, 0) > 0))
from public.requests r
where r.id = l.request_id and r.status in ('preparee','en_livraison','livree','recuperee')
  and l.prepared is not null and not (l.prepared ? 'units') and not (l.prepared ? 'deduit')
  and exists (select 1 from public.stock_movements m where m.request_id = l.request_id and m.article_id = l.article_id
              and m.kind = 'sortie' and m.note like 'Stock théorique insuffisant%')
  and (select count(*) from public.request_lines x where x.request_id = l.request_id and x.article_id = l.article_id and x.prepared is not null) = 1;

-- Fonctions internes : appelées seulement par les autres fonctions de la base
revoke execute on function public.revert_preparation(uuid), public.revert_return(uuid), public.revert_reception(uuid),
  public.notify(uuid, text, text, text), public.notify_role(text[], text, text, text, uuid),
  public.record_storage_peak_now() from public, anon, authenticated;

notify pgrst, 'reload schema';
