import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadStock, loadRequests } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { articleName, catLabel, statusInfo, unitCode, fmtDateTime } from '../lib/format'
import { useLang } from '../lib/i18n.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'

// Planning du matériel : une ligne par article réservable (ou par référence individualisée),
// rangée par sous-catégorie, avec les réservations des demandes sur une frise.
const DAY = 86400000
const VIEWS = { semaine: 'Semaine', mois: 'Mois', trois: '3 mois' }
// Largeur fixe par jour : on fait défiler plutôt que de tout compresser
const PX_DAY = { semaine: 130, mois: 46, trois: 30 }


const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const addMonths = (d, n) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x }

function alignStart(view, d) {
  const x = startOfDay(d)
  if (view === 'semaine') return addDays(x, -((x.getDay() + 6) % 7))
  if (view === 'mois' || view === 'trois') { x.setDate(1); return x }
  return x
}
function rangeEnd(view, s) {
  if (view === 'jour') return addDays(s, 1)
  if (view === 'semaine') return addDays(s, 7)
  if (view === 'mois') return addMonths(s, 1)
  return addMonths(s, 3)
}
function shift(view, s, dir) {
  if (view === 'jour') return addDays(s, dir)
  if (view === 'semaine') return addDays(s, 7 * dir)
  if (view === 'mois') return addMonths(s, dir)
  return addMonths(s, 3 * dir)
}

// Répartit les barres qui se chevauchent sur plusieurs « couloirs »
function lanes(bars) {
  const ends = []
  for (const b of [...bars].sort((x, y) => x.start - y.start)) {
    let i = ends.findIndex((e) => e <= b.start)
    if (i < 0) { i = ends.length; ends.push(0) }
    ends[i] = b.end
    b.lane = i
  }
  return Math.max(1, ends.length)
}

