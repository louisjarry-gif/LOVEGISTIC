import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useStock } from '../lib/data'
import { useAuth } from '../lib/auth.jsx'
import { articleName, toLocalInput, fromLocalInput } from '../lib/format'
import { Field, ErrorBox, Loading, Thumb } from '../components/ui.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import ProposeArticle from '../components/ProposeArticle.jsx'
import { ParcelIcon } from '../components/Icons.jsx'

// Le client prévient Keemia d'une livraison de matériel au dépôt
export default function InboundEdit() {
  const { id } = useParams()
  const nav = useNavigate()
  const { isStaff, profile } = useAuth()
  const { data: stock, reload } = useStock()
  const [h, setH] = useState({ title: '', delivery_at: '', comments: '' })
  const [lines, setLines] = useState([])
  const [existing, setExisting] = useState(null)
  const [proposing, setProposing] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    q(supabase.from('requests').select('*, request_lines(*)').eq('id', id).single()).then((r) => {
      setExisting(r)
      setH({ title: r.title, delivery_at: toLocalInput(r.delivery_at), comments: r.comments || '' })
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

  async function save() {
    if (!h.title.trim()) return setError('Donne un titre (ex. : arrivage PLV été).')
    if (!h.delivery_at) return setError('Indique la date d\'arrivée prévue au dépôt.')
    const payload = lines.filter((l) => +l.qty_delivery > 0).map((l) => ({ ...l, qty_delivery: +l.qty_delivery }))
    if (!payload.length) return setError('Ajoute au moins un article.')
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('save_inbound', { p_id: id || null, p_header: { ...h, delivery_at: fromLocalInput(h.delivery_at) }, p_lines: payload })
    setBusy(false)
    if (error) setError(humanError(error)); else nav('/demandes/' + data)
  }

  if (!stock || (id && !existing)) return <div className="page"><ErrorBox error={error} /><Loading /></div>

  return (
    <div className="page narrow">
      <h1><ParcelIcon size={24} /> {id ? `Modifier la livraison au dépôt #${existing.number}` : 'Annoncer une livraison au dépôt Keemia'}</h1>
      <p className="muted">Préviens Keemia du matériel qui va arriver au dépôt. À la réception, Keemia contrôle et l'intègre au stock, et tu es notifié.</p>
      <ErrorBox error={error} />
      <div className="card">
        <Field label="Titre" required><input value={h.title} onChange={(e) => setH({ ...h, title: e.target.value })} placeholder="Ex. : Arrivage PLV été 2027" /></Field>
        <Field label="Arrivée prévue au dépôt" required><input type="datetime-local" value={h.delivery_at} onChange={(e) => setH({ ...h, delivery_at: e.target.value })} /></Field>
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
        <Field label="Commentaires (transporteur, nombre de colis, contact…)"><textarea rows={3} value={h.comments} onChange={(e) => setH({ ...h, comments: e.target.value })} /></Field>
      </div>
      <div className="actions sticky-actions">
        <button className="btn ghost" onClick={() => nav(-1)}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={save}>{id ? 'Enregistrer' : 'Prévenir Keemia'}</button>
      </div>
      {proposing && <ProposeArticle onClose={() => setProposing(false)} onCreated={proposed} />}
    </div>
  )
}
