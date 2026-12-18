import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { uploadPhoto, uploadBlob } from '../lib/upload'
import { articleName, fmtDateTime, personName, STATES, stateLabel } from '../lib/format'
import { Modal, Field, ErrorBox, Thumb, PhotoGrid } from './ui.jsx'
import SignaturePad from './SignaturePad.jsx'

// Logistique : lancer la livraison (régisseur + véhicule obligatoires)
export function StartDeliveryModal({ r, onClose, onDone }) {
  const [regs, setRegs] = useState(null)
  const [vehicles, setVehicles] = useState([])
  const [reg, setReg] = useState('')
  const [veh, setVeh] = useState('')
  const [plate, setPlate] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([
      q(supabase.from('profiles').select('*').eq('role', 'regisseur').eq('active', true).order('last_name')),
      q(supabase.from('vehicles').select('*').eq('active', true).order('name')),
    ]).then(([p, v]) => { setRegs(p); setVehicles(v) }).catch((e) => setError(e.message))
  }, [])

  async function submit() {
    if (!reg) return setError('Choisis un régisseur.')
    if (!veh || (veh === 'autre' && !plate.trim())) return setError('Choisis un véhicule ou saisis une immatriculation.')
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('start_delivery', { p_id: r.id, p_regisseur: reg, p_vehicle: veh === 'autre' ? null : veh, p_vehicle_label: veh === 'autre' ? plate.trim().toUpperCase() : null })
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }

  return (
    <Modal title="Lancer la livraison" onClose={onClose}>
      <p className="muted small">Ces informations restent internes à Keemia : le client ne voit ni le régisseur ni le véhicule.</p>
      <ErrorBox error={error} />
      <Field label="Régisseur" required>
        <select value={reg} onChange={(e) => setReg(e.target.value)}>
          <option value="">— Choisir —</option>
          {(regs || []).map((p) => <option key={p.id} value={p.id}>{personName(p)}</option>)}
        </select>
      </Field>
      {regs && regs.length === 0 && <p className="warn-box small">Aucun utilisateur avec le profil « Régisseur ». Invite-en un depuis l'onglet Admin.</p>}
      <Field label="Véhicule" required>
        <select value={veh} onChange={(e) => setVeh(e.target.value)}>
          <option value="">— Choisir —</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}{v.plate && ` · ${v.plate}`}</option>)}
          <option value="autre">Autre véhicule (location…) : saisir l'immatriculation</option>
        </select>
      </Field>
      {veh === 'autre' && <Field label="Immatriculation" required><input value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="AB-123-CD" /></Field>}
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>Passer en « En cours de livraison »</button>
      </div>
    </Modal>
  )
}

// Régisseur (ou logistique) : valider la livraison sur site avec signature et photos
export function ValidateDeliveryModal({ r, onClose, onDone }) {
  const [signer, setSigner] = useState('')
  const [sig, setSig] = useState(null)
  const [files, setFiles] = useState([])
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!sig) return setError('La signature est obligatoire.')
    setBusy(true); setError(null)
    try {
      const sigUrl = await uploadBlob(sig, `deliveries/${r.id}`)
      const urls = []
      for (const f of files) urls.push(await uploadPhoto(f, `deliveries/${r.id}`))
      const { error } = await supabase.rpc('validate_delivery', { p_id: r.id, p_signature_url: sigUrl, p_signer: signer, p_photos: urls, p_note: note })
      if (error) throw error
      onDone()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }

  return (
    <Modal title="Valider la livraison" onClose={onClose}>
      <ErrorBox error={error} />
      <Field label="Nom de la personne qui réceptionne"><input value={signer} onChange={(e) => setSigner(e.target.value)} /></Field>
      <SignaturePad onChange={setSig} required />
      <label className="btn small">📷 Photos (facultatif) · {files.length}<input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles([...files, ...e.target.files])} /></label>
      <Field label="Remarque (facultatif)"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Envoi…' : '✓ Livraison effectuée'}</button>
      </div>
    </Modal>
  )
}

