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

-- Nettoyage du test de récupération
update public.request_assignments set pickup_regisseur_id = null, pickup_note = null, pickup_photos = '[]'::jsonb, pickup_assigned_at = null where request_id = 'bf0b06a0-5aa6-456c-8b63-67db876db41d';
