import { useRef, useState } from 'react'

// Zone de signature au doigt, au stylet ou à la souris.
// Les coordonnées sont recalculées à chaque trait (pas de décalage si la fenêtre change de taille),
// et l'image envoyée est recadrée autour de la signature.
export default function SignaturePad({ onChange, label = 'Signature', required }) {
  const ref = useRef(null)
  const drawing = useRef(false)
  const last = useRef(null)
  const box = useRef(null)
  const [empty, setEmpty] = useState(true)

  // Ajuste la résolution interne du canevas à sa taille affichée (seulement quand il est vide)
  function fit() {
    const c = ref.current
    const r = c.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    const w = Math.round(r.width * ratio), h = Math.round(r.height * ratio)
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
  }
  function pos(e) {
    const c = ref.current
    const r = c.getBoundingClientRect()
    return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]
  }
  function style(ctx) {
    const ratio = window.devicePixelRatio || 1
    ctx.lineWidth = 2.6 * ratio; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; ctx.fillStyle = '#111'
  }
  function grow(x, y) {
    const b = box.current || { x0: x, y0: y, x1: x, y1: y }
    box.current = { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }
  }
  function down(e) {
    e.preventDefault()
    if (!box.current) fit()
    ref.current.setPointerCapture?.(e.pointerId)
    drawing.current = true
    const ctx = ref.current.getContext('2d'); style(ctx)
    const [x, y] = pos(e)
    last.current = [x, y]
    ctx.beginPath(); ctx.arc(x, y, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill()
    grow(x, y)
  }
  function move(e) {
    if (!drawing.current) return
    e.preventDefault()
    const ctx = ref.current.getContext('2d'); style(ctx)
    const [x, y] = pos(e)
    ctx.beginPath(); ctx.moveTo(...last.current); ctx.lineTo(x, y); ctx.stroke()
    last.current = [x, y]
    grow(x, y)
  }
  function up() {
    if (!drawing.current) return
    drawing.current = false
    setEmpty(false)
    exportImage()
  }
  // Image recadrée autour de la signature, sur fond blanc
  function exportImage() {
    const c = ref.current, b = box.current
    if (!b) return onChange(null)
    const pad = 12 * (window.devicePixelRatio || 1)
    const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad)
    const w = Math.min(c.width, b.x1 + pad) - x0, h = Math.min(c.height, b.y1 + pad) - y0
    const out = document.createElement('canvas')
    out.width = w; out.height = h
    const o = out.getContext('2d')
    o.fillStyle = '#fff'; o.fillRect(0, 0, w, h)
    o.drawImage(c, x0, y0, w, h, 0, 0, w, h)
    out.toBlob((blob) => onChange(blob), 'image/png')
  }
  function clear() {
    const c = ref.current
    c.getContext('2d').clearRect(0, 0, c.width, c.height)
    box.current = null; setEmpty(true); onChange(null)
  }
  return (
    <div className="field">
      <span>{label}{required && <b className="req"> *</b>}</span>
      <div className="signature">
        <canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} />
        <div className="signature-foot">
          <span className="muted small">{empty ? 'Signe dans le cadre' : '✓ Signature'}</span>
          <button type="button" className="link small" onClick={clear}>Effacer</button>
        </div>
      </div>
    </div>
  )
}
