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
