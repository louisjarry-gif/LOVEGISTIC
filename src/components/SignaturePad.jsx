import { useEffect, useRef, useState } from 'react'

// Zone de signature au doigt ou à la souris
export default function SignaturePad({ onChange }) {
  const ref = useRef(null)
  const drawing = useRef(false)
  const [empty, setEmpty] = useState(true)
  const emptyRef = useRef(true)

  useEffect(() => {
    const c = ref.current
    const ratio = window.devicePixelRatio || 1
    c.width = c.offsetWidth * ratio
    c.height = c.offsetHeight * ratio
    const ctx = c.getContext('2d')
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'
  }, [])

  const pos = (e) => { const r = ref.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  function down(e) {
    e.preventDefault(); ref.current.setPointerCapture(e.pointerId)
    drawing.current = true
    const ctx = ref.current.getContext('2d'); const [x, y] = pos(e)
    ctx.beginPath(); ctx.moveTo(x, y)
  }
  function move(e) {
    if (!drawing.current) return
    const ctx = ref.current.getContext('2d'); const [x, y] = pos(e)
    ctx.lineTo(x, y); ctx.stroke()
    if (emptyRef.current) { emptyRef.current = false; setEmpty(false) }
  }
  function up() {
    if (!drawing.current) return
    drawing.current = false
    ref.current.toBlob((b) => onChange(emptyRef.current ? null : b), 'image/png')
  }
  function clear() {
    const c = ref.current
    c.getContext('2d').clearRect(0, 0, c.width, c.height)
    emptyRef.current = true; setEmpty(true); onChange(null)
  }
  return (
    <div className="signature">
      <canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <div className="signature-foot">
        <span className="muted small">{empty ? 'Signe dans le cadre' : '✓ Signature'}</span>
        <button type="button" className="link small" onClick={clear}>Effacer</button>
      </div>
    </div>
  )
}
