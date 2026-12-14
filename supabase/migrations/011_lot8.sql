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
