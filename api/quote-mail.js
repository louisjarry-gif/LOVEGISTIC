// Envoie (ou renvoie) un devis aux valideurs Super Bock. Appelé par la logistique depuis l'appli.
import { adminClient, loadQuote, mailQuote } from './_quote.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' })
  try {
    const db = adminClient()
    const token = (req.headers.authorization || '').replace(/^Bearer /, '')
    const { data: caller } = await db.auth.getUser(token)
    if (!caller?.user) return res.status(401).json({ error: 'Non connecté' })
    const { data: me } = await db.from('profiles').select('role, active').eq('id', caller.user.id).single()
    if (!['admin', 'logistique', 'chef_projet'].includes(me?.role) || !me.active) return res.status(403).json({ error: 'Réservé à la logistique' })
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}
    const quote = await loadQuote(db, body.quote_id)
    if (quote.status !== 'a_valider_sb') return res.status(400).json({ error: "Ce devis n'est pas en attente de validation" })
    const sent = await mailQuote(db, quote)
    return res.status(200).json({ ok: true, sent })
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
}
