import { useCallback, useEffect, useState } from 'react'
import { supabase, q } from './supabase'
import { setCategories } from './format'

// Charge tout le stock : articles, quantités, unités, photos
export async function loadStock() {
  const [articles, stock, units, photos, links, , depots, depotStock, components] = await Promise.all([
    q(supabase.from('articles').select('*').eq('active', true).order('category').order('subcategory').order('name_fr')),
    q(supabase.from('article_stock').select('*')),
    q(supabase.from('article_units').select('*').eq('active', true).order('num')),
    q(supabase.from('photos').select('*').order('position')),
    supabase.from('article_links').select('*').then((r) => r.data || []),
    loadCategories(),
    supabase.from('depots').select('*').eq('active', true).order('position').then((r) => r.data || []),
    supabase.from('article_depot_stock').select('*').then((r) => r.data || []),
    supabase.from('kit_components').select('*').order('position').then((r) => r.data || []),
  ])
  const byId = {}
  for (const a of articles) byId[a.id] = { ...a, stock: { good: 0, medium: 0, bad: 0, hs: 0 }, units: [], photos: [], links: [], depots: {}, components: [] }
  for (const d of depotStock) if (byId[d.article_id]) byId[d.article_id].depots[d.depot_id] = (byId[d.article_id].depots[d.depot_id] || 0) + d.qty
  for (const c of components) if (byId[c.kit_id]) byId[c.kit_id].components.push(c)
  for (const l of links) if (byId[l.article_id] && byId[l.linked_id]) byId[l.article_id].links.push(l)
  for (const s of stock) if (byId[s.article_id]) byId[s.article_id].stock = s
  for (const u of units) if (byId[u.article_id]) byId[u.article_id].units.push({ ...u, photos: [] })
  const unitById = {}
  for (const a of Object.values(byId)) for (const u of a.units) unitById[u.id] = u
  for (const p of photos) {
    if (p.unit_id && unitById[p.unit_id]) unitById[p.unit_id].photos.push(p)
    else if (p.article_id && byId[p.article_id]) byId[p.article_id].photos.push(p)
  }
  for (const a of Object.values(byId)) {
    a.total = a.stock.good + a.stock.medium + a.stock.bad
    a.alert = a.alert_threshold != null && a.total <= a.alert_threshold
    a.area = articleArea(a, a.stock.good + a.stock.medium + a.stock.bad + a.stock.hs)
  }
  return { list: Object.values(byId), byId, unitById, depots }
}

// m² occupés par n pièces (même règle que la base : règle « x articles = y m² », sinon L × l, sinon Ø²)
export function articleArea(a, n) {
  const known = (a.area_units > 0 && a.area_m2 != null) || (a.length_cm > 0 && a.width_cm > 0) || a.diameter_cm > 0
  if (!known) return null
  if (n <= 0) return 0
  if (a.area_units > 0 && a.area_m2 != null) return Math.ceil(n / a.area_units) * +a.area_m2
  if (a.length_cm > 0 && a.width_cm > 0) return n * a.length_cm * a.width_cm / 10000
  return n * a.diameter_cm * a.diameter_cm / 10000
}

// Catégories et sous-catégories (gérées dans l'Admin)
export async function loadCategories() {
  const [cats, subs] = await Promise.all([
    supabase.from('categories').select('*').then((r) => r.data || []),
    supabase.from('subcategories').select('*').then((r) => r.data || []),
  ])
  setCategories(cats, subs)
  return { cats, subs }
}

export function useStock() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const reload = useCallback(() => loadStock().then((d) => { setData(d); return d }).catch((e) => setError(e.message)), [])
  useEffect(() => { reload() }, [reload])
  return { data, error, reload }
}

export async function loadSites() {
  const [sites, favs] = await Promise.all([
    q(supabase.from('sites').select('*').order('name')),
    q(supabase.from('site_favorites').select('site_id')),
  ])
  const favSet = new Set(favs.map((f) => f.site_id))
  return sites.map((s) => ({ ...s, favorite: favSet.has(s.id) }))
    .sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name))
}

export async function loadProfiles() {
  const list = await q(supabase.from('profiles').select('*').order('last_name'))
  return Object.fromEntries(list.map((p) => [p.id, p]))
}

export async function loadRequests(statuses) {
  let query = supabase.from('requests').select('*, request_lines(id, article_id, unit_id, qty_delivery, qty_pickup, prepared), request_groups(name), budgets(name), depots(name)').order('delivery_at', { ascending: true, nullsFirst: false })
  if (statuses) query = query.in('status', statuses)
  return q(query)
}

// Demandes en cours qui puisent dans un autre dépôt que le leur (transfert à prévoir)
export async function loadTransfers() {
  const { data } = await supabase.rpc('requests_needing_transfer')
  const by = {}
  for (const x of data || []) (by[x.request_id] ||= []).push(x)
  return by
}

export function photoUrl(p) {
  return p?.url || null
}
