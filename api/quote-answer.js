// Page publique ouverte depuis l'email : le valideur consulte le devis puis le valide ou le refuse.
// GET affiche le devis (aucune action, pour que les antivirus qui ouvrent les liens ne valident rien) ; POST enregistre la réponse.
import { adminClient, hash, esc, linesTable, shell } from './_quote.js'

const page = (title, inner) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex"></head><body style="background:#f6f1e7;margin:0;padding:24px 12px">${shell(inner)}</body></html>`

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  try {
    const db = adminClient()
    const body = req.method === 'POST' ? (typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : req.body || {}) : {}
    const token = String(req.query.t || body.t || '')
    if (!/^[a-f0-9]{48}$/.test(token)) return res.status(400).send(page('Lien invalide', '<h3>Lien invalide</h3><p>Ce lien de validation est incomplet. Ouvrez-le depuis l\'email reçu.</p>'))
    const { data: tk } = await db.from('quote_tokens').select('*').eq('token_hash', hash(token)).maybeSingle()
    if (!tk) return res.status(404).send(page('Lien invalide', '<h3>Lien invalide</h3><p>Ce lien de validation n\'existe pas ou a été remplacé.</p>'))

    if (req.method === 'POST') {
      const accept = body.decision === 'accept'
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || ''
      const { error } = await db.rpc('answer_quote_by_token', { p_hash: hash(token), p_accept: accept, p_comment: String(body.comment || '').slice(0, 1000), p_ip: ip })
      if (error) return res.status(400).send(page('Devis', `<h3>Réponse non enregistrée</h3><p>${esc(error.message)}</p>`))
      return res.status(200).send(page('Merci', `<h3>${accept ? '✅ Devis validé' : '❌ Devis refusé'}</h3><p>Merci, votre réponse a été enregistrée le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} et Keemia a été prévenu.</p><p style="color:#888;font-size:12px">Your answer has been recorded. Thank you.</p>`))
    }

    const { data: quote } = await db.from('quotes').select('*, quote_lines(*), requests(title, budgets(name))').eq('id', tk.quote_id).single()
    quote.quote_lines.sort((a, b) => a.position - b.position)
    const head = `<p style="font-size:16px"><b>${esc(quote.requests?.title)}</b> · devis version ${quote.version}${quote.requests?.budgets?.name ? `<br><span style="color:#666">Budget : ${esc(quote.requests.budgets.name)}</span>` : ''}</p>`
    const notes = quote.notes ? `<p style="white-space:pre-wrap;color:#555;font-size:13px">${esc(quote.notes)}</p>` : ''
    let action
    if (tk.used_at || quote.status !== 'a_valider_sb') {
      const st = { validee: 'validé', refusee: 'refusé', remplacee: 'remplacé par une nouvelle version' }[quote.status] || 'plus en attente de validation'
      action = `<p style="background:#f3f4f6;padding:12px;border-radius:6px">Ce devis est ${st}${quote.sb_validator_email ? ` (réponse de ${esc(quote.sb_validator_email)})` : ''}. Aucune action n'est nécessaire.</p>`
    } else {
      action = `<form method="post" style="margin-top:20px">
        <input type="hidden" name="t" value="${token}">
        <label style="display:block;font-size:13px;color:#555;margin-bottom:4px">Commentaire (facultatif)</label>
        <textarea name="comment" rows="3" style="width:100%;box-sizing:border-box;border:1px solid #ccc;border-radius:6px;padding:8px;font:inherit"></textarea>
        <p style="color:#666;font-size:12px">En validant, vous donnez votre bon pour accord au nom de Super Bock. La date, l'heure, votre email et votre adresse IP sont enregistrés.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          <button name="decision" value="accept" style="background:#c8102e;color:#fff;border:0;padding:12px 22px;border-radius:6px;font-weight:bold;font-size:15px;cursor:pointer">✓ Valider le devis</button>
          <button name="decision" value="refuse" onclick="return confirm('Refuser ce devis ?')" style="background:#fff;color:#c8102e;border:1px solid #c8102e;padding:12px 22px;border-radius:6px;font-weight:bold;font-size:15px;cursor:pointer">Refuser</button>
        </div></form>`
    }
    return res.status(200).send(page('Devis à valider', `<p style="color:#666;font-size:13px">Validation demandée à ${esc(tk.email)}</p>${head}${linesTable(quote)}${notes}${action}`))
  } catch (e) {
    return res.status(500).send(page('Erreur', `<h3>Erreur</h3><p>${esc(e.message)}</p>`))
  }
}
