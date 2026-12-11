import { useCallback, useEffect, useState } from 'react'
import { supabase, q } from './supabase'
import { setCategories } from './format'

// Charge tout le stock : articles, quantités, unités, photos
export async function loadStock() {
  const [articles, stock, units, photos, links] = await Promise.all([
    q(supabase.from('articles').select('*').eq('active', true).order('category').order('subcategory').order('name_fr')),
    q(supabase.from('article_stock').select('*')),
    q(supabase.from('article_units').select('*').eq('active', true).order('num')),
    q(supabase.from('photos').select('*').order('position')),
    supabase.from('article_links').select('*').then((r) => r.data || []),
    loadCategories(),
  ])
  const byId = {}
  for (const a of articles) byId[a.id] = { ...a, stock: { good: 0, medium: 0, bad: 0, hs: 0 }, units: [], photos: [], links: [] }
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
  }
  return { list: Object.values(byId), byId, unitById }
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
  let query = supabase.from('requests').select('*, request_lines(id, article_id, unit_id, qty_delivery, qty_pickup), request_groups(name), budgets(name)').order('delivery_at', { ascending: true, nullsFirst: false })
  if (statuses) query = query.in('status', statuses)
  return q(query)
}

export function photoUrl(p) {
  return p?.url || null
}
