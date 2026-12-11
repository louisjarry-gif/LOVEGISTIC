// Relance automatique (tâche planifiée Vercel, une fois par jour) : devis sans réponse depuis 48 h
import { adminClient, loadQuote, mailQuote } from './_quote.js'

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET
  if (secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Non autorisé' })
  try {
    const db = adminClient()
    const limit = new Date(Date.now() - 48 * 3600e3).toISOString()
    const { data: quotes } = await db.from('quotes').select('id').eq('status', 'a_valider_sb').lt('mail_sent_at', limit).lt('reminders', 3)
    const done = []
    for (const { id } of quotes || []) {
      try { await mailQuote(db, await loadQuote(db, id), { reminder: true }); done.push(id) } catch (e) { done.push(`${id}: ${e.message}`) }
    }
    return res.status(200).json({ ok: true, reminded: done })
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
}
