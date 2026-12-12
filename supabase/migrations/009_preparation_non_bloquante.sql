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
