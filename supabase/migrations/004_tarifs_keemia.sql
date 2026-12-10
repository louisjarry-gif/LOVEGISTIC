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

select category, subcategory, label, unit, price from public.quote_rates where active order by position;
