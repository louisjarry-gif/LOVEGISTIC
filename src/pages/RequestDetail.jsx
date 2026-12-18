import { useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { loadStock, loadSites, loadProfiles } from '../lib/data'
import { useAuth } from '../lib/auth.jsx'
import { articleName, fmtDateTime, personName, unitCode, STATES, stateLabel, STATUS, RETURN_MODES, statusInfo, fmtDates } from '../lib/format'
import { Loading, ErrorBox, StatusBadge, Thumb, Modal, StateDot, PhotoGrid, Field } from '../components/ui.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import { DeliveryIcon, PickupIcon, RequestSteps, ParcelIcon, KeemiaIcon, KitIcon, DevisIcon, WarehouseIcon, AnimIcon } from '../components/Icons.jsx'
import { ArticleDocs } from '../components/ui.jsx'
import { StartDeliveryModal, ValidateDeliveryModal, AddPhotosButton, AssignmentCard, DeliveryProof, ReceptionModal, AssignPickupModal, PickupModal } from '../components/Delivery.jsx'
import { uploadPhoto } from '../lib/upload'
import { QUOTE_STATUS, fmtEur } from '../lib/format'
import { t, confirmT } from '../lib/i18n.jsx'

export default function RequestDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const { isStaff, isRegisseur, isAnimateur, isChef, profile, readOnly, canQuote } = useAuth()
  const [error, setError] = useState(null)
  const [modal, setModal] = useState(null)
  const [busy, setBusy] = useState(false)
  const { data, error: loadError, reload } = useAsync(async () => {
    const [r, events, stock, sites, profiles, assign, proof, quotes, transfers] = await Promise.all([
      q(supabase.from('requests').select('*, request_lines(*), budgets(name), request_groups(name)').eq('id', id).single()),
      q(supabase.from('request_events').select('*').eq('request_id', id).order('created_at', { ascending: false })),
      loadStock(), loadSites(), loadProfiles(),
      supabase.from('request_assignments').select('*').eq('request_id', id).maybeSingle().then((x) => x.data),
      supabase.rpc('delivery_proof', { p_id: id }).then((x) => x.data),
      supabase.from('quotes').select('*').eq('request_id', id).order('version', { ascending: false }).then((x) => x.data || []),
      supabase.rpc('requests_needing_transfer').then((x) => (x.data || []).filter((t) => t.request_id === id)),
    ])
    r.request_lines.sort((a, b) => a.position - b.position)
    const animType = r.animation_type_id ? await supabase.from('animation_types').select('*').eq('id', r.animation_type_id).maybeSingle().then((x) => x.data) : null
    return { r, events, stock, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles, assign, proof, quotes, transfers, animType }
  }, [id])

  if (!data) return <div className="page"><ErrorBox error={loadError} /><Loading /></div>
  const { r, events, stock, sites, profiles, assign, proof, quotes, transfers, animType } = data
  const multiDepot = stock.depots.length > 1
  const defDepot = stock.depots.find((d) => d.is_default) || stock.depots[0]
  const reqDepot = stock.depots.find((d) => d.id === r.depot_id) || defDepot
  const depotLocked = (r.kind !== 'depot' && ['preparee', 'en_livraison', 'livree', 'recuperee', 'terminee', 'annulee'].includes(r.status)) || (r.kind === 'depot' && ['terminee', 'annulee'].includes(r.status))
  const canDepot = multiDepot && !depotLocked && !readOnly && !isRegisseur && (isStaff || (['client', 'chef_projet'].includes(profile.role) || r.created_by === profile.id) && (isDepot || isRetrait))
  const depotSplit = (a) => stock.depots.map((d) => (a.depots?.[d.id] ? `${d.name} ${a.depots[d.id]}` : null)).filter(Boolean).join(' · ') || '—'
  async function changeDepot(v) {
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('set_request_depot', { p_id: r.id, p_depot: v === defDepot?.id ? null : v })
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }
  const isDepot = r.kind === 'depot'
  const isRetrait = r.kind === 'retrait'
  const activeQuotes = quotes.filter((x) => !['remplacee', 'refusee'].includes(x.status))
  const manuals = [...new Map(r.request_lines.map((l) => stock.byId[l.article_id]).filter((a) => a?.manual_url).map((a) => [a.id, a])).values()]
  const myDelivery = isRegisseur && assign?.regisseur_id === profile.id
  const myPickup = isRegisseur && assign?.pickup_regisseur_id === profile.id
  const pickupWithin24h = assign?.pickup_done_at && Date.now() - new Date(assign.pickup_done_at).getTime() < 864e5
  const isAnim = r.kind === 'animation'
  const canAnimCP = isAnim && (isStaff || isChef)
  const myAnim = isAnim && r.animateur_id === profile.id
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })
  const animStarted = isAnim && r.animation_dates?.[0] && today > r.animation_dates[0]
  const animateurs = Object.values(profiles).filter((p) => p.role === 'animateur' && p.active)
  async function rpc(fn, args, confirmMsg) {
    if (confirmMsg && !confirmT(confirmMsg)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }
  const within24h = assign?.delivered_at && Date.now() - new Date(assign.delivered_at).getTime() < 864e5

  // Matériel pas encore disponible au dépôt (bloque la préparation)
  const missing = (isStaff && !isDepot && r.has_delivery && ['en_demande', 'en_preparation'].includes(r.status))
    ? r.request_lines.filter((l) => l.qty_delivery > 0 && !l.added_at_return).map((l) => {
      const a = stock.byId[l.article_id]
      if (!a) return null
      if (a.pending) return { a, text: 'nouvel article à valider' }
      if (l.unit_id) { const u = stock.unitById[l.unit_id]; return u && !u.in_stock ? { a, text: unitCode(a, u) + ' : déjà sortie' } : null }
      const avail = a.individualized ? a.units.filter((u) => u.in_stock && u.state !== 'hs').length : a.total
      return avail < l.qty_delivery ? { a, text: `${avail} / ${l.qty_delivery}` } : null
    }).filter(Boolean)
    : []

  async function setStatus(status, confirmMsg) {
    if (confirmMsg && !confirmT(confirmMsg)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('set_request_status', { p_id: r.id, p_status: status, p_message: '' })
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }

  async function stepBack() {
    const label = statusInfo(r.status, r.kind).label
    if (!confirmT("Revenir à l'étape précédente ?\n\nLa demande quitte le statut « {label} ». Si du stock avait été sorti ou réintégré à cette étape, il est remis comme avant.", { label: t(label) })) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('step_back_request', { p_id: r.id })
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }
  async function remove() {
    if (!confirmT("⚠️ Supprimer définitivement la demande « {title} » ?\n\nElle disparaîtra de l'historique et du planning, et le matériel réservé sera libéré. Cette action est irréversible.", { n: r.number, title: r.title })) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('delete_request', { p_id: r.id })
    setBusy(false)
    if (error) setError(humanError(error)); else nav('/demandes', { replace: true })
  }

  const editable = !isRegisseur && !readOnly && !['en_livraison', 'livree', 'recuperee', 'terminee', 'annulee'].includes(r.status) && !animStarted
  const canCancel = editable && !(isDepot && r.status !== 'en_livraison') && (isStaff || ['client', 'chef_projet'].includes(profile.role) || r.created_by === profile.id || (isAnim && profile.role === 'client_com'))
  const canDelete = !isRegisseur && !readOnly && !['livree', 'recuperee'].includes(r.status) && !(isDepot && r.status === 'terminee') &&
    (isStaff || (r.created_by === profile.id && ['reservation', 'en_demande', 'annulee'].includes(r.status)))
  const hasDeclared = r.request_lines.some((l) => l.declared)
  const ds = sites[r.delivery_site_id]
  const ps = sites[r.pickup_site_id]
  const change = r.modified_since_ack && r.last_change

  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1>{r.title}</h1>
          <p className="muted">Créée par {personName(profiles[r.created_by])} le {fmtDateTime(r.created_at)} · {isAnim ? 'Animation' : isDepot ? 'Livraison au dépôt Keemia' : isRetrait ? 'Mise à disposition au dépôt' : r.period_mode === 'periode' ? 'Evénement périodique' : 'Ponctuelle'}{r.request_groups?.name && <> · 🎪 <span data-no-translate>{r.request_groups.name}</span></>}{r.budgets?.name && <> · 💶 Budget <span data-no-translate>{r.budgets.name}</span></>}</p>
        </div>
        <StatusBadge status={r.status} kind={r.kind} />
      </div>
      <RequestSteps status={r.status} hasDelivery={r.has_delivery} kind={r.kind} />
      <ErrorBox error={error} />

      {multiDepot && isStaff && (
        <div className="card depot-card no-print">
          <strong>🏭 Dépôt {isDepot ? 'de réception' : isRetrait ? 'de mise à disposition' : 'de préparation'} :</strong>{' '}
          {canDepot
            ? <select value={reqDepot?.id} disabled={busy} onChange={(e) => changeDepot(e.target.value)}>{stock.depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            : <b>{reqDepot?.name}</b>}
          {reqDepot?.address && <span className="muted small"> · {reqDepot.address}</span>}
        </div>
      )}
      {isStaff && transfers.length > 0 && (
        <div className="warn-box no-print">
          <strong>⇄ Cette demande puise dans un autre dépôt que {reqDepot?.name}.</strong> Transfère le matériel avant la préparation (fiche article, carte « Dépôts ») :
          <ul>{transfers.map((t) => { const a = stock.byId[t.article_id]; return a ? <li key={t.article_id}><Link to={`/stock/${a.id}`}>{articleName(a)}</Link> <span className="muted small">{a.reference}</span> · demandé {t.needed}, à {reqDepot?.name} : {t.at_depot} ({depotSplit(a)})</li> : null })}</ul>
        </div>
      )}

      {missing.length > 0 && (
        <div className="warn-box no-print">
          <strong>⏳ Matériel pas encore réapprovisionné</strong> (la préparation est bloquée tant qu'il manque) :
          <ul>{missing.map((m, i) => <li key={i}>{articleName(m.a)} <span className="muted small">{m.a.reference}</span> · {m.text}</li>)}</ul>
        </div>
      )}

      {/* Actions logistique */}
      {myDelivery && (
        <div className="card action-card no-print">
          <h3>Ma livraison</h3>
          <div className="actions left">
            {r.status === 'en_livraison' && <button className="btn primary big" onClick={() => setModal('deliver')}>✍️ Valider la livraison (signature)</button>}
            {r.status === 'livree' && within24h && (
              <>
                <AddPhotosButton r={r} onDone={reload} />
                <button className="btn ghost" disabled={busy} onClick={stepBack}>↩ Revenir en arrière (corriger la validation)</button>
                <span className="muted small">Modifiable pendant 24 h après la validation.</span>
              </>
            )}
          </div>
        </div>
      )}

      {myPickup && (
        <div className="card action-card no-print">
          <h3>Ma récupération</h3>
          <div className="actions left">
            {r.status === 'livree' && <button className="btn primary big" onClick={() => setModal('pickup')}>📦 Valider la récupération (quantités)</button>}
            {r.status === 'recuperee' && pickupWithin24h && (
              <>
                <PickupPhotosButton r={r} onDone={reload} />
                <button className="btn ghost" disabled={busy} onClick={stepBack}>↩ Revenir en arrière (corriger les quantités)</button>
                <span className="muted small">Modifiable pendant 24 h après la validation.</span>
              </>
            )}
          </div>
        </div>
      )}

      {myAnim && (
        <div className="card action-card no-print">
          <h3><AnimIcon size={22} /> Mon animation</h3>
          {r.status === 'en_preparation' && <p className="muted">La logistique prépare le matériel. Tu seras prévenu(e) quand il sera prêt au dépôt.</p>}
          {r.status === 'preparee' && <p>Le matériel est prêt au dépôt. Vérifie que tu as bien reçu <strong>tout le matériel listé ci-dessous</strong>, puis confirme.</p>}
          {r.status === 'livree' && <p>Après l'animation, indique le matériel qu'il te reste (réutilisable et consommables) et remplis le compte rendu.</p>}
          {r.status === 'recuperee' && <p className="muted">Retour déclaré : la logistique va le vérifier.</p>}
          <div className="actions left">
            {r.status === 'preparee' && <button className="btn primary big" disabled={busy} onClick={() => rpc('confirm_animation_receipt', { p_id: r.id, p_note: '' }, "Confirmer que tu as bien reçu tout le matériel listé ?")}>✅ J'ai bien reçu tout le matériel</button>}
            {r.status === 'livree' && <button className="btn primary big" onClick={() => setModal('declare')}>📝 Déclarer le matériel restant et le compte rendu</button>}
          </div>
        </div>
      )}

      {canAnimCP && (
        <div className="card action-card no-print">
          <h3>Chef de projet Keemia</h3>
          {r.status === 'en_demande' && <p className="muted small">Valide la prise en compte : l'animation compte alors dans le quota et la logistique est prévenue pour la préparation. Pense à rattacher le devis.</p>}
          <div className="actions left">
            {r.status === 'en_demande' && <button className="btn primary" disabled={busy} onClick={() => setStatus('en_preparation')}>✓ Valider la prise en compte</button>}
            {!['recuperee', 'terminee', 'annulee'].includes(r.status) && (
              <label className="inline-field">Animateur / animatrice :{' '}
                <select value={r.animateur_id || ''} disabled={busy || r.status === 'livree'} onChange={(e) => rpc('assign_animateur', { p_id: r.id, p_animateur: e.target.value || null })}>
                  <option value="">— À affecter —</option>
                  {animateurs.map((p) => <option key={p.id} value={p.id}>{personName(p)}</option>)}
                </select>
              </label>
            )}
            {animateurs.length === 0 && <span className="muted small">Aucun compte « Animateur » : invite-en un depuis l'Admin.</span>}
            {isChef && !isStaff && r.status === 'en_preparation' && <button className="btn ghost" disabled={busy} onClick={stepBack}>↩ Revenir à l'étape précédente</button>}
          </div>
          {['en_preparation', 'preparee'].includes(r.status) && !r.animateur_id && <div className="warn-box small">Aucun animateur affecté : il faut en choisir un avant la remise du matériel.</div>}
        </div>
      )}

      {isStaff && isDepot && (
        <div className="card action-card no-print">
          <h3>Logistique Keemia</h3>
          <div className="actions left">
            {r.status === 'en_livraison' && <button className="btn primary" onClick={() => setModal('receive')}><ParcelIcon size={16} /> Réceptionner au dépôt</button>}
            {r.status === 'terminee' && <span className="muted">Réceptionnée et intégrée au stock.</span>}
            {r.status === 'terminee' && <button className="btn ghost" disabled={busy} onClick={stepBack}>↩ Revenir à l'étape précédente</button>}
          </div>
        </div>
      )}

      {isStaff && !isDepot && (
        <div className="card action-card no-print">
          <h3>Logistique Keemia</h3>
          <div className="actions left">
            {r.status === 'en_demande' && !isAnim && <button className="btn primary" disabled={busy} onClick={() => setStatus('en_preparation')}>✓ Prendre en compte</button>}
            {r.status === 'en_demande' && isAnim && <span className="muted">En attente de validation par le chef de projet.</span>}
            {r.status === 'en_preparation' && r.has_delivery && <button className="btn primary" disabled={missing.length > 0} title={missing.length ? 'Matériel pas encore réapprovisionné' : ''} onClick={() => setModal('prepare')}>📦 Valider la préparation</button>}
            {r.status === 'en_preparation' && !r.has_delivery && <button className="btn primary" disabled={busy} onClick={() => setStatus('recuperee', 'Confirmer la récupération sur site ?')}>📦 Marquer comme récupérée</button>}
            {r.status === 'preparee' && isAnim && <button className="btn primary" disabled={busy || !r.animateur_id} title={r.animateur_id ? '' : "Affecte d'abord un animateur"} onClick={() => rpc('confirm_animation_receipt', { p_id: r.id, p_note: '' }, "Confirmer la remise de tout le matériel à l'animateur ?")}>🤝 Matériel remis à l'animateur</button>}
            {r.status === 'livree' && isAnim && <button className="btn" onClick={() => setModal('declare')}>📝 Déclarer le retour à la place de l'animateur</button>}
            {r.status === 'preparee' && !isRetrait && !isAnim && <button className="btn primary" disabled={busy} onClick={() => setModal('start')}>🚚 Lancer la livraison (régisseur + véhicule)</button>}
            {r.status === 'preparee' && isRetrait && <button className="btn keemia" disabled={busy} onClick={() => r.has_pickup ? setStatus('livree', 'Le client a récupéré le matériel au dépôt ?') : setStatus('terminee', 'Le client a récupéré le matériel au dépôt ? La demande sera clôturée.')}><KeemiaIcon size={16} /> Récupéré par le client</button>}
            {r.status === 'en_livraison' && <button className="btn primary" onClick={() => setModal('deliver')}>✍️ Valider la livraison</button>}
            {r.status === 'livree' && assign && <AddPhotosButton r={r} onDone={reload} />}
            {r.status === 'livree' && r.has_pickup && isRetrait && <button className="btn primary" disabled={busy} onClick={() => setStatus('recuperee', 'Le matériel a été rapporté au dépôt ?')}>📦 Matériel rapporté au dépôt</button>}
            {r.status === 'livree' && r.has_pickup && r.kind === 'evenement' && <button className="btn" onClick={() => setModal('assignPickup')}>👷 {assign?.pickup_regisseur_id ? 'Changer le régisseur de la récupération' : 'Confier la récupération à un régisseur'}</button>}
            {r.status === 'livree' && r.has_pickup && r.kind === 'evenement' && <button className="btn primary" onClick={() => setModal('pickup')}>📦 Valider la récupération (quantités)</button>}
            {r.status === 'livree' && !r.has_pickup && <button className="btn primary" disabled={busy} onClick={() => setStatus('terminee', 'Clôturer cette demande (pas de retour prévu) ?')}>✓ Clôturer</button>}
            {r.status === 'recuperee' && <button className="btn primary" onClick={() => setModal('return')}>🔍 Contrôler le retour</button>}
            {r.status === 'reservation' && <span className="muted">Pré-réservation : pas encore envoyée par SuperBock.</span>}
            {['terminee', 'annulee'].includes(r.status) && <span className="muted">Aucune action à faire.</span>}
            {!['reservation', 'en_demande'].includes(r.status) && (
              <button className="btn ghost" disabled={busy} onClick={stepBack} title="En cas d'erreur ou de modification">↩ Revenir à l'étape précédente</button>
            )}
          </div>
        </div>
      )}

      {isStaff && !isDepot && r.status === 'preparee' && activeQuotes.length === 0 && (
        <div className="warn-box no-print">
          <strong>💶 Aucun devis rattaché à cette demande.</strong> {isRetrait ? 'Avant la mise à disposition' : 'Avant la mise en livraison'}, pense à créer le devis.
          <div className="actions left"><Link className="btn small" to={`/devis/nouveau?demande=${r.id}`}>+ Créer un devis</Link></div>
        </div>
      )}

      {(isStaff || myDelivery) && <AssignmentCard a={assign} profiles={profiles} />}
      <DeliveryProof proof={proof} />

      {change && (
        <div className="warn-box">
          <strong>Demande modifiée le {fmtDateTime(change.at)} par {personName(profiles[change.by])}</strong>
          <ChangeSummary change={change} stock={stock} sites={sites} r={r} />
        </div>
      )}

      {isDepot && (
        <div className="card">
          <h3><KeemiaIcon /> Livraison au dépôt Keemia</h3>
          <p>Arrivée prévue : <strong>{fmtDateTime(r.delivery_at)}</strong></p>
        </div>
      )}
      {isRetrait && (
        <div className="card">
          <h3><WarehouseIcon size={26} /> Mise à disposition au dépôt Keemia</h3>
          <p>Récupération au dépôt : <strong>{fmtDateTime(r.delivery_at)}</strong></p>
          {r.has_pickup ? <p>Retour au dépôt : <strong>{fmtDateTime(r.pickup_at)}</strong> (contrôle au retour)</p> : <p className="muted">Pas de retour prévu.</p>}
          {r.delivery_comment && <p className="note">💬 {r.delivery_comment}</p>}
        </div>
      )}
      {(r.presentation_url || manuals.length > 0) && (
        <div className="card">
          {r.presentation_url && (
            <>
              <h3>📎 Présentation</h3>
              <div className="doc-links"><a className="doc-link" href={r.presentation_url} target="_blank" rel="noreferrer">📎 Ouvrir la présentation<small data-no-translate>{r.presentation_name}</small></a></div>
            </>
          )}
          {manuals.length > 0 && (
            <>
              <h3>📘 Articles disposant d'un mode d'emploi</h3>
              <div className="manual-list">
                {manuals.map((a) => (
                  <div key={a.id} className="manual-row">
                    <Thumb photos={a.photos} size={40} />
                    <span className="grow"><strong>{articleName(a)}</strong> <span className="muted small">{a.reference}</span></span>
                    <ArticleDocs a={a} />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {isAnim && (
        <div className="card anim-card">
          <h3><AnimIcon size={24} /> Animation{animType && <> : <span data-no-translate>{animType.name}</span></>}</h3>
          <p>📅 {(r.animation_dates || []).length > 1 ? 'Dates' : 'Date'} : <strong data-no-translate>{fmtDates(r.animation_dates)}</strong></p>
          <p className="muted small">Le matériel réutilisable est réservé de la veille au lendemain{(r.animation_dates || []).length > 1 ? ' (dates enchaînées)' : ''}. Remise en main propre au dépôt.</p>
          <p>🎤 Animateur / animatrice : <strong>{r.animateur_id ? personName(profiles[r.animateur_id]) : 'à affecter'}</strong>{r.received_at && <span className="muted small"> · matériel reçu le {fmtDateTime(r.received_at)}</span>}</p>
          <SiteBlock site={ds} />
        </div>
      )}
      {isAnim && r.animation_report && (r.animation_report.comment || r.animation_report.photos?.length > 0 || r.animation_report.participants) && (
        <div className="card">
          <h3>📝 Compte rendu de l'animation</h3>
          {r.animation_report.participants && <p>👥 Participants : <strong>{r.animation_report.participants}</strong></p>}
          {r.animation_report.comment && <p className="pre">{r.animation_report.comment}</p>}
          <PhotoGrid urls={r.animation_report.photos} />
        </div>
      )}
      <div className="grid2">
        {!isDepot && !isRetrait && !isAnim && r.has_delivery && (
          <div className="card">
            <h3><DeliveryIcon /> Livraison</h3>
            <p><strong>{fmtDateTime(r.delivery_at)}</strong></p>
            <p>{r.delivery_installation ? '✓ Installation par Keemia' : 'Sans installation (le site s\'en charge)'}</p>
            <SiteBlock site={ds} />
            {r.delivery_comment && <p className="note">💬 {r.delivery_comment}</p>}
          </div>
        )}
        {!isDepot && !isRetrait && !isAnim && r.has_pickup && (
          <div className="card">
            <h3><PickupIcon /> Récupération</h3>
            <p><strong>{fmtDateTime(r.pickup_at)}</strong></p>
            <p>{r.pickup_uninstallation ? '✓ Désinstallation par Keemia' : 'Sans désinstallation (le site s\'en charge)'}</p>
            <SiteBlock site={ps} />
            {r.pickup_comment && <p className="note">💬 {r.pickup_comment}</p>}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Matériel</h3>
        <table className="table">
          <thead><tr><th></th><th>Article</th>{isStaff && multiDepot && !isDepot && <th>Dépôts</th>}{r.has_delivery && <th className="num">{isAnim ? 'Remis' : isDepot ? 'Annoncé' : isRetrait ? 'Retiré' : 'Livré'}</th>}{r.has_pickup && <th className="num">{isAnim ? 'À rendre' : isRetrait ? 'À rapporter' : 'À récupérer'}</th>}{hasDeclared && <th className="num">{isAnim ? 'Restant déclaré' : 'Récupéré'}</th>}<th>Détail</th></tr></thead>
          <tbody>
            {r.request_lines.map((l) => {
              const a = stock.byId[l.article_id] || { name_fr: '?', reference: '?', photos: [] }
              const u = l.unit_id ? stock.unitById[l.unit_id] : null
              return (
                <tr key={l.id} className={l.added_at_return ? 'row-added' : ''}>
                  <td><Thumb photos={u?.photos?.length ? u.photos : a.photos} size={40} /></td>
                  <td>{a.pending && isStaff && <Link className="btn small warn float-right" to={`/stock/${a.id}`}>À valider</Link>}{l.anim_role && <span className={'anim-role ' + l.anim_role}>{ANIM_ROLES[l.anim_role]}</span>}<strong>{a.is_kit && <KitIcon />} {articleName(a)}</strong><div className="muted small">{u ? unitCode(a, u) : a.individualized && !isDepot ? <>{a.reference} · <em>au choix de la logistique</em></> : a.reference}</div>{a.pending && <div><span className="tag-warn">Nouvel article à valider</span></div>}{l.comment && <div className="small">💬 {l.comment}</div>}</td>
                  {isStaff && multiDepot && !isDepot && <td className="small">{u ? (stock.depots.find((d) => d.id === u.depot_id) || defDepot)?.name : depotSplit(a)}</td>}
                  {r.has_delivery && <td className="num">{l.qty_delivery}{l.qty_requested != null && l.qty_requested !== l.qty_delivery && <div className="muted small nowrap" title="Quantité ajustée par la logistique à la préparation">demandé : {l.qty_requested}</div>}</td>}
                  {r.has_pickup && <td className="num">{l.qty_pickup}</td>}
                  {hasDeclared && <td className="num">{declaredText(l, a, stock)}</td>}
                  <td className="small"><LineDetail l={l} a={a} stock={stock} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {r.comments && <div className="card"><h3>Commentaires</h3><p className="pre">{r.comments}</p></div>}

      <div className="actions no-print">
        <button className="btn ghost" onClick={() => window.print()}>🖨 Imprimer / PDF</button>
        {!isDepot && !isRegisseur && !readOnly && <Link className="btn ghost" to={isAnim ? `/animations/demande?from=${r.id}` : `/demandes/nouvelle?from=${r.id}`}>Dupliquer</Link>}
        {editable && (isStaff || ['client', 'chef_projet'].includes(profile.role) || r.created_by === profile.id || (isAnim && profile.role === 'client_com')) && (
          <>
            <Link className="btn primary" to={isAnim ? `/animations/demande/${r.id}` : isDepot ? `/depot/${r.id}/modifier` : `/demandes/${r.id}/modifier`}>{r.status === 'reservation' ? 'Modifier / envoyer à Keemia' : 'Modifier'}</Link>
          </>
        )}
      </div>

      {(canCancel || canDelete) && (
        <div className="card danger-zone no-print">
          <h3>Annuler ou supprimer</h3>
          <p className="muted small">Annuler garde la demande dans l'historique (statut « Annulée »). Supprimer l'efface complètement. Dans les deux cas le matériel réservé est libéré.</p>
          <div className="actions left">
            {canCancel && <button className="btn danger" disabled={busy} onClick={() => setStatus('annulee', t('⚠️ Annuler la demande « {title} » ?\n\nLe matériel réservé sera libéré et Keemia sera prévenu.', { n: r.number, title: r.title }))}>Annuler la demande</button>}
            {canDelete && <button className="btn danger" disabled={busy} onClick={remove}>🗑 Supprimer définitivement</button>}
          </div>
        </div>
      )}

      {!isRegisseur && !isAnimateur && !isDepot && (canQuote || quotes.length > 0) && (
        <div className="card no-print">
          <h3><DevisIcon size={24} /> Devis</h3>
          {quotes.length === 0 && <p className="muted small">Aucun devis pour cette demande.</p>}
          <div className="list">
            {quotes.map((qq) => (
              <Link key={qq.id} to={`/devis/${qq.id}`} className="quote-row">
                <span>Version {qq.version}</span>
                <span className="status" style={{ background: QUOTE_STATUS[qq.status].color }}>{QUOTE_STATUS[qq.status].label}</span>
                <strong>{fmtEur(qq.total_ht)} HT</strong>
              </Link>
            ))}
          </div>
          {canQuote && <div className="actions left"><Link className="btn" to={`/devis/nouveau?demande=${r.id}`}>+ Créer un devis</Link></div>}
        </div>
      )}

      <div className="card">
        <h3>Historique</h3>
        <ul className="timeline">
          {events.map((e) => (
            <li key={e.id}>
              <small className="muted">{fmtDateTime(e.created_at)} · {e.user_id ? personName(profiles[e.user_id]) : 'Keemia'}</small>
              <div>{e.message}</div>
              {e.kind === 'retour' && e.data?.ecarts?.length > 0 && (
                <ul className="small">
                  {e.data.ecarts.map((x, i) => (
                    <li key={i}>{x.added ? '➕ Non prévu : ' : ''}{x.name} ({x.reference}) : prévu {x.planned}, revenu {x.returned}
                      {STATES.filter((s) => s.key !== 'bon' && +x.detail?.[s.key] > 0).map((s) => ` · ${x.detail[s.key]} ${s.label.toLowerCase()}`).join('')}
                      {x.detail?.units?.filter((u) => u.returned && u.state !== 'bon').map((u) => ` · ${stock.unitById[u.id] ? unitCode(stock.byId[x.detail.article_id] || { reference: x.reference }, stock.unitById[u.id]) : ''} ${stateLabel(u.state)}`).join('')}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>

      {modal === 'prepare' && <PrepareModal r={r} stock={stock} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'start' && <StartDeliveryModal r={r} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'deliver' && <ValidateDeliveryModal r={r} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'receive' && <ReceptionModal r={r} stock={stock} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'pickup' && <PickupModal r={r} stock={stock} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'assignPickup' && <AssignPickupModal r={r} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'declare' && <DeclareModal r={r} stock={stock} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      {modal === 'return' && <ReturnModal r={r} stock={stock} onClose={() => setModal(null)} onDone={() => { setModal(null); reload() }} />}
      <button className="link no-print" onClick={() => nav(-1)}>← Retour</button>
    </div>
  )
}

function SiteBlock({ site }) {
  if (!site) return <p className="muted">Site non renseigné</p>
  const addr = `${site.address} ${site.postal_code || ''} ${site.city || ''}`.trim()
  return (
    <div className="site-summary">
      <div>
        <strong>{site.name}</strong><br />
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer">{addr}</a><br />
        👤 {site.contact_name} · 📞 <a href={`tel:${site.phone}`}>{site.phone}</a>{site.email && <> · ✉️ <a href={`mailto:${site.email}`}>{site.email}</a></>}<br />
        🕒 {site.hours}{site.comments && <><br />💬 {site.comments}</>}
      </div>
    </div>
  )
}

function LineDetail({ l, a, stock }) {
  const parts = []
  if (l.prepared) {
    if (l.prepared.units) parts.push('Préparé : ' + l.prepared.units.map((id) => stock.unitById[id] ? unitCode(a, stock.unitById[id]) : '?').join(', '))
    else parts.push('Préparé : ' + STATES.filter((s) => l.prepared[s.key] > 0).map((s) => `${l.prepared[s.key]} ${s.label.toLowerCase()}`).join(', '))
  }
  if (l.returned) {
    let back
    if (a.is_kit) {
      const comps = Object.entries(l.returned.components || {}).map(([id, c]) => { const n = STATES.reduce((s, st) => s + (+c[st.key] || 0), 0); return n ? `${n} ${articleName(stock.byId[id]) || '?'}` : null }).filter(Boolean)
      back = `${+l.returned.kits || 0} kit(s) complet(s)` + (comps.length ? ` + pièces : ${comps.join(', ')}` : '')
    } else if (l.returned.units) back = l.returned.units.filter((u) => u.returned).map((u) => `${stock.unitById[u.id] ? unitCode(a, stock.unitById[u.id]) : '?'} (${stateLabel(u.state)})`).join(', ') || 'rien'
    else back = STATES.filter((s) => +l.returned[s.key] > 0).map((s) => `${l.returned[s.key]} ${s.label.toLowerCase()}`).join(', ') || 'rien'
    parts.push((l.added_at_return ? '➕ Non prévu, revenu : ' : 'Revenu : ') + back)
  }
  return parts.map((p, i) => <div key={i}>{p}</div>)
}

function ChangeSummary({ change, stock, sites, r }) {
  const items = []
  const oh = change.old_header || {}
  const fmt = (d) => (d ? fmtDateTime(d) : '—')
  if (oh.delivery_at !== undefined && new Date(oh.delivery_at || 0).getTime() !== new Date(r.delivery_at || 0).getTime()) items.push(`Livraison : ${fmt(oh.delivery_at)} → ${fmt(r.delivery_at)}`)
  if (oh.pickup_at !== undefined && new Date(oh.pickup_at || 0).getTime() !== new Date(r.pickup_at || 0).getTime()) items.push(`Récupération : ${fmt(oh.pickup_at)} → ${fmt(r.pickup_at)}`)
  if (oh.delivery_site_id !== undefined && oh.delivery_site_id !== r.delivery_site_id) items.push(`Site de livraison : ${sites[oh.delivery_site_id]?.name || '—'} → ${sites[r.delivery_site_id]?.name || '—'}`)
  if (oh.pickup_site_id !== undefined && oh.pickup_site_id !== r.pickup_site_id) items.push(`Site de récupération : ${sites[oh.pickup_site_id]?.name || '—'} → ${sites[r.pickup_site_id]?.name || '—'}`)
  if (oh.delivery_installation !== undefined && oh.delivery_installation !== r.delivery_installation) items.push(`Installation : ${r.delivery_installation ? 'ajoutée' : 'retirée'}`)
  if (oh.pickup_uninstallation !== undefined && oh.pickup_uninstallation !== r.pickup_uninstallation) items.push(`Désinstallation : ${r.pickup_uninstallation ? 'ajoutée' : 'retirée'}`)
  for (const d of change.lines || []) {
    const a = stock.byId[d.article_id]
    const u = d.unit_id ? stock.unitById[d.unit_id] : null
    const name = a ? `${articleName(a)}${u ? ' ' + unitCode(a, u) : ''}` : '?'
    if (d.old_delivery === 0 && d.old_pickup === 0) items.push(`➕ ${name} : ${d.new_delivery} à livrer, ${d.new_pickup} à récupérer`)
    else if (d.new_delivery === 0 && d.new_pickup === 0) items.push(`➖ ${name} retiré`)
    else items.push(`✏️ ${name} : livraison ${d.old_delivery} → ${d.new_delivery}, récupération ${d.old_pickup} → ${d.new_pickup}`)
  }
  if (items.length === 0) return <p className="small">Informations générales modifiées.</p>
  return <ul className="small">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
}

function PrepareModal({ r, stock, onClose, onDone }) {
  const lines = r.request_lines.filter((l) => l.qty_delivery > 0)
  const [alloc, setAlloc] = useState(() => Object.fromEntries(lines.map((l) => {
    const a = stock.byId[l.article_id]
    if (a.individualized) {
      if (l.unit_id) return [l.id, { units: [l.unit_id] }]
      const avail = a.units.filter((u) => u.in_stock && u.state !== 'hs').sort((x, y) => STATES.findIndex((s) => s.key === x.state) - STATES.findIndex((s) => s.key === y.state))
      return [l.id, { units: avail.slice(0, l.qty_delivery).map((u) => u.id) }]
    }
    let rest = l.qty_delivery
    const take = (n) => { const t = Math.min(n, rest); rest -= t; return t }
    return [l.id, { bon: take(a.stock.good), moyen: take(a.stock.medium), mauvais: take(a.stock.bad) }]
  })))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true); setError(null)
    const p = lines.map((l) => ({ line_id: l.id, ...alloc[l.id] }))
    const { error } = await supabase.rpc('validate_preparation', { p_id: r.id, p_alloc: p })
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }

  return (
    <Modal title="Valider la préparation" onClose={onClose} wide>
      <p className="muted">Indique ce qui part réellement, même si c'est plus ou moins que la quantité demandée. Le stock sera déduit à la validation et la demande gardera la quantité demandée à côté de la quantité préparée.</p>
      <ErrorBox error={error} />
      {lines.map((l) => {
        const a = stock.byId[l.article_id]
        const al = alloc[l.id]
        const total = a.individualized ? al.units.length : (+al.bon || 0) + (+al.moyen || 0) + (+al.mauvais || 0)
        return (
          <div key={l.id} className={'prep-line' + (total !== l.qty_delivery ? ' adjusted' : '')}>
            <div className="prep-head"><Thumb photos={a.photos} size={40} /><div className="grow"><strong>{articleName(a)}</strong><div className="muted small">{a.reference} · demandé : <b>{l.qty_delivery}</b> · préparé : <b>{total}</b>{total !== l.qty_delivery && <span className="tag-warn">{total > l.qty_delivery ? `+${total - l.qty_delivery}` : total - l.qty_delivery} par rapport à la demande</span>}{stock.depots.length > 1 && <> · 🏭 {stock.depots.map((d) => (a.depots?.[d.id] ? `${d.name} ${a.depots[d.id]}` : null)).filter(Boolean).join(' · ')}</>}</div>{a.pending && <div className="warn-box small">Nouvel article proposé par le client : valide-le et indique le stock avant de préparer.</div>}</div>{a.pending && <Link className="btn small warn" to={`/stock/${a.id}`}>À valider</Link>}</div>
            {a.individualized ? (
              <div className="unit-pick">
                {a.units.filter((u) => (u.in_stock && u.state !== 'hs') || al.units.includes(u.id)).map((u) => (
                  <label key={u.id} className="check">
                    <input type="checkbox" checked={al.units.includes(u.id)} onChange={(e) => setAlloc({ ...alloc, [l.id]: { units: e.target.checked ? [...al.units, u.id] : al.units.filter((x) => x !== u.id) } })} />
                    {unitCode(a, u)} <StateDot state={u.state} />{stock.depots.length > 1 && u.depot_id && <small className="muted"> {stock.depots.find((d) => d.id === u.depot_id)?.name}</small>}
                  </label>
                ))}
              </div>
            ) : (
              <div className="state-inputs">
                {[['bon', 'good'], ['moyen', 'medium'], ['mauvais', 'bad']].map(([k, sk]) => (
                  <label key={k}>{stateLabel(k)} <small className="muted">(stock {a.stock[sk]})</small>
                    <input type="number" min="0" value={al[k]} onChange={(e) => setAlloc({ ...alloc, [l.id]: { ...al, [k]: e.target.value } })} />
                  </label>
                ))}
              </div>
            )}
          </div>
        )
      })}
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>Valider la préparation et déduire le stock</button>
      </div>
    </Modal>
  )
}

function ReturnModal({ r, stock, onClose, onDone }) {
  const lines = r.request_lines.filter((l) => l.qty_pickup > 0 || l.qty_delivery > 0)
  const [rows, setRows] = useState(() => lines.map((l) => {
    const a = stock.byId[l.article_id]
    if (a.is_kit) {
      const dc = l.declared?.components
      return { line_id: l.id, article_id: a.id, kits: 0, comment: '', components: Object.fromEntries(a.components.map((c) => [c.article_id, { bon: dc ? (+dc[c.article_id] || 0) : c.return_mode === 'doit' ? l.qty_pickup * c.qty : 0, moyen: 0, mauvais: 0, hs: 0 }])) }
    }
    if (a.individualized) {
      const ids = l.prepared?.units || (l.unit_id ? [l.unit_id] : [])
      return { line_id: l.id, article_id: a.id, units: ids.map((id) => ({ id, returned: true, state: stock.unitById[id]?.state || 'bon' })), comment: '' }
    }
    return { line_id: l.id, article_id: a.id, bon: l.declared?.qty ?? l.qty_pickup, moyen: 0, mauvais: 0, hs: 0, comment: '' }
  }))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const upd = (i, patch) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  function addExtra(a) {
    if (a.individualized) setRows([...rows, { article_id: a.id, units: [], comment: '', extra: true }])
    else setRows([...rows, { article_id: a.id, bon: 1, moyen: 0, mauvais: 0, hs: 0, comment: '', extra: true }])
  }

  async function submit() {
    setBusy(true); setError(null)
    const payload = rows.map(({ extra, ...x }) => x)
    const { error } = await supabase.rpc('validate_return', { p_id: r.id, p_returns: payload })
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }

  return (
    <Modal title="Contrôle du retour" onClose={onClose} wide>
      {r.request_lines.some((l) => l.declared) && <p className="note small">Les quantités sont pré-remplies avec ce qui a été déclaré sur le terrain ({r.kind === 'animation' ? "par l'animateur" : 'par le régisseur'}). Recompte et corrige si besoin.</p>}
      <p className="muted">Contrôle ligne par ligne ce qui est revenu et dans quel état. Seul ce qui est validé ici est réintégré au stock. Les écarts sont envoyés au client.</p>
      <ErrorBox error={error} />
      {rows.map((x, i) => {
        const a = stock.byId[x.article_id]
        const l = lines.find((y) => y.id === x.line_id)
        const planned = l ? l.qty_pickup : 0
        if (a.is_kit) return <KitReturn key={i} x={x} a={a} planned={planned} stock={stock} onChange={(patch) => upd(i, patch)} />
        const back = a.individualized ? x.units.filter((u) => u.returned).length : (+x.bon || 0) + (+x.moyen || 0) + (+x.mauvais || 0) + (+x.hs || 0)
        const diff = back !== planned || (!a.individualized && (+x.moyen || +x.mauvais || +x.hs)) || x.extra
        return (
          <div key={i} className={'prep-line' + (diff ? ' diff' : '')}>
            <div className="prep-head">
              <Thumb photos={a.photos} size={40} />
              <div className="grow"><strong>{x.extra && '➕ '}{articleName(a)}</strong><div className="muted small">{a.reference} · prévu : {planned}{l?.declared && <> · déclaré sur le terrain : <b>{l.declared.qty}</b></>} · revenu : {back}</div></div>
              {x.extra && <button className="icon-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>🗑</button>}
            </div>
            {a.individualized ? (
              <div className="unit-pick">
                {x.units.map((u, k) => (
                  <div key={u.id} className="unit-return">
                    <label className="check"><input type="checkbox" checked={u.returned} onChange={(e) => upd(i, { units: x.units.map((v, m) => (m === k ? { ...v, returned: e.target.checked } : v)) })} /> {stock.unitById[u.id] ? unitCode(a, stock.unitById[u.id]) : '?'}</label>
                    <select value={u.state} onChange={(e) => upd(i, { units: x.units.map((v, m) => (m === k ? { ...v, state: e.target.value } : v)) })}>
                      {STATES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </div>
                ))}
                {x.extra && (
                  <select value="" onChange={(e) => e.target.value && upd(i, { units: [...x.units, { id: e.target.value, returned: true, state: 'bon' }] })}>
                    <option value="">+ Ajouter une référence revenue…</option>
                    {a.units.filter((u) => !u.in_stock && !x.units.some((v) => v.id === u.id)).map((u) => <option key={u.id} value={u.id}>{unitCode(a, u)}</option>)}
                  </select>
                )}
              </div>
            ) : (
              <div className="state-inputs">
                {STATES.map((s) => (
                  <label key={s.key} style={{ color: s.color }}>{s.label}
                    <input type="number" min="0" value={x[s.key]} onChange={(e) => upd(i, { [s.key]: e.target.value })} />
                  </label>
                ))}
              </div>
            )}
            <input className="small-input" placeholder="Commentaire (casse, manque…)" value={x.comment} onChange={(e) => upd(i, { comment: e.target.value })} />
          </div>
        )
      })}
      <h4>Matériel revenu non prévu</h4>
      <ArticleSearch stock={stock} onPick={addExtra} filter={(a) => !a.is_kit} placeholder="Ajouter une référence revenue en plus…" />
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>Valider le retour et réintégrer le stock</button>
      </div>
    </Modal>
  )
}

// Retour d'un kit : kits revenus complets, puis contrôle pièce par pièce selon la règle de retour de chaque composant
function KitReturn({ x, a, planned, stock, onChange }) {
  const kits = Math.min(+x.kits || 0, planned)
  const setComp = (id, k, v) => onChange({ components: { ...x.components, [id]: { ...x.components[id], [k]: v } } })
  return (
    <div className="prep-line">
      <div className="prep-head">
        <Thumb photos={a.photos} size={40} />
        <div className="grow"><strong><KitIcon /> {articleName(a)}</strong><div className="muted small">{a.reference} · kits sortis : {planned}</div></div>
        <label className="small">Kits revenus complets <input className="tiny-input" type="number" min="0" max={planned} value={x.kits} onChange={(e) => onChange({ kits: e.target.value })} /></label>
      </div>
      <p className="muted small">{planned === 0 ? 'Consommables restants (ils retournent dans le stock de chaque article) :' : `Pièces revenues des ${planned - kits} kit(s) incomplet(s) (elles retournent dans le stock de chaque article) :`}</p>
      {a.components.map((c) => {
        const b = stock.byId[c.article_id]
        if (!b) return null
        const v = x.components[c.article_id] || {}
        const got = STATES.reduce((s, st) => s + (+v[st.key] || 0), 0)
        const expected = (planned - kits) * c.qty
        const short = c.return_mode === 'doit' && got < expected
        return (
          <div key={c.article_id} className={'kit-comp' + (short ? ' diff' : '')}>
            <div className="small"><strong>{articleName(b)}</strong> <span className="muted">{b.reference} · {RETURN_MODES[c.return_mode]}{c.return_mode !== 'non' && ` · attendu ${c.return_mode === 'doit' ? '' : "jusqu'à "}${expected}`}</span></div>
            <div className="state-inputs">
              {STATES.map((st) => (
                <label key={st.key} style={{ color: st.color }}>{st.label}
                  <input type="number" min="0" value={v[st.key] ?? 0} onChange={(e) => setComp(c.article_id, st.key, e.target.value)} />
                </label>
              ))}
            </div>
          </div>
        )
      })}
      <input className="small-input" placeholder="Commentaire" value={x.comment} onChange={(e) => onChange({ comment: e.target.value })} />
    </div>
  )
}

const ANIM_ROLES = { materiel: 'Matériel réutilisable', kit: 'Kit consommables', supplementaire: 'Sur demande' }

function declaredText(l, a, stock) {
  if (!l.declared) return ''
  if (l.declared.components) return Object.entries(l.declared.components).filter(([, n]) => +n > 0).map(([id, n]) => `${n} ${articleName(stock.byId[id]) || '?'}`).join(', ') || '0'
  return l.declared.qty ?? ''
}

// Photos ajoutées après la récupération (24 h pour le régisseur)
function PickupPhotosButton({ r, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function add(list) {
    setBusy(true); setError(null)
    try {
      const urls = []
      for (const f of list) urls.push(await uploadPhoto(f, `pickups/${r.id}`))
      const { error } = await supabase.rpc('add_pickup_photos', { p_id: r.id, p_photos: urls })
      if (error) throw error
      onDone()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  return (
    <>
      <label className="btn">{busy ? 'Envoi…' : '📷 Ajouter des photos'}<input type="file" accept="image/*" multiple hidden onChange={(e) => add([...e.target.files])} /></label>
      <ErrorBox error={error} />
    </>
  )
}

// Fin d'animation : matériel restant (réutilisable et consommables) + compte rendu facultatif
function DeclareModal({ r, stock, onClose, onDone }) {
  const lines = r.request_lines.filter((l) => l.qty_delivery > 0)
  const [vals, setVals] = useState(() => Object.fromEntries(lines.map((l) => {
    const a = stock.byId[l.article_id]
    if (a?.is_kit) return [l.id, { components: Object.fromEntries(a.components.map((c) => [c.article_id, 0])) }]
    return [l.id, { qty: l.qty_pickup }]
  })))
  const [comment, setComment] = useState(r.animation_report?.comment || '')
  const [participants, setParticipants] = useState(r.animation_report?.participants || '')
  const [files, setFiles] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true); setError(null)
    try {
      const urls = [...(r.animation_report?.photos || [])]
      for (const f of files) urls.push(await uploadPhoto(f, `animations/${r.id}`))
      const p_lines = lines.map((l) => {
        const v = vals[l.id]
        return v.components ? { line_id: l.id, components: Object.fromEntries(Object.entries(v.components).map(([k, n]) => [k, Math.max(0, +n || 0)])) } : { line_id: l.id, qty: Math.max(0, +v.qty || 0) }
      })
      const { error } = await supabase.rpc('declare_animation_return', { p_id: r.id, p_lines, p_report: { comment, participants, photos: urls } })
      if (error) throw error
      onDone()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal title="Fin d'animation : matériel restant" onClose={onClose} wide>
      <p className="muted small">Indique ce qu'il te reste après l'animation. Le matériel réutilisable doit normalement revenir en entier. Pour les kits, compte les consommables restants : ils retourneront dans le stock pour constituer de nouveaux kits. La logistique vérifiera tout au dépôt.</p>
      <ErrorBox error={error} />
      {lines.map((l) => {
        const a = stock.byId[l.article_id] || { name_fr: '?', reference: '?', photos: [], components: [] }
        const v = vals[l.id]
        if (v.components) return (
          <div key={l.id} className="prep-line">
            <div className="prep-head"><Thumb photos={a.photos} size={40} /><div className="grow"><strong><KitIcon /> {articleName(a)}</strong><div className="muted small">{a.reference} · {l.qty_delivery} kit(s) reçu(s) · consommables restants :</div></div></div>
            {a.components.map((c) => {
              const b = stock.byId[c.article_id]
              return (
                <div key={c.article_id} className="decl-comp">
                  <div className="small grow"><strong>{articleName(b)}</strong> <span className="muted">{b?.reference} · reçu : {l.qty_delivery * c.qty}</span></div>
                  <label className="small">Restant <input className="tiny-input" type="number" min="0" value={v.components[c.article_id]} onChange={(e) => setVals({ ...vals, [l.id]: { components: { ...v.components, [c.article_id]: e.target.value } } })} /></label>
                </div>
              )
            })}
          </div>
        )
        return (
          <div key={l.id} className={'prep-line' + ((+v.qty || 0) !== l.qty_pickup ? ' diff' : '')}>
            <div className="prep-head">
              <Thumb photos={a.photos} size={40} />
              <div className="grow"><strong>{articleName(a)}</strong><div className="muted small">{a.reference} · reçu : {l.qty_delivery}{l.qty_pickup > 0 && <> · à rendre : <b>{l.qty_pickup}</b></>}</div></div>
              <label className="small">Restant <input className="tiny-input" type="number" min="0" value={v.qty} onChange={(e) => setVals({ ...vals, [l.id]: { qty: e.target.value } })} /></label>
            </div>
          </div>
        )
      })}
      <h4>📝 Compte rendu (facultatif)</h4>
      <Field label="Nombre de participants"><input type="number" min="0" value={participants} onChange={(e) => setParticipants(e.target.value)} /></Field>
      <Field label="Commentaire"><textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Déroulé, ambiance, remarques…" /></Field>
      <label className="btn small">📷 Photos · {files.length + (r.animation_report?.photos?.length || 0)}<input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles([...files, ...e.target.files])} /></label>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Envoi…' : '✓ Envoyer le retour à la logistique'}</button>
      </div>
    </Modal>
  )
}
