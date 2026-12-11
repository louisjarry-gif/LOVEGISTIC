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
