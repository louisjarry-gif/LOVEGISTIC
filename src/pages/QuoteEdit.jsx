import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { QUOTE_CATS, QUOTE_STATUS, fmtEur, fmtDateTime, personName } from '../lib/format'
import { loadProfiles } from '../lib/data'
import { confirmT } from '../lib/i18n.jsx'
import { Loading, ErrorBox, Field } from '../components/ui.jsx'
import Logo from '../components/Logo.jsx'

const CAT_KEYS = Object.keys(QUOTE_CATS)

// Devis : création / modification (Keemia), consultation et validation (Super Bock), export PDF
export default function QuoteEdit() {
  const { id } = useParams()
  const isNew = id === 'nouveau'
  const [params] = useSearchParams()
  const nav = useNavigate()
  const { canQuote: isStaff, profile } = useAuth()
  const { data, error: loadError, reload } = useAsync(async () => {
    const quote = isNew ? null : await q(supabase.from('quotes').select('*, quote_lines(*)').eq('id', id).single())
    const requestId = quote?.request_id || params.get('demande')
    const [request, rates, versions, profiles] = await Promise.all([
      q(supabase.from('requests').select('*').eq('id', requestId).single()),
      isStaff ? q(supabase.from('quote_rates').select('*').eq('active', true).order('position')) : [],
      q(supabase.from('quotes').select('id, version, status, total_ht').eq('request_id', requestId).order('version', { ascending: false })),
      loadProfiles(),
    ])
    quote?.quote_lines?.sort((a, b) => a.position - b.position)
    return { quote, request, rates, versions, profiles }
  }, [id])

  const [edit, setEdit] = useState(false)
  const [lines, setLines] = useState([])
  const [notes, setNotes] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [comment, setComment] = useState('')
  const [mailInfo, setMailInfo] = useState(null)

  useEffect(() => {
    if (!data) return
    setLines(data.quote?.quote_lines?.map(({ category, subcategory, label, unit, qty, unit_price }) => ({ category, subcategory, label, unit, qty, unit_price })) || [])
    setNotes(data.quote?.notes || '')
    setEdit(isNew)
  }, [data, isNew])

  const totals = useMemo(() => {
    const ht = lines.reduce((s, l) => s + (+l.qty || 0) * (+l.unit_price || 0), 0)
    const vat = ht * ((data?.quote?.vat_rate ?? 20) / 100)
    return { ht, vat, ttc: ht + vat }
  }, [lines, data])

  if (!data) return <div className="page"><ErrorBox error={loadError} /><Loading /></div>
  const { quote, request, rates, versions, profiles } = data
  const st = quote ? QUOTE_STATUS[quote.status] : QUOTE_STATUS.brouillon

  const addRate = (rate) => setLines([...lines, { category: rate.category, subcategory: rate.subcategory, label: rate.label, unit: rate.unit, qty: 1, unit_price: rate.price }])
  const addFree = (cat) => setLines([...lines, { category: cat, subcategory: '', label: '', unit: 'forfait', qty: 1, unit_price: 0 }])
  const upd = (i, patch) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function save() {
    setBusy(true); setError(null)
    const { data: newId, error } = await supabase.rpc('save_quote', {
      p_id: quote?.id || null, p_request: request.id, p_notes: notes,
      p_lines: lines.map((l) => ({ ...l, qty: +String(l.qty).replace(',', '.') || 0, unit_price: +String(l.unit_price).replace(',', '.') || 0 })),
    })
    setBusy(false)
    if (error) return setError(humanError(error))
    if (newId !== quote?.id) nav(`/devis/${newId}`, { replace: true }); else { setEdit(false); reload() }
  }
  async function rpc(name, args, confirmMsg) {
    if (confirmMsg && !confirmT(confirmMsg)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc(name, args)
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }
  // Envoi du devis par email aux valideurs Super Bock (lien de validation à usage unique)
  async function mail(quoteId) {
    setMailInfo(null)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/quote-mail', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` }, body: JSON.stringify({ quote_id: quoteId }) })
    const out = await res.json().catch(() => ({}))
    if (!res.ok) { setError(`Devis enregistré, mais l'email n'est pas parti : ${out.error || res.status}`); return false }
    setMailInfo(`Email de validation envoyé à ${out.sent.join(', ')}`)
    return true
  }
  async function sendToSb() {
    if (!confirmT('Valider ce devis côté Keemia et l\'envoyer par email au valideur Super Bock ?')) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('send_quote', { p_id: quote.id })
    if (error) { setBusy(false); return setError(humanError(error)) }
    await mail(quote.id)
    setBusy(false); reload()
  }
  async function resend() {
    setBusy(true); setError(null)
    await mail(quote.id)
    setBusy(false); reload()
  }
  async function del() {
    if (!confirmT('Supprimer ce brouillon de devis ?')) return
    const { error } = await supabase.rpc('delete_quote', { p_id: quote.id })
    if (error) setError(humanError(error)); else nav(`/demandes/${request.id}`)
  }

  const grouped = CAT_KEYS.map((k) => [k, lines.map((l, i) => ({ ...l, i })).filter((l) => l.category === k)]).filter(([, ls]) => ls.length || edit)

  return (
    <div className="page narrow quote-page">
      <div className="no-print"><Link to={`/demandes/${request.id}`} className="link">← {request.title}</Link></div>
      <div className="quote-head">
        <div>
          <div className="print-only"><Logo /></div>
          <h1>Devis {quote ? `v${quote.version}` : '(nouveau)'}</h1>
          <p className="muted">{request.title}</p>
          {quote && <p className="muted small">Créé le {fmtDateTime(quote.created_at)}{quote.keemia_validated_at && ` · validé Keemia le ${fmtDateTime(quote.keemia_validated_at)} (${personName(profiles[quote.keemia_validated_by])})`}{quote.sb_validated_at && ` · ${quote.status === 'refusee' ? 'refusé' : 'validé'} Super Bock le ${fmtDateTime(quote.sb_validated_at)} (${quote.sb_validator_email || personName(profiles[quote.sb_validated_by])})`}</p>}
        </div>
        <span className="status" style={{ background: st.color }}>{st.label}</span>
      </div>
      <ErrorBox error={error} />
      {mailInfo && <div className="info-box no-print">✉️ {mailInfo}</div>}
      {quote?.replaces && quote.status === 'a_valider_sb' && <div className="warn-box no-print">Nouvelle version d'un devis existant. L'ancienne version reste valable tant que celle-ci n'est pas validée.</div>}
      {quote?.sb_comment && <p className="note">💬 Super Bock : {quote.sb_comment}</p>}

      <div className="card">
        <table className="table quote-table">
          <thead><tr><th>Désignation</th><th>Unité</th><th className="num">Qté</th><th className="num">Prix unitaire HT</th><th className="num">Total HT</th>{edit && <th />}</tr></thead>
          <tbody>
            {grouped.map(([cat, ls]) => (
              <QuoteGroup key={cat} cat={cat} ls={ls} edit={edit} upd={upd} remove={(i) => setLines(lines.filter((_, j) => j !== i))}
                rates={rates.filter((r) => r.category === cat)} addRate={addRate} addFree={() => addFree(cat)} />
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={4} className="num">Total HT</td><td className="num"><b>{fmtEur(totals.ht)}</b></td>{edit && <td />}</tr>
            <tr><td colSpan={4} className="num muted">TVA {quote?.vat_rate ?? 20} %</td><td className="num muted">{fmtEur(totals.vat)}</td>{edit && <td />}</tr>
            <tr><td colSpan={4} className="num">Total TTC</td><td className="num"><b>{fmtEur(totals.ttc)}</b></td>{edit && <td />}</tr>
          </tfoot>
        </table>
        {edit ? <Field label="Notes / conditions"><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field> : notes && <p className="pre small">{notes}</p>}
      </div>

      <div className="actions no-print">
        <button className="btn ghost" onClick={() => window.print()}>🖨 Exporter en PDF</button>
        {isStaff && edit && <button className="btn primary" disabled={busy} onClick={save}>Enregistrer{quote && quote.status !== 'brouillon' ? ' (nouvelle version)' : ''}</button>}
        {isStaff && !edit && quote && ['brouillon', 'a_valider_sb', 'validee', 'refusee'].includes(quote.status) && (
          <button className="btn" onClick={() => setEdit(true)}>{quote.status === 'brouillon' ? 'Modifier' : 'Modifier (crée une nouvelle version)'}</button>
        )}
        {isStaff && !edit && quote?.status === 'brouillon' && <button className="btn danger" onClick={del}>Supprimer</button>}
        {isStaff && !edit && quote?.status === 'brouillon' && <button className="btn primary" disabled={busy} onClick={sendToSb}>✓ Valider et envoyer à Super Bock</button>}
      </div>

      {quote?.status === 'a_valider_sb' && (
        <div className="card action-card no-print">
          <h3>✉️ Validation Super Bock par email</h3>
          {quote.mail_sent_at
            ? <p className="small">Envoyé le {fmtDateTime(quote.mail_sent_at)} à <strong data-no-translate>{quote.mail_sent_to}</strong>{quote.reminders > 0 && <> · {quote.reminders} relance(s) automatique(s)</>}. Une seule validation suffit. Relance automatique après 48 h sans réponse.</p>
            : <p className="small warn-text">L'email de validation n'a pas encore été envoyé.</p>}
          {isStaff && <div className="actions left"><button className="btn" disabled={busy} onClick={resend}>{quote.mail_sent_at ? "↻ Renvoyer l'email" : "✉️ Envoyer l'email"}</button></div>}
          {profile.role === 'admin' && (
            <details className="small">
              <summary>Validation manuelle (administrateur)</summary>
              <Field label="Commentaire (facultatif)"><input value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              <div className="actions left">
                <button className="btn primary" disabled={busy} onClick={() => rpc('answer_quote', { p_id: quote.id, p_accept: true, p_comment: comment }, 'Valider ce devis ?')}>Valider</button>
                <button className="btn danger" disabled={busy} onClick={() => rpc('answer_quote', { p_id: quote.id, p_accept: false, p_comment: comment }, 'Refuser ce devis ?')}>Refuser</button>
              </div>
            </details>
          )}
        </div>
      )}

      {quote?.sb_validated_at && ['validee', 'remplacee'].includes(quote.status) && (
        <div className="card sign-card">
          <h3>✅ Bon pour accord Super Bock</h3>
          {quote.sb_signature_url && <img className="signature-img" src={quote.sb_signature_url} alt="Signature" />}
          <p className="small muted">Validé le {fmtDateTime(quote.sb_validated_at)} par {quote.sb_validator_email || quote.sb_signer || personName(profiles[quote.sb_validated_by])}{quote.sb_validator_email && ' (validation par email'}{quote.sb_ip && `, IP ${quote.sb_ip}`}{quote.sb_validator_email && ')'}</p>
        </div>
      )}

      {versions.length > 1 && (
        <div className="card no-print">
          <h3>Versions</h3>
          {versions.map((v) => (
            <Link key={v.id} to={`/devis/${v.id}`} className={'quote-row' + (v.id === quote?.id ? ' current' : '')}>
              <span>Version {v.version}</span>
              <span className="status" style={{ background: QUOTE_STATUS[v.status].color }}>{QUOTE_STATUS[v.status].label}</span>
              <strong>{fmtEur(v.total_ht)} HT</strong>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

function QuoteGroup({ cat, ls, edit, upd, remove, rates, addRate, addFree }) {
  const [pick, setPick] = useState('')
  return (
    <>
      <tr className="quote-cat"><td colSpan={edit ? 6 : 5}>{QUOTE_CATS[cat]}</td></tr>
      {ls.map((l) => (
        <tr key={l.i}>
          <td>{edit ? <><input className="small-input" value={l.label} onChange={(e) => upd(l.i, { label: e.target.value })} placeholder="Désignation" /><input className="small-input muted" value={l.subcategory} onChange={(e) => upd(l.i, { subcategory: e.target.value })} placeholder="Sous-catégorie" /></> : <>{l.label}{l.subcategory && <div className="muted small">{l.subcategory}</div>}</>}</td>
          <td>{edit ? <input className="tiny-input" value={l.unit} onChange={(e) => upd(l.i, { unit: e.target.value })} /> : l.unit}</td>
          <td className="num">{edit ? <input className="tiny-input" inputMode="decimal" value={l.qty} onChange={(e) => upd(l.i, { qty: e.target.value })} /> : l.qty}</td>
          <td className="num">{edit ? <input className="tiny-input" inputMode="decimal" value={l.unit_price} onChange={(e) => upd(l.i, { unit_price: e.target.value })} /> : fmtEur(l.unit_price)}</td>
          <td className="num">{fmtEur((+String(l.qty).replace(',', '.') || 0) * (+String(l.unit_price).replace(',', '.') || 0))}</td>
          {edit && <td><button className="icon-btn" title="Retirer" onClick={() => remove(l.i)}>🗑</button></td>}
        </tr>
      ))}
      {edit && (
        <tr className="no-print"><td colSpan={6}>
          <select value={pick} onChange={(e) => { const r = rates.find((x) => x.id === e.target.value); if (r) addRate(r); setPick('') }}>
            <option value="">+ Ajouter un tarif {QUOTE_CATS[cat]}…</option>
            {rates.map((r) => <option key={r.id} value={r.id}>{r.subcategory ? r.subcategory + ' · ' : ''}{r.label} ({fmtEur(r.price)} / {r.unit})</option>)}
          </select>
          <button type="button" className="link small" onClick={addFree}>+ ligne libre</button>
        </td></tr>
      )}
    </>
  )
}
