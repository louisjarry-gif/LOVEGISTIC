import { useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { loadStock, loadSites, loadProfiles } from '../lib/data'
import { useAuth } from '../lib/auth.jsx'
import { articleName, fmtDateTime, personName, unitCode, STATES, stateLabel, STATUS } from '../lib/format'
import { Loading, ErrorBox, StatusBadge, Thumb, Modal, StateDot } from '../components/ui.jsx'
import ArticleSearch from '../components/ArticleSearch.jsx'
import { DeliveryIcon, PickupIcon, RequestSteps } from '../components/Icons.jsx'

export default function RequestDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const { isStaff, profile } = useAuth()
  const [error, setError] = useState(null)
  const [modal, setModal] = useState(null)
  const [busy, setBusy] = useState(false)
  const { data, error: loadError, reload } = useAsync(async () => {
    const [r, events, stock, sites, profiles] = await Promise.all([
      q(supabase.from('requests').select('*, request_lines(*)').eq('id', id).single()),
      q(supabase.from('request_events').select('*').eq('request_id', id).order('created_at', { ascending: false })),
      loadStock(), loadSites(), loadProfiles(),
    ])
    r.request_lines.sort((a, b) => a.position - b.position)
    return { r, events, stock, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles }
  }, [id])

  if (!data) return <div className="page"><ErrorBox error={loadError} /><Loading /></div>
  const { r, events, stock, sites, profiles } = data

  async function setStatus(status, confirmMsg) {
    if (confirmMsg && !window.confirm(confirmMsg)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('set_request_status', { p_id: r.id, p_status: status, p_message: '' })
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }

  async function stepBack() {
    const label = STATUS[r.status]?.label
    if (!window.confirm(`Revenir à l'étape précédente ?\n\nLa demande quitte le statut « ${label} ». Si du stock avait été sorti ou réintégré à cette étape, il est remis comme avant.`)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('step_back_request', { p_id: r.id })
    setBusy(false)
    if (error) setError(humanError(error)); else reload()
  }
  async function remove() {
    if (!window.confirm(`⚠️ Supprimer définitivement la demande #${r.number} « ${r.title} » ?\n\nElle disparaîtra de l'historique et du planning, et le matériel réservé sera libéré. Cette action est irréversible.`)) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('delete_request', { p_id: r.id })
    setBusy(false)
    if (error) setError(humanError(error)); else nav('/demandes', { replace: true })
  }

  const editable = !['livree', 'recuperee', 'terminee', 'annulee'].includes(r.status)
  const canCancel = editable && (isStaff || profile.role === 'client' || r.created_by === profile.id)
  const canDelete = !['livree', 'recuperee'].includes(r.status) &&
    (isStaff || (r.created_by === profile.id && ['reservation', 'en_demande', 'annulee'].includes(r.status)))
  const ds = sites[r.delivery_site_id]
  const ps = sites[r.pickup_site_id]
  const change = r.modified_since_ack && r.last_change

  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1>#{r.number} · {r.title}</h1>
          <p className="muted">Créée par {personName(profiles[r.created_by])} le {fmtDateTime(r.created_at)} · {r.period_mode === 'periode' ? 'Période connue (réservation)' : 'Ponctuelle'}</p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <RequestSteps status={r.status} hasDelivery={r.has_delivery} />
      <ErrorBox error={error} />

      {/* Actions logistique */}
      {isStaff && (
        <div className="card action-card no-print">
          <h3>Logistique Keemia</h3>
          <div className="actions left">
            {r.status === 'en_demande' && <button className="btn primary" disabled={busy} onClick={() => setStatus('en_preparation')}>✓ Prendre en compte</button>}
            {r.status === 'en_preparation' && r.has_delivery && <button className="btn primary" onClick={() => setModal('prepare')}>📦 Valider la préparation</button>}
            {r.status === 'en_preparation' && !r.has_delivery && <button className="btn primary" disabled={busy} onClick={() => setStatus('recuperee', 'Confirmer la récupération sur site ?')}>📦 Marquer comme récupérée</button>}
            {r.status === 'preparee' && <button className="btn primary" disabled={busy} onClick={() => setStatus('livree', 'Confirmer la livraison ?')}>🚚 Marquer comme livrée</button>}
            {r.status === 'livree' && r.has_pickup && <button className="btn primary" disabled={busy} onClick={() => setStatus('recuperee', 'Confirmer la récupération sur site ?')}>📦 Marquer comme récupérée</button>}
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

      {change && (
        <div className="warn-box">
          <strong>Demande modifiée le {fmtDateTime(change.at)} par {personName(profiles[change.by])}</strong>
          <ChangeSummary change={change} stock={stock} sites={sites} r={r} />
        </div>
      )}

      <div className="grid2">
        {r.has_delivery && (
          <div className="card">
            <h3><DeliveryIcon /> Livraison</h3>
            <p><strong>{fmtDateTime(r.delivery_at)}</strong></p>
            <p>{r.delivery_installation ? '✓ Installation par Keemia' : 'Sans installation (le site s\'en charge)'}</p>
            <SiteBlock site={ds} />
            {r.delivery_comment && <p className="note">💬 {r.delivery_comment}</p>}
          </div>
        )}
        {r.has_pickup && (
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
          <thead><tr><th></th><th>Article</th>{r.has_delivery && <th className="num">Livré</th>}{r.has_pickup && <th className="num">À récupérer</th>}<th>Détail</th></tr></thead>
          <tbody>
            {r.request_lines.map((l) => {
              const a = stock.byId[l.article_id] || { name_fr: '?', reference: '?', photos: [] }
              const u = l.unit_id ? stock.unitById[l.unit_id] : null
              return (
                <tr key={l.id} className={l.added_at_return ? 'row-added' : ''}>
                  <td><Thumb photos={u?.photos?.length ? u.photos : a.photos} size={40} /></td>
                  <td><strong>{articleName(a)}</strong><div className="muted small">{u ? unitCode(a, u) : a.reference}</div>{l.comment && <div className="small">💬 {l.comment}</div>}</td>
                  {r.has_delivery && <td className="num">{l.qty_delivery}</td>}
                  {r.has_pickup && <td className="num">{l.qty_pickup}</td>}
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
        <Link className="btn ghost" to={`/demandes/nouvelle?from=${r.id}`}>Dupliquer</Link>
        {editable && (isStaff || profile.role === 'client' || r.created_by === profile.id) && (
          <>
            <Link className="btn primary" to={`/demandes/${r.id}/modifier`}>{r.status === 'reservation' ? 'Modifier / envoyer à Keemia' : 'Modifier'}</Link>
          </>
        )}
      </div>

      {(canCancel || canDelete) && (
        <div className="card danger-zone no-print">
          <h3>Annuler ou supprimer</h3>
          <p className="muted small">Annuler garde la demande dans l'historique (statut « Annulée »). Supprimer l'efface complètement. Dans les deux cas le matériel réservé est libéré.</p>
          <div className="actions left">
            {canCancel && <button className="btn danger" disabled={busy} onClick={() => setStatus('annulee', `⚠️ Annuler la demande #${r.number} « ${r.title} » ?\n\nLe matériel réservé sera libéré et Keemia sera prévenu.`)}>Annuler la demande</button>}
            {canDelete && <button className="btn danger" disabled={busy} onClick={remove}>🗑 Supprimer définitivement</button>}
          </div>
        </div>
      )}

      <div className="card">
        <h3>Historique</h3>
        <ul className="timeline">
          {events.map((e) => (
            <li key={e.id}>
              <small className="muted">{fmtDateTime(e.created_at)} · {personName(profiles[e.user_id])}</small>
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
    if (l.returned.units) back = l.returned.units.filter((u) => u.returned).map((u) => `${stock.unitById[u.id] ? unitCode(a, stock.unitById[u.id]) : '?'} (${stateLabel(u.state)})`).join(', ') || 'rien'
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
      <p className="muted">Indique ce qui part réellement. Le stock sera déduit à la validation.</p>
      <ErrorBox error={error} />
      {lines.map((l) => {
        const a = stock.byId[l.article_id]
        const al = alloc[l.id]
        const total = a.individualized ? al.units.length : (+al.bon || 0) + (+al.moyen || 0) + (+al.mauvais || 0)
        return (
          <div key={l.id} className={'prep-line' + (total !== l.qty_delivery ? ' conflict' : '')}>
            <div className="prep-head"><Thumb photos={a.photos} size={40} /><div className="grow"><strong>{articleName(a)}</strong><div className="muted small">{a.reference} · demandé : {l.qty_delivery} · sélectionné : {total}</div></div></div>
            {a.individualized ? (
              <div className="unit-pick">
                {a.units.filter((u) => (u.in_stock && u.state !== 'hs') || al.units.includes(u.id)).map((u) => (
                  <label key={u.id} className="check">
                    <input type="checkbox" checked={al.units.includes(u.id)} onChange={(e) => setAlloc({ ...alloc, [l.id]: { units: e.target.checked ? [...al.units, u.id] : al.units.filter((x) => x !== u.id) } })} />
                    {unitCode(a, u)} <StateDot state={u.state} />
                  </label>
                ))}
              </div>
            ) : (
              <div className="state-inputs">
                {[['bon', 'good'], ['moyen', 'medium'], ['mauvais', 'bad']].map(([k, sk]) => (
                  <label key={k}>{stateLabel(k)} <small className="muted">(stock {a.stock[sk]})</small>
                    <input type="number" min="0" max={a.stock[sk]} value={al[k]} onChange={(e) => setAlloc({ ...alloc, [l.id]: { ...al, [k]: e.target.value } })} />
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
    if (a.individualized) {
      const ids = l.prepared?.units || (l.unit_id ? [l.unit_id] : [])
      return { line_id: l.id, article_id: a.id, units: ids.map((id) => ({ id, returned: true, state: stock.unitById[id]?.state || 'bon' })), comment: '' }
    }
    return { line_id: l.id, article_id: a.id, bon: l.qty_pickup, moyen: 0, mauvais: 0, hs: 0, comment: '' }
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
      <p className="muted">Contrôle ligne par ligne ce qui est revenu et dans quel état. Seul ce qui est validé ici est réintégré au stock. Les écarts sont envoyés au client.</p>
      <ErrorBox error={error} />
      {rows.map((x, i) => {
        const a = stock.byId[x.article_id]
        const l = lines.find((y) => y.id === x.line_id)
        const planned = l ? l.qty_pickup : 0
        const back = a.individualized ? x.units.filter((u) => u.returned).length : (+x.bon || 0) + (+x.moyen || 0) + (+x.mauvais || 0) + (+x.hs || 0)
        const diff = back !== planned || (!a.individualized && (+x.moyen || +x.mauvais || +x.hs)) || x.extra
        return (
          <div key={i} className={'prep-line' + (diff ? ' diff' : '')}>
            <div className="prep-head">
              <Thumb photos={a.photos} size={40} />
              <div className="grow"><strong>{x.extra && '➕ '}{articleName(a)}</strong><div className="muted small">{a.reference} · prévu : {planned} · revenu : {back}</div></div>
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
      <ArticleSearch stock={stock} onPick={addExtra} placeholder="Ajouter une référence revenue en plus…" />
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>Valider le retour et réintégrer le stock</button>
      </div>
    </Modal>
  )
}
