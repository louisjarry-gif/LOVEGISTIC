import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from './ui.jsx'
import { currentLocale } from '../lib/i18n.jsx'

// Sélecteur de date et d'heure : pas de saisie au clavier, 3 mois affichés, minutes par 15.
// value / onChange : chaîne « AAAA-MM-JJTHH:MM » (heure de Paris), ou '' si vide.
const pad = (n) => String(n).padStart(2, '0')
const parse = (v) => {
  const m = v && v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  return m ? { y: +m[1], mo: +m[2] - 1, d: +m[3], h: +m[4], mi: +m[5] } : null
}
const fmt = ({ y, mo, d, h, mi }) => `${y}-${pad(mo + 1)}-${pad(d)}T${pad(h)}:${pad(mi)}`
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = [0, 15, 30, 45]

// slots (facultatif) : créneaux autorisés en minutes depuis minuit, ex. [[570, 750], [840, 1080]] = 9h30-12h30 et 14h-18h
export default function DateTimePicker({ value, onChange, placeholder = 'Choisir la date et l\'heure', slots }) {
  const [open, setOpen] = useState(false)
  const p = parse(value)
  const label = p
    ? new Date(p.y, p.mo, p.d, p.h, p.mi).toLocaleString(currentLocale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : ''
  return (
    <>
      <button type="button" className={'dt-field' + (p ? '' : ' empty')} onClick={() => setOpen(true)}>
        <span aria-hidden>📅</span> <span data-no-translate={p ? '' : undefined}>{p ? label : placeholder}</span>
      </button>
      {open && createPortal(<PickerModal value={p} slots={slots} onClose={() => setOpen(false)} onPick={(v) => { onChange(v ? fmt(v) : ''); setOpen(false) }} />, document.querySelector('.lang-root') || document.body)}
    </>
  )
}

function PickerModal({ value, onClose, onPick, slots }) {
  const ok = (h, m) => !slots || slots.some(([a, b]) => h * 60 + m >= a && h * 60 + m <= b)
  const hours = HOURS.filter((h) => MINUTES.some((m) => ok(h, m)))
  const firstOk = (h) => MINUTES.find((m) => ok(h, m))
  const now = new Date()
  const init = value || { y: now.getFullYear(), mo: now.getMonth(), d: now.getDate(), h: hours.includes(9) ? 9 : hours[0], mi: firstOk(hours.includes(9) ? 9 : hours[0]) }
  const [sel, setSel] = useState(value ? init : { ...init, d: null })
  const [start, setStart] = useState({ y: init.y, mo: init.mo })
  const shift = (n) => setStart(({ y, mo }) => { const t = new Date(y, mo + n, 1); return { y: t.getFullYear(), mo: t.getMonth() } })
  const months = [0, 1, 2].map((i) => { const t = new Date(start.y, start.mo + i, 1); return { y: t.getFullYear(), mo: t.getMonth() } })
  const loc = currentLocale()
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(loc, { weekday: 'narrow' }))
  const today = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`
  const roundMi = MINUTES.includes(sel.mi) ? sel.mi : Math.min(45, Math.round(sel.mi / 15) * 15)

  return (
    <Modal title="Date et heure" onClose={onClose} wide>
      <div className="dtp" data-no-translate>
        <div className="dtp-nav">
          <button type="button" className="btn small" onClick={() => shift(-1)}>‹</button>
          <button type="button" className="btn small" onClick={() => shift(1)}>›</button>
        </div>
        <div className="dtp-months">
          {months.map(({ y, mo }, i) => {
            const first = (new Date(y, mo, 1).getDay() + 6) % 7
            const days = new Date(y, mo + 1, 0).getDate()
            return (
              <div key={`${y}-${mo}`} className={'dtp-month' + (i > 0 ? ' extra' : '')}>
                <div className="dtp-title">{new Date(y, mo, 1).toLocaleDateString(loc, { month: 'long', year: 'numeric' })}</div>
                <div className="dtp-grid">
                  {weekdays.map((w, k) => <span key={'w' + k} className="dtp-wd">{w}</span>)}
                  {Array.from({ length: first }, (_, k) => <span key={'e' + k} />)}
                  {Array.from({ length: days }, (_, k) => {
                    const d = k + 1
                    const isSel = sel.d === d && sel.mo === mo && sel.y === y
                    return (
                      <button type="button" key={d} className={'dtp-day' + (isSel ? ' sel' : '') + (today === `${y}-${mo}-${d}` ? ' today' : '')}
                        onClick={() => setSel({ ...sel, y, mo, d })}>{d}</button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
        <div className="dtp-time">
          <div className="dtp-title">🕒</div>
          <div className="dtp-hours">
            {hours.map((h) => <button type="button" key={h} className={'dtp-chip' + (sel.h === h ? ' sel' : '')} onClick={() => setSel({ ...sel, h, mi: ok(h, roundMi) ? roundMi : firstOk(h) })}>{pad(h)} h</button>)}
          </div>
          <div className="dtp-minutes">
            {MINUTES.map((m) => <button type="button" key={m} disabled={!ok(sel.h, m)} className={'dtp-chip' + (roundMi === m ? ' sel' : '')} onClick={() => setSel({ ...sel, mi: m })}>:{pad(m)}</button>)}
          </div>
        </div>
      </div>
      <div className="actions">
        <button type="button" className="btn ghost" onClick={() => onPick(null)}>Effacer</button>
        <button type="button" className="btn primary" disabled={!sel.d || !ok(sel.h, roundMi)} onClick={() => onPick({ ...sel, mi: roundMi })}>Valider</button>
      </div>
    </Modal>
  )
}