// Ajout de photos après la validation (24 h pour le régisseur)
export function AddPhotosButton({ r, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function add(list) {
    setBusy(true); setError(null)
    try {
      const urls = []
      for (const f of list) urls.push(await uploadPhoto(f, `deliveries/${r.id}`))
      const { error } = await supabase.rpc('add_delivery_photos', { p_id: r.id, p_photos: urls })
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

// Interne Keemia : régisseur et véhicule
export function AssignmentCard({ a, profiles }) {
  if (!a) return null
  return (
    <div className="card internal-card no-print">
      <h3>🔒 Livraison et récupération (interne Keemia)</h3>
      {a.regisseur_id && <>
        <p>Régisseur livraison : <strong>{personName(profiles[a.regisseur_id])}</strong>{profiles[a.regisseur_id]?.phone && ` · ${profiles[a.regisseur_id].phone}`}</p>
        <p>Véhicule : <strong>{a.vehicle_label}</strong></p>
        <p className="muted small">Attribuée le {fmtDateTime(a.assigned_at)}{a.delivered_at && ` · livrée le ${fmtDateTime(a.delivered_at)}`}</p>
      </>}
      {a.pickup_regisseur_id && <p>Récupération : <strong>{personName(profiles[a.pickup_regisseur_id])}</strong>{a.pickup_done_at ? <span className="muted small"> · faite le {fmtDateTime(a.pickup_done_at)}</span> : <span className="muted small"> · à faire</span>}</p>}
    </div>
  )
}

// Preuve de livraison et photos de récupération (visibles par le client)
export function DeliveryProof({ proof }) {
  if (!proof?.delivered_at && !proof?.pickup_done_at) return null
  return (
    <>
      {proof.delivered_at && (
        <div className="card">
          <h3>✍️ Preuve de livraison</h3>
          <p className="muted small">Livrée le {fmtDateTime(proof.delivered_at)}{proof.signer_name && ` · réceptionnée par ${proof.signer_name}`}</p>
          {proof.signature_url && <img className="signature-img" src={proof.signature_url} alt="Signature" />}
          {proof.note && <p className="note">💬 {proof.note}</p>}
          <PhotoGrid urls={proof.photos} />
        </div>
      )}
      {proof.pickup_done_at && (
        <div className="card">
          <h3>📦 Récupération sur site</h3>
          <p className="muted small">Récupérée le {fmtDateTime(proof.pickup_done_at)}</p>
          {proof.pickup_note && <p className="note">💬 {proof.pickup_note}</p>}
          <PhotoGrid urls={proof.pickup_photos} />
        </div>
      )}
    </>
  )
}

// Logistique : confier la récupération à un régisseur
export function AssignPickupModal({ r, onClose, onDone }) {
  const [regs, setRegs] = useState(null)
  const [reg, setReg] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    q(supabase.from('profiles').select('*').eq('role', 'regisseur').eq('active', true).order('last_name')).then(setRegs).catch((e) => setError(e.message))
  }, [])
  async function submit() {
    if (!reg) return setError('Choisis un régisseur.')
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('assign_pickup', { p_id: r.id, p_regisseur: reg })
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }
  return (
    <Modal title="Confier la récupération" onClose={onClose}>
      <p className="muted small">Le régisseur verra la récupération dans « Mes missions ». Sur place, il saisit la quantité récupérée pour chaque référence et peut ajouter des photos. La logistique contrôle ensuite le retour au dépôt.</p>
      <ErrorBox error={error} />
      <Field label="Régisseur" required>
        <select value={reg} onChange={(e) => setReg(e.target.value)}>
          <option value="">— Choisir —</option>
          {(regs || []).map((p) => <option key={p.id} value={p.id}>{personName(p)}</option>)}
        </select>
      </Field>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>Confier la récupération</button>
      </div>
    </Modal>
  )
}

// Sur site : quantité récupérée par référence + photos facultatives
export function PickupModal({ r, stock, onClose, onDone }) {
  const lines = r.request_lines.filter((l) => l.qty_pickup > 0)
  const [qty, setQty] = useState(() => Object.fromEntries(lines.map((l) => [l.id, l.qty_pickup])))
  const [files, setFiles] = useState([])
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true); setError(null)
    try {
      const urls = []
      for (const f of files) urls.push(await uploadPhoto(f, `pickups/${r.id}`))
      const { error } = await supabase.rpc('validate_pickup', { p_id: r.id, p_lines: lines.map((l) => ({ line_id: l.id, qty: Math.max(0, +qty[l.id] || 0) })), p_photos: urls, p_note: note })
      if (error) throw error
      onDone()
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }
  return (
    <Modal title="Valider la récupération sur site" onClose={onClose} wide>
      <p className="muted small">Compte ce que tu récupères pour chaque référence. La logistique refera le contrôle (quantités et état) au retour au dépôt.</p>
      <ErrorBox error={error} />
      {lines.map((l) => {
        const a = stock.byId[l.article_id] || { name_fr: '?', reference: '?', photos: [] }
        const n = +qty[l.id] || 0
        return (
          <div key={l.id} className={'prep-line' + (n !== l.qty_pickup ? ' diff' : '')}>
            <div className="prep-head">
              <Thumb photos={a.photos} size={40} />
              <div className="grow"><strong>{articleName(a)}</strong><div className="muted small">{a.reference} · prévu : <b>{l.qty_pickup}</b></div></div>
              <label className="small">Récupéré <input className="tiny-input" type="number" min="0" value={qty[l.id]} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></label>
            </div>
          </div>
        )
      })}
      <label className="btn small">📷 Photos (facultatif) · {files.length}<input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles([...files, ...e.target.files])} /></label>
      <Field label="Remarque (facultatif)"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>{busy ? 'Envoi…' : '✓ Récupération effectuée'}</button>
      </div>
    </Modal>
  )
}

