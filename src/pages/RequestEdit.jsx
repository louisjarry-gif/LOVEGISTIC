import { DeliveryIcon, PickupIcon, KeemiaIcon, WarehouseIcon } from '../components/Icons.jsx'
import { NamedSelect, useNamedList } from '../components/NamedList.jsx'
import { uploadFile } from '../lib/upload'
import { useEffect, useMemo, useState, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useStock, loadSites } from '../lib/data'
import { cart, useCart } from '../lib/cart'
import { articleName, toLocalInput, fromLocalInput, unitCode, STATUS, DEPOT_SLOTS, fmtDate } from '../lib/format'
import { Field, ErrorBox, Loading, Thumb, StatusBadge, Modal } from '../components/ui.jsx'
import { confirmT } from '../lib/i18n.jsx'
import SitePicker from '../components/SitePicker.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import DateTimePicker from '../components/DateTimePicker.jsx'
import UnitPicker from '../components/UnitPicker.jsx'
import ProposeArticle from '../components/ProposeArticle.jsx'
import { linkedFor } from '../lib/addArticle.js'
import { useAuth } from '../lib/auth.jsx'

const EMPTY = {
  title: '', kind: 'evenement', budget_id: null, group_id: null, presentation_url: '', presentation_name: '',
  period_mode: 'periode', has_delivery: true, has_pickup: true,
  delivery_site_id: null, delivery_at: '', delivery_installation: true, delivery_comment: '',
  pickup_site_id: null, pickup_at: '', pickup_uninstallation: true, pickup_comment: '', comments: '', depot_id: null,
}

