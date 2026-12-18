import { useEffect, useRef, useState } from 'react'
import { STATES, statusInfo } from '../lib/format'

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

export function StatusBadge({ status, kind }) {
  const s = statusInfo(status, kind)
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

export function Field({ label, required, children, hint, div }) {
  const Tag = div ? 'div' : 'label'
  return (
    <Tag className="field">
      <span>{label}{required && <b className="req"> *</b>}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </Tag>
  )
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>
}

// Documents d'un article : gabarits et mode d'emploi
export function ArticleDocs({ a, only }) {
  const docs = [
    (!only || only === 'manual') && a.manual_url && { url: a.manual_url, name: a.manual_name, label: "📘 Mode d'emploi" },
    (!only || only === 'template') && a.template_url && { url: a.template_url, name: a.template_name, label: '📐 Gabarits' },
  ].filter(Boolean)
  if (!docs.length) return null
  return (
    <div className="doc-links">
      {docs.map((d) => <a key={d.url} className="doc-link" href={d.url} target="_blank" rel="noreferrer">{d.label}<small data-no-translate>{d.name}</small></a>)}
    </div>
  )
}

// Photos en plein écran dans l'appli : flèches, glisser à gauche / à droite, Échap pour fermer
export function Lightbox({ photos, index = 0, onClose }) {
  const [i, setI] = useState(index)
  const n = photos.length
  const go = (d) => setI((x) => (x + d + n) % n)
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  })
  const touch = useRef(null)
  const p = photos[i]
  if (!p) return null
  return (
    <div className="lightbox" onClick={(e) => e.target === e.currentTarget && onClose()}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX }}
      onTouchEnd={(e) => { const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX); touch.current = null; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1) }}>
      <img src={p.url} alt="" onClick={(e) => e.stopPropagation()} />
      <button type="button" className="lb-close" onClick={onClose} aria-label="Fermer">✕</button>
      {n > 1 && <>
        <button type="button" className="lb-nav prev" onClick={() => go(-1)} aria-label="Photo précédente">‹</button>
        <button type="button" className="lb-nav next" onClick={() => go(1)} aria-label="Photo suivante">›</button>
        <span className="lb-count">{i + 1} / {n}</span>
      </>}
    </div>
  )
}

// Vignettes qui s'ouvrent dans la visionneuse
export function PhotoGrid({ urls, size = 96 }) {
  const [open, setOpen] = useState(null)
  const photos = (urls || []).map((u, i) => (typeof u === 'string' ? { id: i, url: u } : u))
  if (!photos.length) return null
  return (
    <>
      <div className="photo-grid">
        {photos.map((p, i) => <Thumb key={p.id ?? i} photos={[p]} size={size} onClick={() => setOpen(i)} />)}
      </div>
      {open != null && <Lightbox photos={photos} index={open} onClose={() => setOpen(null)} />}
    </>
  )
}
