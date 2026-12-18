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
