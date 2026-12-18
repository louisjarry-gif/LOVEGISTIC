import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { loadStock } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { articleName } from '../lib/format'
import { uploadPhoto } from '../lib/upload'
import { Loading, ErrorBox, Empty, Modal, Field, Thumb } from '../components/ui.jsx'
import { AnimIcon, KitIcon } from '../components/Icons.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import Catalogue from './Catalogue.jsx'

export async function loadAnimationTypes() {
  const [types, gear, overview] = await Promise.all([
    q(supabase.from('animation_types').select('*').order('position').order('name')),
    q(supabase.from('animation_gear').select('*').order('position')),
    supabase.rpc('animation_overview').then((r) => r.data || []),
  ])
  const ov = Object.fromEntries(overview.map((o) => [o.type_id, o]))
  return types.map((t) => ({ ...t, gear: gear.filter((g) => g.type_id === t.id), ov: ov[t.id] || {} }))
}

// Seuil « bas » : 20 % du quota (au moins 1)
const low = (left, total) => total > 0 && left <= Math.max(1, Math.ceil(total * 0.2))

export default function Animations() {
  const { readOnly, profile } = useAuth()
  const manage = ['admin', 'logistique', 'chef_projet'].includes(profile.role)
  const canRequest = !readOnly && ['admin', 'logistique', 'client', 'client_com', 'chef_projet'].includes(profile.role)
  const [tab, setTab] = useState(() => sessionStorage.getItem('anim-tab') || 'types')
  const pick = (t) => { sessionStorage.setItem('anim-tab', t); setTab(t) }
  const [edit, setEdit] = useState(null)
  const { data, error, reload } = useAsync(async () => {
    const [types, stock] = await Promise.all([loadAnimationTypes(), loadStock()])
    return { types, stock }
  })

  return (
    <div className="page">
      <div className="page-head">
        <h1><AnimIcon size={30} /> Animations</h1>
        {manage && tab === 'types' && <button className="btn primary" onClick={() => setEdit({})}>+ Nouveau type d'animation</button>}
      </div>
      <div className="tabs-inline">
        <button className={tab === 'types' ? 'active' : ''} onClick={() => pick('types')}>Animations disponibles</button>
        <button className={tab === 'kits' ? 'active' : ''} onClick={() => pick('kits')}>Kits et matériel d'animation</button>
      </div>
      {tab === 'kits' ? <Catalogue animations embedded /> : (
        <>
          <ErrorBox error={error} />
          {!data ? <Loading /> : data.types.filter((t) => t.active || manage).length === 0 ? (
            <Empty>{manage ? "Aucun type d'animation. Crée le premier avec « Nouveau type d'animation » : matériel réutilisable, kit de consommables et quota." : "Aucune animation disponible pour l'instant."}</Empty>
          ) : (
            <div className="anim-grid">
              {data.types.filter((t) => t.active || manage).map((t) => <AnimCard key={t.id} t={t} stock={data.stock} manage={manage} canRequest={canRequest} onEdit={() => setEdit(t)} />)}
            </div>
          )}
        </>
      )}
      {edit && <TypeModal t={edit} stock={data.stock} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} />}
    </div>
  )
}

function AnimCard({ t, stock, manage, canRequest, onEdit }) {
  const o = t.ov
  const kit = t.kit_id ? stock.byId[t.kit_id] : null
  const photos = t.photo_url ? [{ url: t.photo_url }] : kit?.photos || []
  const quotaLow = low(o.quota_left ?? 0, o.quota ?? 0)
  const actLow = o.max_activable != null && o.max_activable <= 1
  const kitsLow = kit && (o.kits_built ?? 0) <= 1
  return (
    <div className={'card anim-type' + (t.active ? '' : ' dim')}>
      <div className="anim-head">
        <Thumb photos={photos} size={84} />
        <div className="grow">
          <h3 data-no-translate>{t.name}</h3>
          {!t.active && <span className="tag-warn">Masquée</span>}
          {t.description && <p className="small pre" data-no-translate>{t.description}</p>}
        </div>
      </div>
      <div className="anim-gauges">
        <Gauge label="Quota disponible" value={o.quota_left ?? 0} total={o.quota ?? 0} alert={quotaLow} hint={`${o.used ?? 0} utilisée(s) sur ${o.quota ?? 0}`} />
        <div className={'anim-kpi' + (actLow ? ' alert' : '')}><b>{o.max_activable ?? '—'}</b><span>activables en simultané</span></div>
        <div className={'anim-kpi' + (kitsLow ? ' alert' : '')}><b>{kit ? o.kits_built ?? 0 : '—'}</b><span>kits consommables prêts{kit && o.kits_constituable > 0 && <><br /><small>+ {o.kits_constituable} constituable(s)</small></>}</span></div>
      </div>
      {(quotaLow || actLow || kitsLow) && <div className="warn-box small">⚠️ {[quotaLow && 'quota bientôt épuisé', actLow && 'peu de matériel réutilisable', kitsLow && 'peu de kits prêts'].filter(Boolean).join(' · ')}</div>}
      <details className="anim-gear">
        <summary>Matériel rattaché</summary>
        <ul className="small">
          {t.gear.map((g) => <li key={g.article_id}>{g.qty} × {articleName(stock.byId[g.article_id]) || '?'} <span className="muted">(réutilisable)</span></li>)}
          {kit && <li><KitIcon /> 1 × {articleName(kit)} <span className="muted">par date (consommables)</span></li>}
          {!t.gear.length && !kit && <li className="muted">Aucun matériel rattaché.</li>}
        </ul>
      </details>
      <div className="actions left">
        {canRequest && t.active && <Link className="btn primary" to={`/animations/demande?type=${t.id}`}>Demander une activation</Link>}
        {manage && <button className="btn ghost" onClick={onEdit}>Modifier</button>}
      </div>
    </div>
  )
}