export default function RequestEdit() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const fromId = params.get('from')
  const nav = useNavigate()
  const { data: stock, reload: reloadStock } = useStock()
  const { isStaff, isClientCom, profile } = useAuth()
  const canManageLists = ['client', 'client_com', 'chef_projet', 'admin'].includes(profile.role)
  const [budgets, reloadBudgets] = useNamedList('budgets')
  const [groups, reloadGroups] = useNamedList('groups')
  const [uploading, setUploading] = useState(false)
  const [picking, setPicking] = useState(null)
  const [proposing, setProposing] = useState(false)
  const [suggest, setSuggest] = useState([])
  const cartLines = useCart()
  const [sites, setSites] = useState(null)
  const [h, setH] = useState(EMPTY)
  const [lines, setLines] = useState(null)
  const [existing, setExisting] = useState(null)
  const [sameSite, setSameSite] = useState(true)
  const [conflicts, setConflicts] = useState([])
  const [usedBefore, setUsedBefore] = useState([]) // matériel sorti qui revient avant la livraison
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [short, setShort] = useState(null)

  const reloadSites = useCallback(() => loadSites().then(setSites), [])
  useEffect(() => { reloadSites() }, [reloadSites])

  // Chargement : demande existante, duplication ou panier
  useEffect(() => {
    (async () => {
      const src = id || fromId
      if (!src) { setLines(cart.get().map((l) => ({ ...l }))); return }
      const r = await q(supabase.from('requests').select('*, request_lines(*)').eq('id', src).single())
      const header = {}
      for (const k of Object.keys(EMPTY)) header[k] = r[k] ?? EMPTY[k]
      header.delivery_at = toLocalInput(r.delivery_at)
      header.pickup_at = toLocalInput(r.pickup_at)
      const ls = r.request_lines.filter((l) => !l.added_at_return).sort((a, b) => a.position - b.position)
        .map((l) => ({ article_id: l.article_id, unit_id: l.unit_id, qty_delivery: l.qty_delivery, qty_pickup: l.qty_pickup, comment: l.comment || '' }))
      if (id) { setExisting(r) } else {
        header.title = r.title + ' (copie)'
        header.delivery_at = ''; header.pickup_at = ''
        ls.forEach((l) => { l.unit_id = null })
      }
      setSameSite(!r.pickup_site_id || r.pickup_site_id === r.delivery_site_id)
      setH(header)
      setLines(mergeLines(ls))
    })().catch((e) => setError(e.message))
  }, [id, fromId])

  // Sans demande existante, les lignes suivent le panier
  useEffect(() => {
    if (!id && !fromId && lines) setLines(cartLines.map((l) => ({ ...l })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartLines])

  const set = (k, v) => setH((x) => ({ ...x, [k]: v }))
  const isRetrait = h.kind === 'retrait'
  // Livraison / Récupération / Mise à disposition au dépôt (exclusive)
  const toggle = (k, v) => setH((x) => {
    if (k === 'retrait') return v ? { ...x, kind: 'retrait', has_delivery: true, has_pickup: false } : { ...x, kind: 'evenement', has_delivery: true, has_pickup: true }
    if (x.kind === 'retrait') return { ...x, kind: 'evenement', has_delivery: k === 'has_delivery', has_pickup: k === 'has_pickup' }
    return { ...x, [k]: v }
  })
  async function attachPresentation(file) {
    if (!file) return
    setUploading(true); setError(null)
    try { const d = await uploadFile(file, `requests/${profile.id}`); setH((x) => ({ ...x, presentation_url: d.url, presentation_name: d.name })) }
    catch (e) { setError(humanError(e)) } finally { setUploading(false) }
  }
  const editingCart = !id && !fromId

  function updateLine(i, patch) {
    const next = lines.map((l, j) => (j === i ? { ...l, ...patch } : l))
    setLines(next)
    if (editingCart) syncCart(next)
  }
  function removeLine(i) {
    const next = lines.filter((_, j) => j !== i)
    setLines(next)
    if (editingCart) syncCart(next)
  }
  function addArticle(a) {
    if (a.individualized && a.units.length > 0) { setPicking(a); return }
    addLines(a, [{ unit_id: null, qty: 1 }])
  }
  // Ajoute les lignes choisies + articles associés automatiques ; garde les suggestions à proposer
  function addLines(a, picks) {
    const mk = (article_id, unit_id, qty) => ({ article_id, unit_id, qty_delivery: qty, qty_pickup: h.has_pickup ? qty : 0, comment: '' })
    const added = picks.map((p) => mk(a.id, p.unit_id, p.qty))
    const total = picks.reduce((n, p) => n + p.qty, 0)
    const { auto, suggest: sug } = linkedFor(stock, a, total)
    for (const x of auto) added.push(mk(x.article.id, null, x.qty))
    const next = mergeLines([...lines.filter((l) => !(l.unit_id && added.some((n) => n.unit_id === l.unit_id))), ...added])
    setLines(next)
    if (editingCart) syncCart(next)
    setSuggest(sug.filter((x) => !next.some((l) => l.article_id === x.article.id)))
  }
  async function proposed(id) {
    setProposing(false)
    const fresh = await reloadStock()
    const a = fresh?.byId?.[id]
    const next = mergeLines([...lines, { article_id: id, unit_id: null, qty_delivery: 1, qty_pickup: h.has_pickup ? 1 : 0, comment: '' }])
    setLines(next)
    if (editingCart) syncCart(next)
    if (!a) setError(null)
  }

  const payloadLines = useMemo(() => (lines || []).map((l) => ({
    ...l,
    qty_delivery: h.has_delivery ? +l.qty_delivery || 0 : 0,
    qty_pickup: h.has_pickup ? +l.qty_pickup || 0 : 0,
  })).filter((l) => l.qty_delivery > 0 || l.qty_pickup > 0), [lines, h.has_delivery, h.has_pickup])

  const header = useMemo(() => ({
    ...h,
    period_mode: h.has_delivery && h.has_pickup ? 'periode' : 'ponctuelle',
    delivery_installation: isRetrait ? false : h.delivery_installation,
    pickup_uninstallation: isRetrait ? false : h.pickup_uninstallation,
    delivery_at: h.has_delivery ? fromLocalInput(h.delivery_at) : null,
    pickup_at: h.has_pickup ? fromLocalInput(h.pickup_at) : null,
    delivery_site_id: h.has_delivery && !isRetrait ? h.delivery_site_id : null,
    pickup_site_id: h.has_pickup && !isRetrait ? (sameSite && h.has_delivery ? h.delivery_site_id : h.pickup_site_id) : null,
  }), [h, sameSite, isRetrait])

  // Vérification de disponibilité en direct
  useEffect(() => {
    if (!h.has_delivery || payloadLines.length === 0) { setConflicts([]); setUsedBefore([]); return }
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('check_availability', {
        p_lines: payloadLines, p_delivery_at: header.delivery_at, p_pickup_at: header.pickup_at,
        p_has_pickup: h.has_pickup, p_exclude: id || null,
      })
      if (!error) setConflicts(data || [])
      const n = await supabase.rpc('availability_notes', { p_lines: payloadLines, p_delivery_at: header.delivery_at, p_exclude: id || null })
      if (!n.error) setUsedBefore(n.data || [])
    }, 400)
    return () => clearTimeout(t)
  }, [payloadLines, header.delivery_at, header.pickup_at, h.has_delivery, h.has_pickup, id])

  function validate(submit) {
    if (!h.title.trim()) return 'Donne un nom à la demande (ex. : nom de l\'évènement).'
    if (!h.budget_id) return 'Choisis le budget de la demande.'
    if (!h.has_delivery && !h.has_pickup) return 'Coche « Livraison », « Récupération » ou « Mise à disposition au dépôt ».'
    if (payloadLines.length === 0) return 'Ajoute au moins un article.'
    if (isRetrait) {
      if (!header.delivery_at) return 'Indique la date et l\'heure de récupération au dépôt.'
      if (h.has_pickup && !header.pickup_at) return 'Indique la date et l\'heure du retour au dépôt.'
    } else {
      if (h.has_delivery && !header.delivery_site_id) return 'Choisis le site de livraison.'
      if (h.has_pickup && !header.pickup_site_id) return 'Choisis le site de récupération.'
      if (h.has_delivery && !header.delivery_at) return 'Indique la date et l\'heure de livraison.'
      if (h.has_pickup && !header.pickup_at) return 'Indique la date et l\'heure de récupération.'
    }
    if (header.delivery_at && header.pickup_at && header.pickup_at < header.delivery_at) return 'La récupération doit être après la livraison.'
    return null
  }

  // Articles manquants : réservations en conflit + nouveaux articles pas encore validés
  function shortages() {
    const out = []
    for (const c of conflicts) {
      const a = stock.byId[c.article_id]
      if (!a) continue
      const u = c.unit_id ? stock.unitById[c.unit_id] : null
      out.push({ article: a, unit: u, missing: c.unit_id ? 1 : Math.max(1, (c.requested || 0) - Math.max(0, c.available || 0)) })
    }
    for (const l of payloadLines) {
      const a = stock.byId[l.article_id]
      if (a?.pending && !out.some((x) => x.article.id === a.id)) out.push({ article: a, unit: null, missing: l.qty_delivery || l.qty_pickup, isNew: true })
    }
    return out
  }

  async function save(submit, opts = {}) {
    const v = validate(submit)
    if (v) { setError(v); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    const miss = h.has_delivery ? shortages() : []
    if (miss.length && !opts.force) { setShort({ submit, list: miss }); return }
    setBusy(true); setError(null)
    const { data, error } = await supabase.rpc('save_request', { p_id: id || null, p_header: header, p_lines: payloadLines, p_submit: submit })
    setBusy(false)
    if (error) { setShort(null); setError(humanError(error)); window.scrollTo({ top: 0, behavior: 'smooth' }); return }
    if (editingCart) cart.clear()
    if (opts.restock) {
      nav('/depot/nouvelle', { state: { restock: miss.filter((x) => !x.unit).map((x) => ({ article_id: x.article.id, qty: x.missing })), forTitle: h.title, forDate: h.delivery_at } })
    } else nav('/demandes/' + data)
  }

  function discard() {
    if (!confirmT('Supprimer cette demande ? Tout le matériel sélectionné sera retiré.')) return
    cart.clear()
    nav('/superbock')
  }

  if (!stock || !sites || !lines) return <div className="page"><ErrorBox error={error} /><Loading /></div>

  const conflictFor = (l) => conflicts.find((c) => c.article_id === l.article_id && (c.unit_id ? c.unit_id === l.unit_id : !l.unit_id))
  const ackWarning = existing && ['en_preparation', 'preparee'].includes(existing.status)
  const canReserve = !existing || existing.status === 'reservation'

  return (
    <div className="page narrow">
      <div className="page-head">
        <h1>{id ? 'Modifier la demande' : fromId ? 'Nouvelle demande (copie)' : 'Nouvelle demande'}</h1>
        {existing && <StatusBadge status={existing.status} />}
      </div>
      {ackWarning && (
        <div className="warn-box">
          ⚠️ Keemia a déjà {existing.status === 'preparee' ? 'préparé' : 'pris en compte'} cette demande. Si tu l'enregistres, elle repassera
          au statut « {STATUS.en_demande.label} » et Keemia devra refaire la préparation{existing.status === 'preparee' ? ' (le matériel préparé sera remis en stock)' : ''}.
        </div>
      )}
      <ErrorBox error={error} />

      <div className="card">
        <div className="row-title">
          <Field label="Nom de la demande / de l'évènement" required>
            <input value={h.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex. : Festival Woodstower 2027" />
          </Field>
          <Field label="Groupe (facultatif)" hint="Pour regrouper plusieurs demandes d'un même événement">
            <NamedSelect kind="groups" items={groups} value={h.group_id} onChange={(v) => set('group_id', v)} onCreated={reloadGroups} canCreate={canManageLists} emptyLabel="— Demande isolée —" />
          </Field>
        </div>
        <Field label="Budget" required>
          <NamedSelect kind="budgets" items={budgets} value={h.budget_id} onChange={(v) => set('budget_id', v)} onCreated={reloadBudgets} canCreate={canManageLists} emptyLabel="— Choisir un budget —" />
        </Field>
        <div className="toggle-row">
          <label className="check"><input type="checkbox" checked={!isRetrait && h.has_delivery} onChange={(e) => toggle('has_delivery', e.target.checked)} /> <DeliveryIcon /> Livraison</label>
          <label className="check"><input type="checkbox" checked={!isRetrait && h.has_pickup} onChange={(e) => toggle('has_pickup', e.target.checked)} /> <PickupIcon /> Récupération</label>
          <label className="check"><input type="checkbox" checked={isRetrait} onChange={(e) => toggle('retrait', e.target.checked)} /> <WarehouseIcon size={26} /> Mise à disposition au dépôt</label>
        </div>
        <p className="muted small">{isRetrait ? 'Le matériel est préparé au dépôt Keemia et récupéré sur place.' : h.has_delivery && h.has_pickup ? 'Le matériel est réservé entre la livraison et la récupération.' : 'Simple sortie ou entrée de stock, sans date de fin.'}</p>
      </div>

      {isRetrait && (
        <div className="card">
          <h3><WarehouseIcon size={26} /> Mise à disposition au dépôt Keemia</h3>
          {isStaff && stock?.depots.length > 1 && (
            <Field label="Dépôt" required>
              <select value={h.depot_id || stock.depots.find((d) => d.is_default)?.id || ''} onChange={(e) => set('depot_id', stock.depots.find((d) => d.id === e.target.value)?.is_default ? null : e.target.value)}>
                {stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}{d.address ? ` · ${d.address}` : ''}</option>)}
              </select>
            </Field>
          )}
          <Field label="Date et heure de récupération au dépôt" required hint="Créneaux : 9h30-12h30 et 14h-18h">
            <DateTimePicker slots={DEPOT_SLOTS} value={h.delivery_at} onChange={(v) => set('delivery_at', v)} />
          </Field>
          <label className="check"><input type="checkbox" checked={h.has_pickup} onChange={(e) => set('has_pickup', e.target.checked)} /> Le matériel sera rapporté au dépôt (contrôle au retour)</label>
          {h.has_pickup && (
            <Field label="Date et heure du retour au dépôt" required>
              <DateTimePicker slots={DEPOT_SLOTS} value={h.pickup_at} onChange={(v) => set('pickup_at', v)} />
            </Field>
          )}
          <Field label="Commentaire"><textarea rows={2} value={h.delivery_comment} onChange={(e) => set('delivery_comment', e.target.value)} placeholder="Ex. : nom de la personne qui vient récupérer, véhicule…" /></Field>
        </div>
      )}

      {h.has_delivery && !isRetrait && (
        <div className="card">
          <h3><DeliveryIcon /> Livraison</h3>
          <SitePicker sites={sites} value={h.delivery_site_id} onChange={(v) => set('delivery_site_id', v)} onSitesChanged={reloadSites} />
          <div className="row2">
            <Field label="Date et heure de livraison" required>
              <DateTimePicker value={h.delivery_at} onChange={(v) => set('delivery_at', v)} />
            </Field>
            <Field label="Installation">
              <select value={h.delivery_installation ? '1' : '0'} onChange={(e) => set('delivery_installation', e.target.value === '1')}>
                <option value="1">Oui, installation par Keemia</option>
                <option value="0">Non, le site s'en charge</option>
              </select>
            </Field>
          </div>
          <Field label="Commentaire livraison"><textarea rows={2} value={h.delivery_comment} onChange={(e) => set('delivery_comment', e.target.value)} /></Field>
        </div>
      )}

      {h.has_pickup && !isRetrait && (
        <div className="card">
          <h3><PickupIcon /> Récupération</h3>
          {h.has_delivery && <label className="check"><input type="checkbox" checked={sameSite} onChange={(e) => setSameSite(e.target.checked)} /> Même site que la livraison</label>}
          {(!sameSite || !h.has_delivery) && <SitePicker sites={sites} value={h.pickup_site_id} onChange={(v) => set('pickup_site_id', v)} onSitesChanged={reloadSites} />}
          <div className="row2">
            <Field label="Date et heure de récupération" required>
              <DateTimePicker value={h.pickup_at} onChange={(v) => set('pickup_at', v)} />
            </Field>
            <Field label="Désinstallation">
              <select value={h.pickup_uninstallation ? '1' : '0'} onChange={(e) => set('pickup_uninstallation', e.target.value === '1')}>
                <option value="1">Oui, désinstallation par Keemia</option>
                <option value="0">Non, le site s'en charge</option>
              </select>
            </Field>
          </div>
          <Field label="Commentaire récupération"><textarea rows={2} value={h.pickup_comment} onChange={(e) => set('pickup_comment', e.target.value)} /></Field>
        </div>
      )}

      <div className="card">
        <h3>Matériel</h3>
        {h.has_delivery && h.has_pickup && <p className="muted small">Indique ce qui sera livré et ce qui doit revenir (ex. : les consommables ne reviennent pas forcément).</p>}
        <div className="lines">
          {lines.length === 0 && <p className="muted">Aucun article. <Link to="/superbock">Parcourir le stock</Link> ou utilise la recherche ci-dessous.</p>}
          {lines.map((l, i) => {
            const a = stock.byId[l.article_id]
            if (!a) return null
            const u = l.unit_id ? stock.unitById[l.unit_id] : null
            const c = conflictFor(l)
            return (
              <div key={i} className={'line' + (c ? ' conflict' : '')}>
                <Thumb photos={u?.photos?.length ? u.photos : a.photos} size={48} />
                <div className="grow">
                  <strong>{articleName(a)}</strong>
                  <div className="muted small">{u ? unitCode(a, u) : a.individualized ? <>{a.reference} · <em>références choisies par la logistique</em></> : a.reference} · {a.total} en stock</div>
                  {a.pending && <span className="tag-warn">Nouvel article proposé, à valider par Keemia</span>}
                  {!c && usedBefore.filter((x) => x.article_id === l.article_id).map((x) => (
                    <div key={x.request_id} className="used-before small">↺ Utilisé avant : <Link to={`/demandes/${x.request_id}`} target="_blank">{x.title}</Link> du {fmtDate(x.delivery_at)} au {fmtDate(x.pickup_at)} ({x.qty}, retour prévu avant ta livraison)</div>
                  ))}
                  {c && (
                    <div className="conflict-msg">
                      {c.unit_id ? 'Cette référence est déjà prise ou indisponible sur la période.' : `Disponible sur la période : ${c.available} (demandé : ${c.requested}).`}
                      {c.conflicts?.length > 0 && <> Déjà réservé par : {c.conflicts.map((x, k) => (
                        <span key={k}><Link to={`/demandes/${x.request_id}`} target="_blank">{x.title}</Link> ({x.qty}) créée par {x.creator || x.creator_email}{k < c.conflicts.length - 1 ? ', ' : ''}</span>
                      ))}</>}
                    </div>
                  )}
                </div>
                <div className="qtys">
                  {h.has_delivery && <label>{isRetrait ? 'Retirer' : 'Livrer'}<input type="number" min="0" disabled={!!u} value={l.qty_delivery} onChange={(e) => updateLine(i, { qty_delivery: e.target.value })} /></label>}
                  {h.has_pickup && <label>{isRetrait ? 'Rapporter' : 'Récupérer'}<input type="number" min="0" disabled={!!u && h.has_delivery} value={l.qty_pickup} onChange={(e) => updateLine(i, { qty_pickup: e.target.value })} /></label>}
                </div>
                <button type="button" className="icon-btn" onClick={() => removeLine(i)} title="Retirer">🗑</button>
              </div>
            )
          })}
        </div>
        {suggest.length > 0 && (
          <div className="linked-box">
            <p className="small muted">Souvent pris avec :</p>
            {suggest.map((x) => (
              <div key={x.article.id} className="linked-row">
                <Thumb photos={x.article.photos} size={36} />
                <span className="grow">{articleName(x.article)}</span>
                <button type="button" className="btn small" onClick={() => { addLines(x.article, [{ unit_id: null, qty: x.qty }]); setSuggest((s) => s.filter((y) => y.article.id !== x.article.id)) }}>+ {x.qty}</button>
              </div>
            ))}
            <button type="button" className="link small" onClick={() => setSuggest([])}>Non merci</button>
          </div>
        )}
        <ArticleSearch stock={stock} onPick={addArticle} filter={(a) => (isClientCom ? a.is_kit && a.kit_animations : !a.pending || isStaff || a.proposed_by === profile.id)} placeholder={isClientCom ? 'Ajouter un kit Animations…' : undefined} />
        {!isClientCom && <button type="button" className="link small propose-link" onClick={() => setProposing(true)}>+ L'article n'existe pas dans le stock ? Proposer un nouvel article</button>}
      </div>
      {picking && <UnitPicker a={picking} taken={lines.filter((l) => l.unit_id).map((l) => l.unit_id)} onClose={() => setPicking(null)} onDone={(picks) => { addLines(picking, picks); setPicking(null) }} />}
      {short && (
        <Modal title="Stock insuffisant" onClose={() => setShort(null)}>
          <p>Il manque du matériel dans le stock pour cette demande :</p>
          <ul className="short-list">
            {short.list.map((x, i) => (
              <li key={i}><strong>{articleName(x.article)}</strong> <span className="muted small">{x.unit ? unitCode(x.article, x.unit) : x.article.reference}</span> · {x.isNew ? 'nouvel article à approvisionner' : x.unit ? 'référence déjà réservée' : <>manque {x.missing}</>}</li>
            ))}
          </ul>
          <p className="muted small">La demande sera quand même enregistrée. Keemia ne pourra la préparer qu'une fois le matériel disponible.</p>
          <div className="actions">
            <button className="btn" disabled={busy} onClick={() => save(short.submit, { force: true })}>Ignorer</button>
            <button className="btn primary" disabled={busy} onClick={() => save(short.submit, { force: true, restock: true })}>📥 Annoncer une livraison de réassort au dépôt</button>
          </div>
        </Modal>
      )}
      {proposing && <ProposeArticle onClose={() => setProposing(false)} onCreated={proposed} />}

      <div className="card">
        <Field label="Commentaires généraux"><textarea rows={3} value={h.comments} onChange={(e) => set('comments', e.target.value)} /></Field>
        <Field div label="Présentation (PDF)" hint="Ex. : visuel d'implantation de l'ensemble du matériel. Le régisseur y aura accès.">
          {h.presentation_url ? (
            <div className="doc-links">
              <a className="doc-link" href={h.presentation_url} target="_blank" rel="noreferrer">📎 Présentation<small data-no-translate>{h.presentation_name}</small></a>
              <button type="button" className="row-del" title="Retirer" onClick={() => setH((x) => ({ ...x, presentation_url: '', presentation_name: '' }))}>✕</button>
            </div>
          ) : <input type="file" accept="application/pdf,image/*" disabled={uploading} onChange={(e) => attachPresentation(e.target.files[0])} />}
          {uploading && <span className="muted small">Envoi en cours…</span>}
        </Field>
      </div>

      <div className="actions sticky-actions">
        <button className="btn ghost" onClick={() => nav(-1)} title="Le matériel reste dans ta sélection">Annuler</button>
        {editingCart && lines.length > 0 && <button className="btn danger ghost" onClick={discard}>🗑 Supprimer</button>}
        {canReserve && <button className="btn" disabled={busy} onClick={() => save(false)} title="Bloque le matériel sans envoyer la demande à Keemia">Enregistrer en pré-réservation</button>}
        <button className="btn primary" disabled={busy} onClick={() => save(true)}>{existing && existing.status !== 'reservation' ? 'Enregistrer les modifications' : 'Envoyer la demande à Keemia'}</button>
      </div>
    </div>
  )
}

function mergeLines(ls) {
  const out = []
  for (const l of ls) {
    const j = out.findIndex((o) => o.article_id === l.article_id && !o.unit_id && !l.unit_id)
    if (j >= 0) out[j] = { ...out[j], qty_delivery: +out[j].qty_delivery + +l.qty_delivery, qty_pickup: +out[j].qty_pickup + +l.qty_pickup }
    else out.push({ ...l })
  }
  return out
}

function syncCart(lines) {
  cart.set(lines)
}
