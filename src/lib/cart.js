// Panier : articles sélectionnés dans le stock avant de créer une demande
import { useSyncExternalStore } from 'react'

const KEY = 'lovegistic_cart'
let listeners = []
let cache = read()

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch { return [] }
}
function write(lines) {
  cache = lines
  localStorage.setItem(KEY, JSON.stringify(lines))
  listeners.forEach((l) => l())
}
export const cart = {
  get: () => cache,
  add(article_id, unit_id = null, qty = 1) {
    const lines = [...cache]
    const i = lines.findIndex((l) => l.article_id === article_id && (l.unit_id || null) === unit_id)
    if (unit_id && i >= 0) return
    if (i >= 0) lines[i] = { ...lines[i], qty_delivery: lines[i].qty_delivery + qty, qty_pickup: lines[i].qty_pickup + qty }
    else lines.push({ article_id, unit_id, qty_delivery: qty, qty_pickup: qty, comment: '' })
    write(lines)
  },
  remove(article_id, unit_id = null) {
    write(cache.filter((l) => !(l.article_id === article_id && (l.unit_id || null) === unit_id)))
  },
  clear: () => write([]),
  set: (lines) => write(lines),
  subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter((l) => l !== fn) } },
}
export const useCart = () => useSyncExternalStore(cart.subscribe, cart.get)
