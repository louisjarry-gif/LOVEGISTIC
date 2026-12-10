import { useState } from 'react'
import { Modal, Thumb, StateDot } from './ui.jsx'
import { articleName, unitCode } from '../lib/format'

// Article individualisé : choisir des références précises, ou laisser la logistique choisir
export default function UnitPicker({ a, taken = [], onDone, onClose }) {
  const free = a.units.filter((u) => u.in_stock && u.state !== 'hs' && !taken.includes(u.id))
  const [mode, setMode] = useState('any')
  const [qty, setQty] = useState(1)
  const [sel, setSel] = useState([])
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  function confirm() {
    if (mode === 'any') onDone([{ unit_id: null, qty: Math.max(1, +qty || 1) }])
    else onDone(sel.map((id) => ({ unit_id: id, qty: 1 })))
  }
  return (
    <Modal title={articleName(a)} onClose={onClose}>
      <p className="muted small">{a.reference} · {free.length} référence(s) individualisée(s) disponible(s)</p>
      <div className="segmented">
        <button type="button" className={mode === 'any' ? 'active' : ''} onClick={() => setMode('any')}>
          Laisser la logistique choisir<small>Keemia choisira les références au moment de la préparation</small>
        </button>
        <button type="button" className={mode === 'units' ? 'active' : ''} onClick={() => setMode('units')}>
          Choisir les références<small>Tu sélectionnes précisément les pièces voulues</small>
        </button>
      </div>
      {mode === 'any' ? (
        <label className="field"><span>Quantité</span><input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
      ) : (
        <div className="units">
          {free.length === 0 && <p className="muted">Aucune référence disponible en stock.</p>}
          {free.map((u) => (
            <label key={u.id} className={'unit-row selectable' + (sel.includes(u.id) ? ' selected' : '')}>
              <input type="checkbox" checked={sel.includes(u.id)} onChange={() => toggle(u.id)} />
              <Thumb photos={u.photos.length ? u.photos : a.photos} size={48} />
              <div className="grow"><strong>{unitCode(a, u)}</strong> <StateDot state={u.state} />{u.comment && <div className="muted small">{u.comment}</div>}</div>
            </label>
          ))}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn ghost" onClick={onClose}>Annuler</button>
        <button type="button" className="btn primary" disabled={mode === 'units' && sel.length === 0} onClick={confirm}>Ajouter</button>
      </div>
    </Modal>
  )
}
