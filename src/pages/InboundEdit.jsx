import { useEffect, useState } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import DateTimePicker from '../components/DateTimePicker.jsx'
import { t } from '../lib/i18n.jsx'
import { supabase, q, humanError } from '../lib/supabase'
import { useStock } from '../lib/data'
import { useAuth } from '../lib/auth.jsx'
import { articleName, toLocalInput, fromLocalInput } from '../lib/format'
import { Field, ErrorBox, Loading, Thumb } from '../components/ui.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import ProposeArticle from '../components/ProposeArticle.jsx'
import { KeemiaIcon } from '../components/Icons.jsx'

// Le client prévient Keemia d'une livraison de matériel au dépôt
export default function InboundEdit() {
  const { id } = useParams()
  const nav = useNavigate()
  const location = useLocation()
  const restock = location.state?.restock
  const { isStaff, profile } = useAuth()
  const { data: stock, reload } = useStock()
  const [h, setH] = useState({ title: '', delivery_at: '', comments: '', parcels: '', pallets: '', total_weight_kg: '' })
  const [depot, setDepot] = useState(null)
  const [titleTouched, setTitleTouched] = useState(false)
  const [lines, setLines] = useState(() => (restock || []).map((x) => ({ article_id: x.article_id, qty_delivery: x.qty, comment: '' })))
  const [existing, setExisting] = useState(null)
  const [proposing, setProposing] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    q(supabase.from('requests').select('*, request_lines(*)').eq('id', id).single()).then((r) => {
      setExisting(r)
      setH({ title: r.title, delivery_at: toLocalInput(r.delivery_at), comments: r.comments || '', parcels: r.parcels ?? '', pallets: r.pallets ?? '', total_weight_kg: r.total_weight_kg ?? '' })
      setTitleTouched(true)
      setDepot(r.depot_id)
      setLines(r.request_lines.sort((a, b) => a.position - b.position).map((l) => ({ article_id: l.article_id, qty_delivery: l.qty_delivery, comment: l.comment || '' })))
    }).catch((e) => setError(e.message))
  }, [id])

  const add = (articleId) => setLines((ls) => ls.some((l) => l.article_id === articleId) ? ls : [...ls, { article_id: articleId, qty_delivery: 1, comment: '' }])
  const upd = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function proposed(newId) {
    setProposing(false)
    await reload()
    add(newId)
  }

  // Titre proposé : « Livraison » + 1er article (+ « & + » s'il y en a d'autres) + date d'arrivée
  const autoTitle = (() => {
    const a = stock && lines[0] && stock.byId[lines[0].article_id]
    const parts = [t('Livraison')]
    if (a) parts.push(articleName(a) + (lines.length > 1 ? ' & +' : ''))
    const m = h.delivery_at.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (m) parts.push(`${m[3]}/${m[2]}/${m[1]}`)
    return parts.join(' · ')
  })()
  const title = titleTouched ? h.title : autoTitle

  async function save() {
    const num = (v) => (v === '' || v == null ? null : +String(v).replace(',', '.'))
    const head = { ...h, title, parcels: num(h.parcels), pallets: num(h.pallets), total_weight_kg: num(h.total_weight_kg) }
    if (!title.trim()) return setError('Donne un titre (ex. : arrivage PLV été).')
    if (!h.delivery_at) return setError('Indique la date d\'arrivée prévue au dépôt.')
    const payload = lines.filter((l) => +l.qty_delivery > 0).map((l) => ({ ...l, qty_delivery: +l.qty_delivery }))
    if (!payload.length) return setError('Ajoute au moins un article.')
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('save_inbound', { p_id: id || null, p_header: { ...head, delivery_at: fromLocalInput(h.delivery_at) }, p_lines: payload })
    if (!error && (depot || existing?.depot_id) && depot !== existing?.depot_id) {
      const res = await supabase.rpc('set_request_depot', { p_id: data, p_depot: depot })
      if (res.error) { setBusy(false); return setError(humanError(res.error)) }
    }
    setBusy(false)
    if (error) setError(humanError(error)); else nav('/demandes/' + data)
  }

  if (!stock || (id && !existing)) return <div className="page"><ErrorBox error={error} /><Loading /></div>

  return (
    <div className="page narrow">
      <h1><KeemiaIcon size={24} /> {id ? 'Modifier la livraison au dépôt' : 'Annoncer une livraison au dépôt Keemia'}</h1>
      {restock && <div className="info-box">Ta demande « {location.state.forTitle} » est enregistrée. Indique ici quand le matériel manquant arrivera au dépôt.</div>}
      <p className="muted">Préviens Keemia du matériel qui va arriver au dépôt. À la réception, Keemia contrôle et l'intègre au stock, et tu es notifié.</p>
      <ErrorBox error={error} />
      <div className="card">
        {isStaff && stock.depots.length > 1 && (
          <Field label="Dépôt de livraison" required>
            <select value={depot || stock.depots.find((d) => d.is_default)?.id || ''} onChange={(e) => setDepot(stock.depots.find((d) => d.id === e.target.value)?.is_default ? null : e.target.value)}>
              {stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}{d.address ? ` · ${d.address}` : ''}</option>)}
            </select>
          </Field>
        )}
        <Field label="Arrivée prévue au dépôt" required><DateTimePicker slots={[[570, 750], [840, 1080]]} value={h.delivery_at} onChange={(v) => setH({ ...h, delivery_at: v })} /><span className="muted small">Créneaux de réception : 9h30-12h30 et 14h-18h</span></Field>
        <Field label="Titre" required hint={titleTouched ? null : 'Rempli automatiquement, modifiable'}><input value={title} onChange={(e) => { setTitleTouched(true); setH({ ...h, title: e.target.value }) }} /></Field>
        <div className="row3">
          <Field label="Nombre de colis"><input type="number" min="0" inputMode="numeric" value={h.parcels} onChange={(e) => setH({ ...h, parcels: e.target.value })} /></Field>
          <Field label="Nombre de palettes"><input type="number" min="0" inputMode="numeric" value={h.pallets} onChange={(e) => setH({ ...h, pallets: e.target.value })} /></Field>
          <Field label="Poids total (kg)"><input inputMode="decimal" value={h.total_weight_kg} onChange={(e) => setH({ ...h, total_weight_kg: e.target.value })} /></Field>
        </div>
      </div>
      <div className="card">
        <h3>Matériel livré</h3>
        <div className="lines">
          {lines.length === 0 && <p className="muted">Aucun article pour l'instant.</p>}
          {lines.map((l, i) => {
            const a = stock.byId[l.article_id]
            if (!a) return null
            return (
              <div key={l.article_id} className="line">
                <Thumb photos={a.photos} size={48} />
                <div className="grow">
                  <strong>{articleName(a)}</strong>
                  <div className="muted small">{a.reference}</div>
                  {a.pending && <span className="tag-warn">Nouvel article, à valider par Keemia</span>}
                  <input className="small-input" placeholder="Commentaire (facultatif)" value={l.comment} onChange={(e) => upd(i, { comment: e.target.value })} />
                </div>
                <div className="qtys"><label>Quantité<input type="number" min="1" value={l.qty_delivery} onChange={(e) => upd(i, { qty_delivery: e.target.value })} /></label></div>
                <button type="button" className="icon-btn" title="Retirer" onClick={() => setLines(lines.filter((_, j) => j !== i))}>🗑</button>
              </div>
            )
          })}
        </div>
        <ArticleSearch stock={stock} onPick={(a) => add(a.id)} filter={(a) => !a.pending || isStaff || a.proposed_by === profile.id} placeholder="Article déjà référencé (nom ou référence)…" />
        <button type="button" className="link small propose-link" onClick={() => setProposing(true)}>+ Nouvel article, pas encore dans le stock ? Créer sa fiche</button>
      </div>
      <div className="card">
        <Field label="Commentaires (transporteur, contact…)"><textarea rows={3} value={h.comments} onChange={(e) => setH({ ...h, comments: e.target.value })} /></Field>
      </div>
      <div className="actions sticky-actions">
        <button className="btn ghost" onClick={() => nav(-1)}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={save}>{id ? 'Enregistrer' : 'Prévenir Keemia'}</button>
      </div>
      {proposing && <ProposeArticle onClose={() => setProposing(false)} onCreated={proposed} />}
    </div>
  )
}