export default function MaterialPlanning() {
  const nav = useNavigate()
  const { lang } = useLang()
  const { data, error } = useAsync(async () => {
    const [stock, requests] = await Promise.all([loadStock(), loadRequests()])
    return { stock, requests }
  })
  const [cat, setCat] = useState('')
  const [view, setView] = useState(() => (window.innerWidth < 760 ? 'semaine' : 'mois'))
  const [start, setStart] = useState(() => alignStart(window.innerWidth < 760 ? 'semaine' : 'mois', new Date()))
  const [closed, setClosed] = useState({})
  const end = useMemo(() => rangeEnd(view, start), [view, start])
  const pxDay = PX_DAY[view]
  const LEFT_W = window.innerWidth < 760 ? 170 : 300
  const width = Math.round(((end - start) / DAY) * pxDay)
  const topRef = useRef(null)
  const mainRef = useRef(null)
  // Barre de défilement en haut, synchronisée avec celle du bas
  const sync = (from, to) => () => { if (to.current && from.current && to.current.scrollLeft !== from.current.scrollLeft) to.current.scrollLeft = from.current.scrollLeft }
  // À l'ouverture, on se place sur aujourd'hui
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    const now = Date.now()
    el.scrollLeft = now > start.getTime() && now < end.getTime() ? Math.max(0, ((now - start) / DAY) * pxDay - 2 * pxDay) : 0
    if (topRef.current) topRef.current.scrollLeft = el.scrollLeft
  }, [start, end, pxDay, data])

  const articles = useMemo(() => (data ? data.stock.list.filter((a) => a.reservable && !a.pending) : []), [data])
  const categories = useMemo(() => [...new Set(articles.map((a) => a.category))].sort((x, y) => catLabel(x, lang).localeCompare(catLabel(y, lang))), [articles, lang])

  // Réservations par article et par référence individualisée
  const bookings = useMemo(() => {
    const byArt = {}, byUnit = {}
    if (!data) return { byArt, byUnit }
    for (const r of data.requests) {
      if (r.status === 'annulee' || r.kind === 'depot' || !r.has_delivery) continue
      const s = new Date(r.delivery_at || r.created_at).getTime()
      const open = !(r.has_pickup && r.pickup_at)
      const e = open ? Math.max(s + DAY, end.getTime() + DAY) : new Date(r.pickup_at).getTime()
      for (const l of r.request_lines || []) {
        if (!(l.qty_delivery > 0)) continue
        const units = l.unit_id ? [l.unit_id] : (l.prepared?.units || [])
        const bar = { r, start: s, end: Math.max(e, s + 3600000), open, qty: l.qty_delivery }
        if (units.length) for (const u of units) (byUnit[u] ||= []).push({ ...bar, qty: 1 })
        else (byArt[l.article_id] ||= []).push(bar)
      }
    }
    return { byArt, byUnit }
  }, [data, end])

  // Lignes : sous-catégorie > article > références
  const groups = useMemo(() => {
    const g = {}
    for (const a of articles) {
      if (cat && a.category !== cat) continue
      const key = (cat ? '' : catLabel(a.category, lang) + ' · ') + (a.subcategory || 'Sans sous-catégorie')
      ;(g[key] ||= []).push(a)
    }
    return Object.entries(g).sort(([x], [y]) => x.localeCompare(y)).map(([name, list]) => {
      const rows = []
      for (const a of list.sort((x, y) => articleName(x, lang).localeCompare(articleName(y, lang)))) {
        rows.push({ key: a.id, label: articleName(a, lang), sub: a.reference, bars: bookings.byArt[a.id] || [], article: true, st: a.stock })
        if (a.individualized) for (const u of a.units.filter((x) => x.active).sort((x, y) => x.num - y.num)) {
          rows.push({ key: u.id, label: String(u.num).padStart(3, '0'), sub: unitCode(a, u), bars: bookings.byUnit[u.id] || [], unit: true })
        }
      }
      return { name, rows }
    })
  }, [articles, cat, bookings, lang])

  // Graduations de la frise
  const ticks = useMemo(() => {
    const out = []
    const loc = lang === 'fr' ? 'fr-FR' : lang === 'pt' ? 'pt-PT' : 'en-GB'
    for (let d = new Date(start); d < end; d = addDays(d, 1)) {
      const first = d.getDate() === 1
      out.push({ t: d.getTime(), we: [0, 6].includes(d.getDay()), first,
        label: view === 'semaine' ? d.toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' })
          : first ? d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) : String(d.getDate()) })
    }
    return out
  }, [view, start, end, lang])

  const px = (t) => ((t - start) / DAY) * pxDay
  const now = Date.now()
  const title = (() => {
    const loc = lang === 'fr' ? 'fr-FR' : lang === 'pt' ? 'pt-PT' : 'en-GB'
    if (view === 'semaine') return `${start.toLocaleDateString(loc, { day: 'numeric', month: 'short' })} – ${addDays(end, -1).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' })}`
    if (view === 'mois') return start.toLocaleDateString(loc, { month: 'long', year: 'numeric' })
    return `${start.toLocaleDateString(loc, { month: 'long' })} – ${addMonths(start, 2).toLocaleDateString(loc, { month: 'long', year: 'numeric' })}`
  })()

  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading />

  return (
    <div className="mp">
      <div className="tabs-inline mp-cats">
        <button className={!cat ? 'active' : ''} onClick={() => setCat('')}>Global</button>
        {categories.map((c) => <button key={c} className={cat === c ? 'active' : ''} onClick={() => setCat(c)}>{catLabel(c, lang)}</button>)}
      </div>
      <div className="mp-bar">
        <div className="btn-group">
          <button className="btn small" onClick={() => setStart(shift(view, start, -1))} title="Période précédente">‹</button>
          <button className="btn small" onClick={() => setStart(shift(view, start, 1))} title="Période suivante">›</button>
        </div>
        <div className="btn-group">
          {Object.entries(VIEWS).map(([k, v]) => <button key={k} className={'btn small' + (view === k ? ' primary' : '')} onClick={() => { setView(k); setStart(alignStart(k, view === k ? start : (now >= start.getTime() && now < end.getTime() ? new Date() : start))) }}>{v}</button>)}
        </div>
        <strong className="mp-title" data-no-translate>{title}</strong>
        <button className="btn small" onClick={() => setStart(alignStart(view, new Date()))}>Aujourd'hui</button>
      </div>

      {articles.length === 0 ? (
        <Empty>Aucun article réservable pour l'instant. Coche « Réservable » dans la fiche des articles (ou dans la liste du Stock) pour qu'ils apparaissent ici.</Empty>
      ) : (
        <div className="card mp-card">
        <div className="mp-topscroll" ref={topRef} onScroll={sync(topRef, mainRef)}><div style={{ width: LEFT_W + width, height: 1 }} /></div>
        <div className="mp-scroll" ref={mainRef} onScroll={sync(mainRef, topRef)}>
          <div className="mp-grid" style={{ width: LEFT_W + width, '--left': LEFT_W + 'px' }}>
            <div className="mp-head">
              <div className="mp-left mp-corner">Matériel</div>
              <div className="mp-time" data-no-translate>
                {ticks.map((k) => <span key={k.t} className={'mp-tick' + (k.we ? ' we' : '') + (k.first ? ' first' : '')} style={{ left: px(k.t), width: pxDay }}>{k.label}</span>)}
              </div>
            </div>
            {groups.map((g) => (
              <div key={g.name} className="mp-group">
                <button type="button" className="mp-group-head" onClick={() => setClosed({ ...closed, [g.name]: !closed[g.name] })}>
                  <span className="mp-left">{closed[g.name] ? '⊞' : '⊟'} <span data-no-translate>{g.name}</span></span>
                </button>
                {!closed[g.name] && g.rows.map((row) => {
                  const bars = row.bars.filter((b) => b.end > start.getTime() && b.start < end.getTime())
                  const n = lanes(bars)
                  return (
                    <div key={row.key} className={'mp-row' + (row.unit ? ' unit' : '')} style={{ minHeight: 10 + n * 24 }}>
                      <div className="mp-left" title={row.sub}>
                        <div className="mp-name"><span data-no-translate>{row.label}</span>{row.article && <small className="muted" data-no-translate>{row.sub}</small>}</div>
                        {row.st && (
                          <div className="mp-dispo">
                            <b>{row.st.good + row.st.medium} dispo</b>
                            <small>{row.st.good} bon · {row.st.medium} moyen</small>
                            {row.st.bad > 0 && <small className="bad">+ {row.st.bad} mauvais</small>}
                          </div>
                        )}
                      </div>
                      <div className="mp-time">
                        {ticks.map((k) => <i key={k.t} className={'mp-line' + (k.we ? ' we' : '') + (k.first ? ' first' : '')} style={{ left: px(k.t), width: pxDay }} />)}
                        {now >= start.getTime() && now < end.getTime() && <i className="mp-now" style={{ left: px(now) }} />}
                        {bars.map((b, i) => {
                          const st = statusInfo(b.r.status, b.r.kind)
                          const l = Math.max(0, px(b.start)), rgt = Math.min(width, px(b.end))
                          return (
                            <button key={i} type="button" className={'mp-booking' + (b.open ? ' open' : '')} style={{ left: l, width: Math.max(8, rgt - l), top: 5 + b.lane * 24, background: st.color }}
                              title={`${b.r.title} · ${b.qty} pièce(s) · ${fmtDateTime(b.r.delivery_at)} → ${b.open ? 'pas de retour prévu' : fmtDateTime(b.r.pickup_at)} · ${st.label}`}
                              onClick={() => nav(`/demandes/${b.r.id}`)}>
                              <span data-no-translate>{b.r.title}</span> · {b.qty} · {st.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
        </div>
      )}
    </div>
  )
}
