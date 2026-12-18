import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { loadStock, loadSites } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { articleName } from '../lib/format'
import { Loading, ErrorBox, Field, Thumb } from '../components/ui.jsx'
import { AnimIcon, KitIcon } from '../components/Icons.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import SitePicker from '../components/SitePicker.jsx'
import { loadAnimationTypes } from './Animations.jsx'

const todayParis = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })

// Demande d'animation : type + site + date(s). Le matériel est rattaché automatiquement.
export default function AnimationRequestEdit() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const nav = useNavigate()
  const { profile } = useAuth()
  const [sites, setSites] = useState(null)
  const { data, error: loadError } = useAsync(async () => {
    const src = id || params.get('from')
    const [types, stock, s, r] = await Promise.all([loadAnimationTypes(), loadStock(), loadSites(),
      src ? q(supabase.from('requests').select('*, request_lines(*)').eq('id', src).single()) : null])
    setSites(s)
    return { types, stock, r }
  }, [id])
  const reloadSites = () => loadSites().then(setSites)

  const [f, setF] = useState(null)
  useEffect(() => {
    if (!data || f) return
    const r = data.r
    if (r) setF({
      type: r.animation_type_id || '', site: r.delivery_site_id || '', comments: r.comments || '',
      dates: id ? [...(r.animation_dates || [])] : [''],
      extra: r.request_lines.filter((l) => l.anim_role === 'supplementaire').map((l) => ({ article_id: l.article_id, qty: l.qty_delivery, comment: l.comment || '' })),
    })
    else setF({ type: params.get('type') || '', site: '', comments: '', dates: [''], extra: [] })
  }, [data, f, id, params])

  const t = data?.types.find((x) => x.id === f?.type)
  const dates = useMemo(() => (f ? [...new Set(f.dates.filter(Boolean))].sort() : []), [f])
  const n = dates.length

  // Alerte de disponibilité (non bloquante)
  const [check, setCheck] = useState(null)
  const extraKey = JSON.stringify(f?.extra || [])
  useEffect(() => {
    if (!t || n === 0) { setCheck(null); return }
    const h = setTimeout(() => {
      supabase.rpc('animation_check', { p_type: t.id, p_dates: dates, p_extra: f.extra.map((e) => ({ article_id: e.article_id, qty: +e.qty || 1 })), p_exclude: id || null })
        .then(({ data: c }) => setCheck(c))
    }, 300)
    return () => clearTimeout(h)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.id, dates.join(','), extraKey, id])

  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  if (!data || !f || !sites) return <div className="page narrow"><ErrorBox error={loadError} /><Loading /></div>
  const { stock, types } = data
  const set = (k, v) => setF({ ...f, [k]: v })
  const kit = t?.kit_id ? stock.byId[t.kit_id] : null
  const editing = !!id
  const r = editing ? data.r : null
  if (editing && r && (['livree', 'recuperee', 'terminee', 'annulee'].includes(r.status) || todayParis() > (r.animation_dates?.[0] || ''))) {
    return <div className="page narrow"><div className="card"><p>Cette animation ne peut plus être modifiée.</p><Link to={`/demandes/${id}`}>← Retour à la demande</Link></div></div>
  }

  const alerts = []
  if (check) {
    if (check.quota_left < check.needed) alerts.push(`Quota insuffisant : ${check.quota_left} animation(s) restante(s) pour ${check.needed} demandée(s).`)
    if (check.has_kit && check.kits_built < check.needed) alerts.push(`Kits consommables : ${check.kits_built} prêt(s) pour ${check.needed} nécessaire(s)${check.kits_constituable ? ` (${check.kits_constituable} constituable(s) avec le stock)` : ''}.`)
    const gearIds = new Set((t?.gear || []).map((g) => g.article_id))
    for (const g of check.gear || []) if (!gearIds.has(g.article_id)) alerts.push(`${g.name} (matériel en plus) : pas assez disponible à ces dates.`); else alerts.push(`${g.name} : ${g.available} disponible(s) sur ${g.requested} nécessaire(s) à ces dates${g.conflicts?.length ? ` (déjà pris par ${g.conflicts.map((c) => c.title).join(', ')})` : ''}.`)
  }

  async function submit() {
    if (!f.type) return setError("Choisis le type d'animation.")
    if (!f.site) return setError("Choisis le site de l'animation.")
    if (n === 0) return setError("Indique au moins une date d'animation.")
    if (dates[0] < todayParis()) return setError("Une date d'animation est déjà passée.")
    setBusy(true); setError(null)
    const { data: rid, error } = await supabase.rpc('save_animation_request', {
      p_id: id || null,
      p_header: { animation_type_id: f.type, site_id: f.site, dates, comments: f.comments },
      p_extra: f.extra.map((x) => ({ article_id: x.article_id, qty: Math.max(1, +x.qty || 1), comment: x.comment })),
    })
    setBusy(false)
    if (error) return setError(humanError(error))
    nav(`/demandes/${rid}`, { replace: true })
  }

  const site = sites.find((s) => s.id === f.site)
  return (
    <div className="page narrow">
      <h1><AnimIcon size={28} /> {editing ? "Modifier l'animation" : "Demande d'animation"}</h1>
      {editing && r && ['en_preparation', 'preparee'].includes(r.status) && <div className="warn-box small">Cette animation est déjà validée{r.status === 'preparee' ? ' et préparée' : ''} : la modifier la renvoie au chef de projet pour validation{r.status === 'preparee' ? ' et le matériel sera préparé à nouveau' : ''}.</div>}
      <ErrorBox error={error} />

      <div className="card">
        <Field label="Type d'animation" required>
          <select value={f.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">— Choisir —</option>
            {types.filter((x) => x.active || x.id === f.type).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        {t?.description && <p className="small muted pre" data-no-translate>{t.description}</p>}
        <Field label="Site de l'animation" required>
          <SitePicker usage="animation" sites={sites} value={f.site} onChange={(v) => set('site', v)} onSitesChanged={reloadSites} />
        </Field>
        <Field label={n > 1 ? "Dates d'animation" : "Date d'animation"} required hint="Souvent une seule date. Ajoute-en d'autres pour enchaîner plusieurs animations avec le même matériel.">
          <div className="anim-dates">
            {f.dates.map((d, i) => (
              <div key={i} className="row-inline">
                <input type="date" min={todayParis()} value={d} onChange={(e) => set('dates', f.dates.map((x, j) => (j === i ? e.target.value : x)))} />
                {f.dates.length > 1 && <button type="button" className="icon-btn" title="Retirer cette date" onClick={() => set('dates', f.dates.filter((_, j) => j !== i))}>🗑</button>}
              </div>
            ))}
            <button type="button" className="btn small" onClick={() => set('dates', [...f.dates, ''])}>+ Ajouter une date</button>
          </div>
        </Field>
        {t && site && n > 0 && <p className="note small">Nom de la demande : <strong data-no-translate>{t.name} – {site.name} – {dates.map((d) => d.split('-').reverse().join('/')).join(', ')}</strong></p>}
      </div>

      {alerts.length > 0 && (
        <div className="alert-box">
          <strong>⚠️ Attention : pas assez de stock ou de quota pour cette demande</strong>
          <ul>{alerts.map((a, i) => <li key={i}>{a}</li>)}</ul>
          <p className="small">Tu peux quand même envoyer la demande : Keemia pourra réorganiser le planning, modifier d'autres animations ou recommander du matériel.</p>
        </div>
      )}

      {t && (
        <div className="card">
          <h3>Matériel rattaché automatiquement</h3>
          <ul className="anim-lines">
            {t.gear.map((g) => { const a = stock.byId[g.article_id]; return <li key={g.article_id}><Thumb photos={a?.photos} size={36} /><span className="grow">{articleName(a)}<br /><small className="muted">Matériel réutilisable, à rendre</small></span><b>{g.qty}</b></li> })}
            {kit && <li><Thumb photos={kit.photos} size={36} /><span className="grow"><KitIcon /> {articleName(kit)}<br /><small className="muted">Kit de consommables : 1 par date</small></span><b>{Math.max(n, 1)}</b></li>}
            {!t.gear.length && !kit && <li className="muted">Aucun matériel rattaché à ce type.</li>}
          </ul>
        </div>
      )}

      <div className="card">
        <h3>Matériel en plus (sur demande)</h3>
        <p className="muted small">Ajoute ce dont tu as besoin en plus. Keemia confirmera la disponibilité.</p>
        {f.extra.map((x, i) => {
          const a = stock.byId[x.article_id]
          return (
            <div key={i} className="kit-row">
              <Thumb photos={a?.photos} size={36} />
              <span className="grow">{articleName(a)} <small className="muted">{a?.reference}</small>
                <input className="small-input" placeholder="Commentaire (facultatif)" value={x.comment} onChange={(e) => set('extra', f.extra.map((y, j) => (j === i ? { ...y, comment: e.target.value } : y)))} />
              </span>
              <input className="tiny-input" type="number" min="1" value={x.qty} onChange={(e) => set('extra', f.extra.map((y, j) => (j === i ? { ...y, qty: e.target.value } : y)))} />
              <button type="button" className="icon-btn" onClick={() => set('extra', f.extra.filter((_, j) => j !== i))}>🗑</button>
            </div>
          )
        })}
        <ArticleSearch stock={stock} hideStock filter={(a) => !a.pending && !f.extra.some((x) => x.article_id === a.id)} onPick={(a) => set('extra', [...f.extra, { article_id: a.id, qty: 1, comment: '' }])} placeholder="Ajouter un article (nom ou référence)…" />
      </div>

      <div className="card">
        <Field label="Commentaires"><textarea rows={3} value={f.comments} onChange={(e) => set('comments', e.target.value)} placeholder="Horaires, contact sur place, précisions…" /></Field>
      </div>

      <div className="actions">
        <button type="button" className="btn ghost" onClick={() => nav(-1)}>Annuler</button>
        <button type="button" className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Envoi…' : editing ? 'Enregistrer les modifications' : 'Envoyer la demande'}</button>
      </div>
      {profile.role === 'client_com' && <p className="muted small">La demande part au chef de projet Keemia pour validation.</p>}
    </div>
  )
}
