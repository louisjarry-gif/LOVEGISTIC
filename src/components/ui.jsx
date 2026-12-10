import { useEffect, useState } from 'react'
import { STATUS, STATES } from '../lib/format'

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

export function StatusBadge({ status }) {
  const s = STATUS[status] || { label: status, color: '#999' }
  return <span className="status" style={{ background: s.color }}>{s.label}</span>
}

export function StateCounts({ stock, compact }) {
  const values = { bon: stock.good, moyen: stock.medium, mauvais: stock.bad, hs: stock.hs }
  return (
    <span className="state-counts">
      {STATES.map((s) => values[s.key] > 0 && (
        <span key={s.key} className="state-pill" style={{ borderColor: s.color, color: s.color }} title={s.label}>
          {compact ? s.short : s.label} {values[s.key]}
        </span>
      ))}
    </span>
  )
}

export function StateDot({ state }) {
  const s = STATES.find((x) => x.key === state)
  return <span className="state-pill" style={{ borderColor: s?.color, color: s?.color }}>{s?.label}</span>
}

export function Thumb({ photos, size = 64, onClick }) {
  const p = photos?.[0]
  return (
    <div className="thumb" style={{ width: size, height: size }} onClick={onClick}>
      {p ? <img src={p.url} alt="" loading="lazy" /> : <span>📷</span>}
    </div>
  )
}

export function Gallery({ photos }) {
  const [i, setI] = useState(0)
  const [orient, setOrient] = useState({})
  if (!photos?.length) return <div className="gallery empty">Pas encore de photo</div>
  const p = photos[Math.min(i, photos.length - 1)]
  const o = orient[p.id] || 'landscape'
  return (
    <div className="gallery">
      <a href={p.url} target="_blank" rel="noreferrer" className={'frame ' + o}>
        <img src={p.url} alt="" onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget
          setOrient((x) => ({ ...x, [p.id]: h > w * 1.05 ? 'portrait' : 'landscape' }))
        }} />
      </a>
      {photos.length > 1 && (
        <div className="gallery-thumbs">
          {photos.map((ph, j) => (
            <img key={ph.id} src={ph.url} alt="" className={j === i ? 'active' : ''} onClick={() => setI(j)} />
          ))}
        </div>
      )}
    </div>
  )
}

export function ErrorBox({ error }) {
  if (!error) return null
  return <div className="error-box">{error}</div>
}

export function Loading() {
  return <div className="loading"><div className="spinner" /></div>
}

export function Field({ label, required, children, hint }) {
  return (
    <label className="field">
      <span>{label}{required && <b className="req"> *</b>}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  )
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>
}
