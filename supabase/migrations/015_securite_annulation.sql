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