// Livraison au dépôt : réception par Keemia, ligne par ligne
export function ReceptionModal({ r, stock, onClose, onDone }) {
  const [rec, setRec] = useState(() => Object.fromEntries(r.request_lines.map((l) => [l.id, { bon: l.qty_delivery, moyen: 0, mauvais: 0, hs: 0 }])))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true); setError(null)
    const p = r.request_lines.map((l) => ({ line_id: l.id, ...Object.fromEntries(Object.entries(rec[l.id]).map(([k, v]) => [k, +v || 0])) }))
    const { error } = await supabase.rpc('receive_inbound', { p_id: r.id, p_receipts: p })
    setBusy(false)
    if (error) setError(humanError(error)); else onDone()
  }
  return (
    <Modal title="Réceptionner la livraison" onClose={onClose} wide>
      <p className="muted">Indique ce qui est réellement arrivé et dans quel état. Tout est ajouté au stock à la validation, les nouvelles références proposées sont validées, et le client est notifié.</p>
      <ErrorBox error={error} />
      {r.request_lines.map((l) => {
        const a = stock.byId[l.article_id] || { name_fr: '?', reference: '?', photos: [] }
        const v = rec[l.id]
        const total = STATES.reduce((n, s) => n + (+v[s.key] || 0), 0)
        return (
          <div key={l.id} className={'prep-line' + (total !== l.qty_delivery ? ' conflict' : '')}>
            <div className="prep-head"><Thumb photos={a.photos} size={40} /><div className="grow"><strong>{articleName(a)}</strong>{a.pending && <span className="tag-warn">Nouvelle référence</span>}<div className="muted small">{a.reference} · annoncé : {l.qty_delivery} · reçu : {total}</div></div>{a.pending && <Link className="btn small warn" to={`/stock/${a.id}`}>À valider</Link>}</div>
            <div className="state-inputs">
              {STATES.map((s) => (
                <label key={s.key}>{stateLabel(s.key)}<input type="number" min="0" value={v[s.key]} onChange={(e) => setRec({ ...rec, [l.id]: { ...v, [s.key]: e.target.value } })} /></label>
              ))}
            </div>
          </div>
        )
      })}
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Annuler</button>
        <button className="btn primary" disabled={busy} onClick={submit}>✓ Valider la réception</button>
      </div>
    </Modal>
  )
}
