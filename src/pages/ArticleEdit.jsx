import { useEffect, useState } from 'react'
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { loadStock, loadProfiles } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { uploadPhoto, uploadFile } from '../lib/upload'
import SubcategorySelect from '../components/SubcategorySelect.jsx'
import { CATEGORIES, STATES, RETURN_MODES, fmtDateTime, personName, unitCode, stateLabel, fmtM2 } from '../lib/format'
import { KitIcon } from '../components/Icons.jsx'
import { useAuth } from '../lib/auth.jsx'
import { Loading, ErrorBox, Field, Thumb } from '../components/ui.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import { articleName } from '../lib/format'
import { confirmT } from '../lib/i18n.jsx'

const DIMS = [['length_cm', 'Longueur (cm)'], ['width_cm', 'Largeur (cm)'], ['height_cm', 'Hauteur (cm)'], ['diameter_cm', 'Diamètre (cm)'], ['weight_kg', 'Poids (kg)']]
const NEW = { reference: '', name_fr: '', name_en: '', name_pt: '', category: 'FURNITURES', subcategory: '', conditioning: '', comment: '', instruction: '', dluo: '', alert_threshold: '', length_cm: '', width_cm: '', height_cm: '', diameter_cm: '', weight_kg: '', qty_good: 0, qty_medium: 0, qty_bad: 0, qty_hs: 0, area_units: '', area_m2: '', is_kit: false, kit_animations: false, kit_type: '', reservable: false }

