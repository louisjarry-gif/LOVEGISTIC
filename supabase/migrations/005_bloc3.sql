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
