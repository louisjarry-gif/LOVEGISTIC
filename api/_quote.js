// Outils partagés (non exposés comme routes : le nom commence par « _ »)
// Variables d'environnement : VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, APP_URL (facultatif)
import { createClient } from '@supabase/supabase-js'
import { createHash, randomBytes } from 'node:crypto'

export const APP_URL = (process.env.APP_URL || 'https://lovegistic.vercel.app').replace(/\/$/, '')
export const FROM = process.env.MAIL_FROM || 'Keemia <noreply@keemia.fr>'
export const hash = (t) => createHash('sha256').update(t).digest('hex')

export function adminClient() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Serveur non configuré (clé de service manquante)')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
export const fmtEur = (n) => eur.format(+n || 0)
const CATS = { gestion: 'Gestion', transport: 'Transport', rh: 'RH', autre: 'Autre' }

export async function sendMail({ to, subject, html }) {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error("Envoi d'email non configuré (RESEND_API_KEY manquante dans Vercel)")
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, html }),
  })
  if (!r.ok) throw new Error(`Envoi refusé par Resend (${r.status}) : ${(await r.text()).slice(0, 200)}`)
}

export async function loadQuote(db, quoteId) {
  const { data: quote, error } = await db.from('quotes').select('*, quote_lines(*), requests(id, title, delivery_at, kind, budget_id, budgets(name, validators))').eq('id', quoteId).single()
  if (error) throw new Error('Devis introuvable')
  quote.quote_lines.sort((a, b) => a.position - b.position)
  return quote
}

// Valideurs du budget de la demande ; à défaut, la liste par défaut (Admin)
export async function validators(db, budgetList) {
  let list = Array.isArray(budgetList) ? budgetList : []
  if (!list.length) {
    const { data } = await db.from('settings').select('value').eq('key', 'quote_validators').maybeSingle()
    list = Array.isArray(data?.value) ? data.value : []
  }
  return list.map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))
}

export function linesTable(quote) {
  const ht = +quote.total_ht || 0
  const vat = ht * ((quote.vat_rate ?? 20) / 100)
  const rows = Object.keys(CATS).map((cat) => {
    const ls = quote.quote_lines.filter((l) => l.category === cat)
    if (!ls.length) return ''
    return `<tr><td colspan="4" style="background:#f6f1e7;font-weight:bold;padding:6px 8px">${CATS[cat]}</td></tr>` + ls.map((l) =>
      `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(l.label)}${l.subcategory ? `<div style="color:#888;font-size:12px">${esc(l.subcategory)}</div>` : ''}</td>
       <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${esc(l.qty)} ${esc(l.unit)}</td>
       <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${fmtEur(l.unit_price)}</td>
       <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${fmtEur(l.qty * l.unit_price)}</td></tr>`).join('')
  }).join('')
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
    <tr style="color:#666;font-size:12px"><th style="text-align:left;padding:6px 8px">Désignation</th><th style="text-align:right;padding:6px 8px">Qté</th><th style="text-align:right;padding:6px 8px">PU HT</th><th style="text-align:right;padding:6px 8px">Total HT</th></tr>
    ${rows}
    <tr><td colspan="3" style="text-align:right;padding:6px 8px">Total HT</td><td style="text-align:right;padding:6px 8px"><b>${fmtEur(ht)}</b></td></tr>
    <tr><td colspan="3" style="text-align:right;padding:6px 8px;color:#666">TVA ${quote.vat_rate ?? 20} %</td><td style="text-align:right;padding:6px 8px;color:#666">${fmtEur(vat)}</td></tr>
    <tr><td colspan="3" style="text-align:right;padding:6px 8px">Total TTC</td><td style="text-align:right;padding:6px 8px"><b>${fmtEur(ht + vat)}</b></td></tr>
  </table>`
}

export const shell = (inner) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222">
  <div style="background:#c8102e;color:#fff;padding:18px 24px;border-radius:8px 8px 0 0"><h2 style="margin:0;font-size:20px">Super Bock · Stock Keemia</h2></div>
  <div style="border:1px solid #eee;border-top:0;padding:24px;border-radius:0 0 8px 8px;background:#fff">${inner}</div></div>`

// Crée un lien à usage unique par valideur et envoie l'email
export async function mailQuote(db, quote, { reminder = false } = {}) {
  const emails = await validators(db, quote.requests?.budgets?.validators)
  if (!emails.length) throw new Error("Aucun valideur pour ce devis : renseigne les emails dans Devis > Gérer les budgets")
  const r = quote.requests
  for (const email of emails) {
    const token = randomBytes(24).toString('hex')
    const { error } = await db.from('quote_tokens').insert({ token_hash: hash(token), quote_id: quote.id, email })
    if (error) throw new Error(error.message)
    const link = `${APP_URL}/api/quote-answer?t=${token}`
    const subject = `${reminder ? 'Rappel : ' : ''}Devis à valider · ${r.title} (v${quote.version})`
    const html = shell(`
      <p>Bonjour,</p>
      <p>${reminder ? 'Pour rappel, un devis Keemia attend toujours votre validation' : quote.replaces ? 'Keemia a modifié un devis, la nouvelle version attend votre validation' : 'Keemia vous a envoyé un devis à valider'} :</p>
      <p style="font-size:16px"><b>${esc(r.title)}</b> · version ${quote.version}${r.budgets?.name ? `<br><span style="color:#666">Budget : ${esc(r.budgets.name)}</span>` : ''}</p>
      ${linesTable(quote)}
      ${quote.notes ? `<p style="white-space:pre-wrap;color:#555;font-size:13px">${esc(quote.notes)}</p>` : ''}
      <p style="text-align:center;margin:28px 0"><a href="${link}" style="background:#c8102e;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:bold;display:inline-block">Voir et valider le devis</a></p>
      <p style="color:#888;font-size:12px">Ce lien est personnel et utilisable une seule fois (valable 30 jours). Une seule validation suffit.</p>
      <p style="color:#888;font-size:12px">Quote from Keemia awaiting your approval: click the button above to approve or decline it.</p>`)
    await sendMail({ to: email, subject, html })
  }
  const patch = { mail_sent_at: new Date().toISOString(), mail_sent_to: emails.join(', ') }
  if (reminder) patch.reminders = (quote.reminders || 0) + 1
  await db.from('quotes').update(patch).eq('id', quote.id)
  return emails
}