export default function ArticleEdit() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const isNew = id === 'nouveau'
  const nav = useNavigate()
  const { isStaff } = useAuth()
  const ro = !isStaff
  const [adjDepot, setAdjDepot] = useState('')
  const [newComps, setNewComps] = useState([]) // composants choisis à la création d'un kit
  const { data, error: loadError, loading, reload } = useAsync(async () => {
    const stock = await loadStock()
    if (isNew) return { stock, a: null, movements: [], profiles: await loadProfiles() }
    const [movements, profiles] = await Promise.all([
      q(supabase.from('stock_movements').select('*, requests(number, title)').eq('article_id', id).order('created_at', { ascending: false }).limit(200)),
      loadProfiles(),
    ])
    return { stock, a: stock.byId[id], movements, profiles }
  }, [id])
  const [f, setF] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!data) return
    const a = data.a
    setF(a ? { ...NEW, ...a, dluo: a.dluo || '', alert_threshold: a.alert_threshold ?? '', area_units: a.area_units ?? '', area_m2: a.area_m2 ?? '', kit_type: a.kit_type || '', ...Object.fromEntries(DIMS.map(([k]) => [k, a[k] ?? ''])) } : { ...NEW, is_kit: params.get('kit') === '1' })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  // Après création, l'URL change avant le rechargement : on attend les données du bon article
  if (!data || !f || (!isNew && data.a?.id !== id)) return <div className="page"><ErrorBox error={loadError} />{!loadError && data && !isNew && !data.a && !loading ? <p className="muted">Article introuvable.</p> : <Loading />}</div>
  const a = data.a
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const subcats = [...new Set(data.stock.list.filter((x) => x.category === f.category).map((x) => x.subcategory))].sort()

  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null); setMsg(null)
    try {
      const payload = {
        reference: f.reference.trim().toUpperCase(), name_fr: f.name_fr, name_en: f.name_en, name_pt: f.name_pt,
        category: f.category, subcategory: f.subcategory.trim().toUpperCase(), conditioning: f.conditioning, comment: f.comment, instruction: f.instruction,
        dluo: f.dluo || null, alert_threshold: f.alert_threshold === '' ? null : +f.alert_threshold, updated_at: new Date().toISOString(),
        ...Object.fromEntries(DIMS.map(([k]) => [k, f[k] === '' || f[k] == null ? null : +String(f[k]).replace(',', '.')])),
        area_units: f.area_units === '' || f.area_m2 === '' ? null : Math.max(1, +f.area_units || 1),
        area_m2: f.area_units === '' || f.area_m2 === '' ? null : +String(f.area_m2).replace(',', '.'),
        is_kit: !!f.is_kit, kit_animations: !!f.is_kit && !!f.kit_animations, kit_type: f.is_kit && (f.kit_type || '').trim() ? f.kit_type.trim() : null, reservable: !!f.reservable,
      }
      if (!a?.individualized) Object.assign(payload, { qty_good: +f.qty_good || 0, qty_medium: +f.qty_medium || 0, qty_bad: +f.qty_bad || 0, qty_hs: +f.qty_hs || 0 })
      if (isNew) {
        const created = await q(supabase.from('articles').insert(payload).select().single())
        if (payload.is_kit && newComps.length) {
          await q(supabase.from('kit_components').insert(newComps.map((c, i) => ({ kit_id: created.id, article_id: c.id, qty: Math.max(1, +c.qty || 1), return_mode: c.return_mode, position: i }))))
        }
        await supabase.rpc('log_adjustment', { p_article: created.id, p_before: {}, p_after: { bon: payload.qty_good, moyen: payload.qty_medium, mauvais: payload.qty_bad, hs: payload.qty_hs }, p_note: 'Création de l\'article', p_depot: adjDepot || null })
        nav(`/stock/${created.id}`, { replace: true })
        return
      }
      await q(supabase.from('articles').update(payload).eq('id', a.id))
      if (!a.individualized) {
        await supabase.rpc('log_adjustment', { p_article: a.id,
          p_before: { bon: a.qty_good, moyen: a.qty_medium, mauvais: a.qty_bad, hs: a.qty_hs },
          p_after: { bon: payload.qty_good, moyen: payload.qty_medium, mauvais: payload.qty_bad, hs: payload.qty_hs }, p_note: note || 'Ajustement manuel', p_depot: adjDepot || null })
      }
      setNote(''); setMsg('Article enregistré.'); reload()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  async function addPhotos(files, unit) {
    setBusy(true); setError(null)
    try {
      const existing = unit ? unit.photos.length : a.photos.length
      let i = 0
      for (const file of files) {
        const url = await uploadPhoto(file, `articles/${a.id}`)
        await q(supabase.from('photos').insert({ article_id: unit ? null : a.id, unit_id: unit?.id || null, url, position: existing + i++ }))
      }
      reload()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  async function delPhoto(p) {
    if (!confirmT('Supprimer cette photo ?')) return
    await supabase.from('photos').delete().eq('id', p.id)
    const m = p.url.match(/\/object\/public\/photos\/(.+)$/)
    if (m) await supabase.storage.from('photos').remove([m[1]])
    reload()
  }
  async function makeCover(p, list) {
    await Promise.all(list.map((x) => supabase.from('photos').update({ position: x.id === p.id ? 0 : x.position + 1 }).eq('id', x.id)))
    reload()
  }
  async function individualize() {
    const n = a.qty_good + a.qty_medium + a.qty_bad + a.qty_hs
    if (!confirmT('Créer {n} références individualisées ({a}-001 à -{b}) à partir des quantités actuelles ?', { n, a: a.reference, b: String(n).padStart(3, '0') })) return
    const { error } = await supabase.rpc('individualize_article', { p_article: a.id })
    if (error) setError(humanError(error)); else reload()
  }
  async function unindividualize() {
    const c = { bon: 0, moyen: 0, mauvais: 0, hs: 0 }
    for (const u of a.units) if (u.in_stock) c[u.state] = (c[u.state] || 0) + 1
    if (!confirmT("Retirer l'individualisation de {ref} ?\n\nLes références individuelles seront supprimées et le stock redeviendra une quantité globale : Bon {b}, Moyen {m}, Mauvais {mv}, HS {hs}.", { ref: a.reference, b: c.bon, m: c.moyen, mv: c.mauvais, hs: c.hs })) return
    const { error } = await supabase.rpc('unindividualize_article', { p_article: a.id })
    if (error) setError(humanError(error)); else reload()
  }
  async function attachDoc(kind, file) {
    if (!file) return
    setBusy(true); setError(null)
    try {
      const d = await uploadFile(file, `articles/${a.id}`)
      await q(supabase.from('articles').update({ [`${kind}_url`]: d.url, [`${kind}_name`]: d.name }).eq('id', a.id))
      reload()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  async function removeDoc(kind, label) {
    if (!confirmT('Retirer le document « {name} » ?', { name: label })) return
    await supabase.from('articles').update({ [`${kind}_url`]: null, [`${kind}_name`]: null }).eq('id', a.id)
    reload()
  }
  async function updateUnit(u, patch) {
    await supabase.from('article_units').update(patch).eq('id', u.id)
    if (patch.state && patch.state !== u.state) await supabase.from('stock_movements').insert({ article_id: a.id, unit_id: u.id, kind: 'ajustement', state: patch.state, qty: 0, note: `État ${stateLabel(u.state)} → ${stateLabel(patch.state)}` })
    reload()
  }
  async function addUnit() {
    const num = Math.max(0, ...a.units.map((u) => u.num)) + 1
    if (num > 999) return
    await supabase.from('article_units').insert({ article_id: a.id, num, state: 'bon' })
    await supabase.from('stock_movements').insert({ article_id: a.id, kind: 'ajustement', state: 'bon', qty: 1, note: `Nouvelle référence ${unitCode(a, { num })}` })
    reload()
  }
  async function removeUnit(u) {
    if (!confirmT('Retirer définitivement {u} du stock ?', { u: unitCode(a, u) })) return
    await supabase.from('article_units').update({ active: false }).eq('id', u.id)
    await supabase.from('stock_movements').insert({ article_id: a.id, unit_id: u.id, kind: 'ajustement', state: u.state, qty: -1, note: 'Référence retirée du stock' })
    reload()
  }
  async function validatePending() {
    setError(null)
    const { error } = await supabase.from('articles').update({ pending: false, updated_at: new Date().toISOString() }).eq('id', a.id)
    if (error) setError(humanError(error)); else { setMsg('Référence validée : elle fait maintenant partie du stock.'); reload() }
  }
  async function addLink(b) {
    const { error } = await supabase.from('article_links').insert({ article_id: a.id, linked_id: b.id, mode: 'suggestion', qty_ratio: 1 })
    if (error) setError(humanError(error)); else reload()
  }
  async function updLink(l, patch) {
    const { error } = await supabase.from('article_links').update(patch).eq('article_id', l.article_id).eq('linked_id', l.linked_id)
    if (error) setError(humanError(error)); else reload()
  }
  async function delLink(l) {
    await supabase.from('article_links').delete().eq('article_id', l.article_id).eq('linked_id', l.linked_id)
    reload()
  }
  async function archive() {
    if (!confirmT('Archiver cet article ? Il ne sera plus visible dans le stock.')) return
    await supabase.from('articles').update({ active: false }).eq('id', a.id)
    nav('/stock')
  }

  return (
    <div className="page narrow">
      <Link to="/stock" className="link">← Stock</Link>
      <h1>{isNew ? (f.is_kit ? <><KitIcon size={24} /> Nouveau kit</> : 'Nouvel article') : f.name_fr}</h1>
      <ErrorBox error={error} />
      {msg && <div className="info-box">{msg}</div>}
      {a?.pending && (
        <div className="warn-box">
          <strong>Nouvel article proposé par {personName(data.profiles[a.proposed_by])}.</strong> Vérifie et complète la fiche (référence, nom, catégorie, quantités…), puis valide-la pour l'intégrer définitivement au stock.
          <div className="actions left"><button className="btn primary" onClick={validatePending}>✓ Valider cette référence</button></div>
        </div>
      )}

      {ro && <div className="info-box">Consultation seulement : les modifications du stock sont réservées à la logistique.</div>}
      <fieldset className="ro-fieldset" disabled={ro}>
      <form onSubmit={save} className="card form">
        <div className="row2">
          <Field label="Référence" required><input value={f.reference} onChange={set('reference')} required /></Field>
          <Field label="Seuil d'alerte" hint="Alerte quand le stock disponible descend à ce niveau"><input type="number" min="0" value={f.alert_threshold} onChange={set('alert_threshold')} /></Field>
        </div>
        <Field label="Nom (FR)" required><input value={f.name_fr} onChange={set('name_fr')} required /></Field>
        <div className="row2">
          <Field label="Nom (EN)"><input value={f.name_en} onChange={set('name_en')} /></Field>
          <Field label="Nom (PT)"><input value={f.name_pt} onChange={set('name_pt')} /></Field>
        </div>
        <div className="row2">
          <Field label="Catégorie">
            <select value={f.category} onChange={set('category')}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v.fr}</option>)}</select>
          </Field>
          <Field label="Sous-catégorie">
            <SubcategorySelect category={f.category} value={f.subcategory} extra={subcats} onChange={(v) => setF((x) => ({ ...x, subcategory: v }))} />
          </Field>
        </div>
        {!a?.individualized && (
          <>
            <div className="state-inputs">
              <label>Bon<input type="number" min="0" value={f.qty_good} onChange={set('qty_good')} /></label>
              <label>Moyen<input type="number" min="0" value={f.qty_medium} onChange={set('qty_medium')} /></label>
              <label>Mauvais<input type="number" min="0" value={f.qty_bad} onChange={set('qty_bad')} /></label>
              <label>HS<input type="number" min="0" value={f.qty_hs} onChange={set('qty_hs')} /></label>
            </div>
            {!isNew && <Field label="Motif si tu changes les quantités"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex. : inventaire, casse, réassort…" /></Field>}
            {isStaff && data.stock.depots.length > 1 && <Field label="Dépôt concerné par le changement de quantité"><select value={adjDepot} onChange={(e) => setAdjDepot(e.target.value)}>{data.stock.depots.map((d) => <option key={d.id} value={d.is_default ? '' : d.id}>{d.name}</option>)}</select></Field>}
          </>
        )}
        <div className="dims-inputs">
          {DIMS.map(([k, label]) => (
            <label key={k}>{label}<input inputMode="decimal" value={f[k]} onChange={set(k)} /></label>
          ))}
        </div>
        <Field label="Superficie occupée au sol" hint={`Pour les articles empilables. Sans règle : longueur × largeur${f.length_cm && f.width_cm ? ` (${fmtM2(f.length_cm * f.width_cm / 10000)} par article)` : ''}.`} div>
          <div className="area-rule">
            <input type="number" min="1" placeholder="x" value={f.area_units} onChange={set('area_units')} /> article(s) =
            <input inputMode="decimal" placeholder="y" value={f.area_m2} onChange={set('area_m2')} /> m²
          </div>
        </Field>
        <div className="row2">
          <label className="check" title="Les articles réservables apparaissent dans le Planning du matériel (pas les consommables comme les ecocups)"><input type="checkbox" checked={!!f.reservable} onChange={(e) => setF({ ...f, reservable: e.target.checked })} /> 📅 Réservable (visible dans le Planning du matériel)</label>
          {f.is_kit && <label className="check"><input type="checkbox" checked={!!f.kit_animations} onChange={(e) => setF({ ...f, kit_animations: e.target.checked })} /> 🎉 Affecté aux Animations</label>}
        </div>
        {f.is_kit && (
          <Field label="Type de kit" hint="Sert de filtre dans l'onglet Animations. Choisis un type existant ou écris-en un nouveau.">
            <input list="kit-types" value={f.kit_type} onChange={set('kit_type')} placeholder="Ex. : Animation bar, Jeu, Photobooth…" />
            <datalist id="kit-types">{[...new Set(data.stock.list.map((x) => x.kit_type).filter(Boolean))].sort().map((t) => <option key={t} value={t} />)}</datalist>
          </Field>
        )}
        {isNew && f.is_kit && (
          <div className="kit-new">
            <h3><KitIcon /> Composition du kit</h3>
            <p className="muted small">Choisis les articles du kit, leur quantité et ce qui doit revenir au retour. Tout est enregistré avec le kit.</p>
            {newComps.map((c, i) => (
              <div key={c.id} className="comp-row">
                <span><strong>{articleName(c, 'fr')}</strong><br /><small className="muted">{c.reference} · {c.total} en stock</small></span>
                <label className="small">× <input className="tiny-input" type="number" min="1" value={c.qty} onChange={(e) => setNewComps(newComps.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /></label>
                <select value={c.return_mode} onChange={(e) => setNewComps(newComps.map((x, k) => (k === i ? { ...x, return_mode: e.target.value } : x)))}>{Object.entries(RETURN_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <button type="button" className="icon-btn" title="Retirer du kit" onClick={() => setNewComps(newComps.filter((_, k) => k !== i))}>🗑</button>
              </div>
            ))}
            <ArticleSearch stock={data.stock} filter={(b) => !b.is_kit && !b.individualized && !newComps.some((c) => c.id === b.id)} onPick={(b) => setNewComps([...newComps, { ...b, qty: 1, return_mode: 'doit' }])} placeholder="Ajouter un article au kit…" />
          </div>
        )}
        <Field label="Conditionnement / état / DLUO"><input value={f.conditioning} onChange={set('conditioning')} /></Field>
        <Field label="DLUO (date)"><input type="date" value={f.dluo} onChange={set('dluo')} /></Field>
        <Field label="Commentaire (visible par le client)"><textarea rows={2} value={f.comment} onChange={set('comment')} /></Field>
        <Field label="Instruction"><textarea rows={2} value={f.instruction} onChange={set('instruction')} /></Field>
        <div className="actions">
          {!isNew && <button type="button" className="btn ghost" onClick={archive}>Archiver</button>}
          <button className="btn primary" disabled={busy}>Enregistrer</button>
        </div>
      </form>

      {!isNew && (
        <>
          {a.is_kit && <KitCard a={a} stock={data.stock} staff={isStaff} onError={setError} reload={reload} />}
          {isStaff && data.stock.depots.length > 1 && <DepotCard a={a} stock={data.stock} onError={setError} reload={reload} />}
          <div className="card">
            <h3>Photos d'illustration</h3>
            <PhotoGrid photos={a.photos} onDelete={delPhoto} onCover={(p) => makeCover(p, a.photos)} />
            <label className="btn small">📷 Ajouter des photos<input type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos([...e.target.files])} /></label>
          </div>

          <div className="card">
            <h3>📎 Documents</h3>
            <p className="muted small">Le mode d'emploi est accessible au régisseur lors de la livraison et de l'installation.</p>
            {[['manual', "📘 Mode d'emploi"], ['template', '📐 Gabarits']].map(([k, label]) => (
              <div key={k} className="admin-row">
                <strong className="grow">{label}</strong>
                {a[`${k}_url`] ? (
                  <>
                    <a className="doc-link" href={a[`${k}_url`]} target="_blank" rel="noreferrer">Ouvrir<small data-no-translate>{a[`${k}_name`]}</small></a>
                    <button type="button" className="row-del" title="Retirer" onClick={() => removeDoc(k, a[`${k}_name`] || label)}>✕</button>
                  </>
                ) : <label className="btn small">+ Joindre un fichier<input type="file" hidden disabled={busy} onChange={(e) => attachDoc(k, e.target.files[0])} /></label>}
              </div>
            ))}
          </div>

          <div className="card">
            <h3>Références individualisées</h3>
            {!a.individualized ? (
              <>
                <p className="muted">Individualiser crée une référence par pièce (ex. {a.reference}-001), chacune avec son état et ses photos. Le client pourra choisir une référence précise.</p>
                <button className="btn" onClick={individualize}>Individualiser cet article</button>
              </>
            ) : (
              <>
                {a.units.map((u) => (
                  <div key={u.id} className="unit-edit">
                    <div className="unit-edit-head">
                      <strong>{unitCode(a, u)}</strong>
                      <select value={u.state} onChange={(e) => updateUnit(u, { state: e.target.value })}>{STATES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
                      <span className={u.in_stock ? 'tag ok' : 'tag'}>{u.in_stock ? 'En stock' : 'Sortie'}</span>
                      <button className="icon-btn" title="Retirer du stock" onClick={() => removeUnit(u)}>🗑</button>
                    </div>
                    <input className="small-input" defaultValue={u.comment} placeholder="Commentaire (rayure, pièce manquante…)" onBlur={(e) => e.target.value !== u.comment && updateUnit(u, { comment: e.target.value })} />
                    <PhotoGrid photos={u.photos} onDelete={delPhoto} small />
                    <label className="btn small ghost">📷 Photo<input type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos([...e.target.files], u)} /></label>
                  </div>
                ))}
                <button className="btn small" onClick={addUnit}>+ Ajouter une référence</button>
                <button className="btn small ghost danger" onClick={unindividualize} title="Revenir à des quantités globales par état">Retirer l'individualisation</button>
              </>
            )}
          </div>

          <div className="card">
            <h3>Articles associés</h3>
            <p className="muted small">Quand le client ajoute cet article à une demande : « Suggestion » lui propose les articles associés, « Automatique » les ajoute d'office (quantité × ratio).</p>
            {a.links.map((l) => {
              const b = data.stock.byId[l.linked_id]
              if (!b) return null
              return (
                <div key={l.linked_id} className="linked-row">
                  <Thumb photos={b.photos} size={36} />
                  <span className="grow">{articleName(b, 'fr')}<br /><small className="muted">{b.reference}</small></span>
                  <select value={l.mode} onChange={(e) => updLink(l, { mode: e.target.value })}>
                    <option value="suggestion">Suggestion</option>
                    <option value="auto">Automatique</option>
                  </select>
                  <label className="small">× <input className="tiny-input" type="number" min="0.1" step="0.1" defaultValue={l.qty_ratio} onBlur={(e) => +e.target.value > 0 && +e.target.value !== +l.qty_ratio && updLink(l, { qty_ratio: +e.target.value })} /></label>
                  <button className="icon-btn" title="Retirer" onClick={() => delLink(l)}>🗑</button>
                </div>
              )
            })}
            <ArticleSearch stock={data.stock} filter={(b) => b.id !== a.id && !a.links.some((l) => l.linked_id === b.id)} onPick={addLink} placeholder="Associer un article (ex. : rallonge)…" />
          </div>

          <div className="card">
            <h3>Historique des mouvements</h3>
            {data.movements.length === 0 ? <p className="muted">Aucun mouvement.</p> : (
              <div className="table-wrap">
                <table className="table small">
                  <thead><tr><th>Date</th><th>Type</th><th>Référence / état</th><th className="num">Qté</th><th>Demande</th><th>Par</th><th>Note</th></tr></thead>
                  <tbody>
                    {data.movements.map((m) => (
                      <tr key={m.id}>
                        <td>{fmtDateTime(m.created_at)}</td>
                        <td>{{ kit_montage: 'kit constitué', kit_demontage: 'kit déconditionné' }[m.kind] || m.kind.replace('_', ' ')}</td>
                        <td>{m.unit_id && data.stock.unitById[m.unit_id] ? unitCode(a, data.stock.unitById[m.unit_id]) + ' ' : ''}{m.state ? stateLabel(m.state) : ''}</td>
                        <td className="num">{m.qty > 0 ? '+' : ''}{m.qty}</td>
                        <td>{m.request_id ? <Link to={`/demandes/${m.request_id}`}>{m.requests?.title}</Link> : ''}</td>
                        <td>{personName(data.profiles[m.user_id])}</td>
                        <td>{m.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
      </fieldset>
    </div>
  )
}

// Kit : composants, constitution et déconditionnement
function KitCard({ a, stock, staff, onError, reload }) {
  const [count, setCount] = useState(1)
  const [depot, setDepot] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(fn, args) {
    setBusy(true); onError(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) onError(humanError(error)); else reload()
  }
  const addComp = (b) => supabase.from('kit_components').insert({ kit_id: a.id, article_id: b.id, qty: 1, return_mode: 'doit', position: a.components.length }).then(({ error }) => (error ? onError(humanError(error)) : reload()))
  const upd = (c, patch) => supabase.from('kit_components').update(patch).eq('kit_id', c.kit_id).eq('article_id', c.article_id).then(({ error }) => (error ? onError(humanError(error)) : reload()))
  const del = (c) => supabase.from('kit_components').delete().eq('kit_id', c.kit_id).eq('article_id', c.article_id).then(({ error }) => (error ? onError(humanError(error)) : reload()))
  const possible = a.components.length ? Math.min(...a.components.map((c) => { const b = stock.byId[c.article_id]; return b ? Math.floor(b.total / c.qty) : 0 })) : 0
  return (
    <div className="card">
      <h3><KitIcon /> Composition du kit</h3>
      <p className="muted small">Quantité de chaque article dans un kit, et ce qui doit revenir au retour (le contrôle du retour se fait article par article).</p>
      {a.components.map((c) => {
        const b = stock.byId[c.article_id]
        if (!b) return null
        return (
          <div key={c.article_id} className="comp-row">
            <span><strong>{articleName(b, 'fr')}</strong><br /><small className="muted">{b.reference} · {b.total} en stock</small></span>
            <label className="small">× <input className="tiny-input" type="number" min="1" defaultValue={c.qty} onBlur={(e) => +e.target.value > 0 && +e.target.value !== c.qty && upd(c, { qty: +e.target.value })} /></label>
            <select value={c.return_mode} onChange={(e) => upd(c, { return_mode: e.target.value })}>{Object.entries(RETURN_MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button type="button" className="icon-btn" title="Retirer du kit" onClick={() => del(c)}>🗑</button>
          </div>
        )
      })}
      <ArticleSearch stock={stock} filter={(b) => b.id !== a.id && !b.is_kit && !b.individualized && !a.components.some((c) => c.article_id === b.id)} onPick={addComp} placeholder="Ajouter un article au kit…" />
      {a.components.length > 0 && (
        <div className="kit-build">
          <p><b>{a.qty_good}</b> kit(s) constitué(s) en stock · composants disponibles pour <b>{possible}</b> kit(s) de plus.</p>
          <div className="actions left">
            <label className="small">Nombre de kits <input className="tiny-input" type="number" min="1" value={count} onChange={(e) => setCount(Math.max(1, +e.target.value || 1))} /></label>
            {staff && stock.depots.length > 1 && <select value={depot} onChange={(e) => setDepot(e.target.value)}>{stock.depots.map((d) => <option key={d.id} value={d.is_default ? '' : d.id}>{d.name}</option>)}</select>}
            <button type="button" className="btn primary" disabled={busy} onClick={() => confirmT('Constituer {n} kit(s) ? Les composants seront retirés du stock.', { n: count }) && run('build_kits', { p_kit: a.id, p_count: count, p_depot: depot || null })}>Constituer</button>
            <button type="button" className="btn" disabled={busy || a.qty_good < 1} onClick={() => confirmT('Déconditionner {n} kit(s) ? Les composants reviennent en stock.', { n: count }) && run('dismantle_kits', { p_kit: a.id, p_count: count, p_depot: depot || null })}>Déconditionner</button>
          </div>
          <p className="muted small">Pour corriger le nombre de kits constitués ou utilisés, modifie simplement les quantités de l'article ci-dessus.</p>
        </div>
      )}
    </div>
  )
}

// Répartition par dépôt et transferts
function DepotCard({ a, stock, onError, reload }) {
  const def = stock.depots.find((d) => d.is_default) || stock.depots[0]
  const [from, setFrom] = useState(def.id)
  const [to, setTo] = useState(stock.depots.find((d) => d.id !== def.id)?.id)
  const [qty, setQty] = useState(1)
  const [busy, setBusy] = useState(false)
  async function transfer(units) {
    setBusy(true); onError(null)
    const { error } = await supabase.rpc('transfer_stock', { p_article: a.id, p_from: from, p_to: to, p_qty: units ? null : qty, p_units: units || null })
    setBusy(false)
    if (error) onError(humanError(error)); else reload()
  }
  async function moveUnit(u, dest) {
    setBusy(true); onError(null)
    const { error } = await supabase.rpc('transfer_stock', { p_article: a.id, p_from: u.depot_id || def.id, p_to: dest, p_qty: null, p_units: [u.id] })
    setBusy(false)
    if (error) onError(humanError(error)); else reload()
  }
  return (
    <div className="card">
      <h3>🏭 Dépôts</h3>
      <div className="area-summary">
        {stock.depots.map((d) => <div key={d.id} className="area-tile"><b>{a.depots[d.id] || 0}</b><small>{d.name}</small></div>)}
      </div>
      {a.individualized ? (
        <>
          <p className="muted small">Change le dépôt d'une référence pour la transférer (le transfert est noté dans l'historique).</p>
          {a.units.filter((u) => u.in_stock).map((u) => (
            <div key={u.id} className="admin-row">
              <strong className="grow">{unitCode(a, u)}</strong>
              <select value={u.depot_id || def.id} disabled={busy} onChange={(e) => moveUnit(u, e.target.value)}>{stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            </div>
          ))}
        </>
      ) : (
        <div className="actions left">
          <span>Transférer</span>
          <input className="tiny-input" type="number" min="1" value={qty} onChange={(e) => setQty(Math.max(1, +e.target.value || 1))} />
          <span>de</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>{stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <span>vers</span>
          <select value={to} onChange={(e) => setTo(e.target.value)}>{stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <button type="button" className="btn primary" disabled={busy || from === to} onClick={() => transfer(null)}>⇄ Transférer</button>
        </div>
      )}
    </div>
  )
}

function PhotoGrid({ photos, onDelete, onCover, small }) {
  if (!photos.length) return <p className="muted small">Aucune photo.</p>
  return (
    <div className={'photo-grid' + (small ? ' small' : '')}>
      {photos.map((p, i) => (
        <div key={p.id} className="photo-item">
          <a href={p.url} target="_blank" rel="noreferrer"><Thumb photos={[p]} size={small ? 64 : 110} /></a>
          <div className="photo-actions">
            {onCover && i > 0 && <button type="button" className="link small" onClick={() => onCover(p)}>Principale</button>}
            <button type="button" className="link small" onClick={() => onDelete(p)}>Supprimer</button>
          </div>
        </div>
      ))}
    </div>
  )
}
