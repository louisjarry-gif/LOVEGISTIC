// Ajout d'un article au panier en tenant compte des articles associés :
// - « auto » : ajoutés automatiquement (quantité × ratio)
// - « suggestion » : renvoyés pour être proposés au client
import { cart } from './cart'

export function linkedFor(stock, a, qty = 1) {
  const auto = [], suggest = []
  for (const l of a.links || []) {
    const b = stock.byId[l.linked_id]
    if (!b || b.pending) continue
    const q = Math.max(1, Math.round(qty * (+l.qty_ratio || 1)))
    ;(l.mode === 'auto' ? auto : suggest).push({ article: b, qty: q })
  }
  return { auto, suggest }
}

export function addToCart(stock, a, unitId, qty) {
  cart.add(a.id, unitId || null, qty)
  const { auto, suggest } = linkedFor(stock, a, qty)
  for (const x of auto) cart.add(x.article.id, null, x.qty)
  return { auto, suggest }
}