function Gauge({ label, value, total, alert, hint }) {
  const pct = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0
  return (
    <div className={'anim-gauge' + (alert ? ' alert' : '')} title={hint}>
      <div className="anim-gauge-top"><span>{label}</span><b>{value} / {total}</b></div>
      <div className="anim-gauge-bar"><i style={{ width: pct + '%' }} /></div>
    </div>
  )
}

// Keemia : créer / modifier un type d'animation
function TypeModal({ t, stock, onClose, onDone }) {
  const [f, setF] = useState({ name: t.name || '', description: t.description || '', kit_id: t.kit_id || '', quota: t.quota ?? 0, active: t.active ?? true, photo_url: t.photo_url || null })
  const [gear, setGear] = useState(() => (t.gear || []).map((g) => ({ article_id: g.article_id, qty: g.qty })))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const kits = stock.list.filter((a) => a.is_kit).sort((a, b) => (b.kit_animations - a.kit_animations) || articleName(a).localeCompare(articleName(b)))

  async function photo(file) {
    if (!file) return
    setBusy(true)
    try { setF({ ...f, photo_url: await uploadPhoto(file, 'animations/types') }) } catch (e) { setError(humanError(e)) } finally { setBusy(false) }
  }
  async function save() {
    if (!f.name.trim()) return setError("Donne un nom à l'animation.")
    setBusy(true); setError(null)
    try {
      const payload = { name: f.name.trim(), description: f.description, kit_id: f.kit_id || null, quota: Math.max(0, +f.quota || 0), active: f.active, photo_url: f.photo_url, updated_at: new Date().toISOString() }
      const saved = t.id ? await q(supabase.from('animation_types').update(payload).eq('id', t.id).select().single()) : await q(supabase.from('animation_types').insert(payload).select().single())
      await q(supabase.from('animation_gear').delete().eq('type_id', saved.id))
      if (gear.length) await q(supabase.from('animation_gear').insert(gear.map((g, i) => ({ type_id: saved.id, article_id: g.article_id, qty: Math.max(1, +g.qty || 1), position: i }))))
      onDone()
    } catch (e) { setError(humanError(e)) } finally { setBusy(false) }
  }
  async function remove() {
    if (!window.confirm("Supprimer ce type d'animation ? Les demandes déjà faites restent dans l'historique.")) return
    setBusy(true)
    const { error } = await supabase.from('animation_types').delete().eq('id', t.id)
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }

  return (
    <Modal title={t.id ? "Modifier le type d'animation" : "Nouveau type d'animation"} onClose={onClose} wide>
      <ErrorBox error={error} />
      <Field label="Nom" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex. : Roue de la fortune" /></Field>
      <Field label="Description"><textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Déroulé, durée, public…" /></Field>
      <div className="row-inline">
        {f.photo_url && <Thumb photos={[{ url: f.photo_url }]} size={64} />}
        <label className="btn small">📷 {f.photo_url ? 'Changer la photo' : 'Ajouter une photo'}<input type="file" accept="image/*" hidden onChange={(e) => photo(e.target.files[0])} /></label>
        {f.photo_url && <button type="button" className="btn small ghost" onClick={() => setF({ ...f, photo_url: null })}>Retirer</button>}
      </div>
      <Field label="Quota d'animations vendues" hint="Une animation validée par le chef de projet décompte 1 par date. Une annulation recrédite.">
        <input type="number" min="0" value={f.quota} onChange={(e) => setF({ ...f, quota: e.target.value })} />
      </Field>
      <Field label="Kit de consommables (un par date)" hint="Les kits se créent dans Stock, bouton « Nouveau kit ».">
        <select value={f.kit_id} onChange={(e) => setF({ ...f, kit_id: e.target.value })}>
          <option value="">— Aucun kit —</option>
          {kits.map((a) => <option key={a.id} value={a.id}>{articleName(a)} ({a.reference}){a.kit_animations ? '' : ' · kit Events'}</option>)}
        </select>
      </Field>
      <h4>Matériel réutilisable (par animation)</h4>
      <p className="muted small">Le nombre d'animations activables en même temps se calcule avec ce matériel : par exemple 3 roues en bon ou moyen état et 1 roue par animation = 3 animations en simultané.</p>
      {gear.map((g, i) => {
        const a = stock.byId[g.article_id]
        return (
          <div key={g.article_id} className="kit-row">
            <Thumb photos={a?.photos} size={36} />
            <span className="grow">{articleName(a)} <small className="muted">{a?.reference} · {a ? a.stock.good + a.stock.medium : 0} utilisable(s) en stock</small></span>
            <input className="tiny-input" type="number" min="1" value={g.qty} onChange={(e) => setGear(gear.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
            <button type="button" className="icon-btn" onClick={() => setGear(gear.filter((_, j) => j !== i))}>🗑</button>
          </div>
        )
      })}
      <ArticleSearch stock={stock} filter={(a) => !a.is_kit && !gear.some((g) => g.article_id === a.id)} onPick={(a) => setGear([...gear, { article_id: a.id, qty: 1 }])} placeholder="Ajouter du matériel réutilisable (roue, rallonge…)" />
      <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Proposée à Super Bock (décoche pour la masquer)</label>
      <div className="actions">
        {t.id && <button className="btn danger" disabled={busy} onClick={remove}>Supprimer</button>}
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={save}>Enregistrer</button>
      </div>
    </Modal>
  )
}
