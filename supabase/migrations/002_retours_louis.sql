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
