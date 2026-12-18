import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase, q } from '../lib/supabase'
import { loadSites } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { statusInfo, fmtDates } from '../lib/format'
import { useLang } from '../lib/i18n.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import { loadAnimationTypes } from './Animations.jsx'
import { DAY, VIEWS, PX_DAY, addDays, addMonths, alignStart, rangeEnd, shift, lanes } from './MaterialPlanning.jsx'

// Planning des animations : une ligne par type d'animation (comme un article du planning du matériel),
// le jour J en plein et le matériel bloqué la veille et le lendemain en clair.
const dayStart = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).getTime() }
const todayIso = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' })

export default function AnimationPlanning() {
  const nav = useNavigate()
  const { lang } = useLang()
  const { profile, readOnly } = useAuth()
  const { data, error } = useAsync(async () => {
    const [types, requests, sites] = await Promise.all([
      loadAnimationTypes(),
      q(supabase.from('requests').select('id, title, status, kind, animation_type_id, animation_dates, delivery_site_id, created_by').eq('kind', 'animation').neq('status', 'annulee')),
      loadSites(),
    ])
    return { types, requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])) }
  })
  const [view, setView] = useState(() => (window.innerWidth < 760 ? 'semaine' : 'mois'))
  const [start, setStart] = useState(() => alignStart(window.innerWidth < 760 ? 'semaine' : 'mois', new Date()))
  const end = useMemo(() => rangeEnd(view, start), [view, start])
  const pxDay = PX_DAY[view]
  const LEFT_W = window.innerWidth < 760 ? 170 : 300
  const width = Math.round(((end - start) / DAY) * pxDay)
  const topRef = useRef(null)
  const mainRef = useRef(null)
  const sync = (from, to) => () => { if (to.current && from.current && to.current.scrollLeft !== from.current.scrollLeft) to.current.scrollLeft = from.current.scrollLeft }
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    const now = Date.now()
    el.scrollLeft = now > start.getTime() && now < end.getTime() ? Math.max(0, ((now - start) / DAY) * pxDay - 2 * pxDay) : 0
    if (topRef.current) topRef.current.scrollLeft = el.scrollLeft
  }, [start, end, pxDay, data])

  const canEdit = (r) => !readOnly && !['livree', 'recuperee', 'terminee'].includes(r.status) && todayIso() <= (r.animation_dates?.[0] || '') &&
    (['admin', 'logistique', 'chef_projet', 'client', 'client_com'].includes(profile.role) || r.created_by === profile.id)

  const rows = useMemo(() => {
    if (!data) return []
    return data.types.filter((t) => t.active || data.requests.some((r) => r.animation_type_id === t.id)).map((t) => {
      const bars = data.requests.filter((r) => r.animation_type_id === t.id && r.animation_dates?.length).map((r) => {
        const ds = [...r.animation_dates].sort()
        return { r, start: dayStart(ds[0]) - DAY, end: dayStart(ds[ds.length - 1]) + 2 * DAY, days: ds.map(dayStart) }
      })
      return { t, bars }
    })
  }, [data])

  const ticks = useMemo(() => {
    const out = []
    const loc = lang === 'fr' ? 'fr-FR' : lang === 'pt' ? 'pt-PT' : 'en-GB'
    for (let d = new Date(start); d < end; d = addDays(d, 1)) {
      const first = d.getDate() === 1
      out.push({ t: d.getTime(), we: [0, 6].includes(d.getDay()), first,
        label: view === 'semaine' ? d.toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' }) : first ? d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) : String(d.getDate()) })
    }
    return out
  }, [view, start, end, lang])

  const px = (t) => ((t - start) / DAY) * pxDay
  const now = Date.now()
  const loc = lang === 'fr' ? 'fr-FR' : lang === 'pt' ? 'pt-PT' : 'en-GB'
  const title = view === 'semaine' ? `${start.toLocaleDateString(loc, { day: 'numeric', month: 'short' })} – ${addDays(end, -1).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : view === 'mois' ? start.toLocaleDateString(loc, { month: 'long', year: 'numeric' })
      : `${start.toLocaleDateString(loc, { month: 'long' })} – ${addMonths(start, 2).toLocaleDateString(loc, { month: 'long', year: 'numeric' })}`

  if (error) return <ErrorBox error={error} />
  if (!data) return <Loading />

  return (
    <div className="mp">
      <div className="mp-bar">
        <div className="btn-group">
          <button className="btn small" onClick={() => setStart(shift(view, start, -1))} title="Période précédente">‹</button>
          <button className="btn small" onClick={() => setStart(shift(view, start, 1))} title="Période suivante">›</button>
        </div>
        <div className="btn-group">
          {Object.entries(VIEWS).map(([k, v]) => <button key={k} className={'btn small' + (view === k ? ' primary' : '')} onClick={() => { setView(k); setStart(alignStart(k, now >= start.getTime() && now < end.getTime() ? new Date() : start)) }}>{v}</button>)}
        </div>
        <strong className="mp-title" data-no-translate>{title}</strong>
        <button className="btn small" onClick={() => setStart(alignStart(view, new Date()))}>Aujourd'hui</button>
      </div>
      <p className="muted small">Jour de l'animation en plein · matériel réutilisable bloqué la veille et le lendemain en clair · clique sur une animation pour la modifier.</p>
      {rows.length === 0 ? <Empty>Aucun type d'animation pour l'instant.</Empty> : (
        <div className="card mp-card">
          <div className="mp-topscroll" ref={topRef} onScroll={sync(topRef, mainRef)}><div style={{ width: LEFT_W + width, height: 1 }} /></div>
          <div className="mp-scroll" ref={mainRef} onScroll={sync(mainRef, topRef)}>
            <div className="mp-grid" style={{ width: LEFT_W + width, '--left': LEFT_W + 'px' }}>
              <div className="mp-head">
                <div className="mp-left mp-corner">Animation</div>
                <div className="mp-time" data-no-translate>
                  {ticks.map((k) => <span key={k.t} className={'mp-tick' + (k.we ? ' we' : '') + (k.first ? ' first' : '')} style={{ left: px(k.t), width: pxDay }}>{k.label}</span>)}
                </div>
              </div>
              {rows.map(({ t, bars: all }) => {
                const bars = all.filter((b) => b.end > start.getTime() && b.start < end.getTime())
                const n = lanes(bars)
                const o = t.ov || {}
                return (
                  <div key={t.id} className="mp-row" style={{ minHeight: 14 + n * 26 }}>
                    <div className="mp-left">
                      <div className="mp-name"><span data-no-translate>{t.name}</span><small className="muted">quota {o.quota_left ?? 0} / {o.quota ?? 0}</small></div>
                      <div className="mp-dispo">
                        <b className={o.max_activable === 0 ? 'bad' : ''}>{o.max_activable ?? '—'} max</b>
                        <small>en simultané</small>
                        {t.kit_id && <small className={(o.kits_built ?? 0) <= 1 ? 'bad' : ''}>{o.kits_built ?? 0} kit(s) prêt(s)</small>}
                      </div>
                    </div>
                    <div className="mp-time">
                      {ticks.map((k) => <i key={k.t} className={'mp-line' + (k.we ? ' we' : '') + (k.first ? ' first' : '')} style={{ left: px(k.t), width: pxDay }} />)}
                      {now >= start.getTime() && now < end.getTime() && <i className="mp-now" style={{ left: px(now) }} />}
                      {bars.map((b) => {
                        const st = statusInfo(b.r.status, 'animation')
                        const l = Math.max(0, px(b.start)), rgt = Math.min(width, px(b.end))
                        const site = data.sites[b.r.delivery_site_id]?.name || ''
                        const go = () => nav(canEdit(b.r) ? `/animations/demande/${b.r.id}` : `/demandes/${b.r.id}`)
                        return (
                          <button key={b.r.id} type="button" className="mp-booking anim-window" style={{ left: l, width: Math.max(8, rgt - l), top: 5 + b.lane * 26, borderColor: st.color, '--c': st.color }}
                            title={`${b.r.title} · ${st.label} · ${fmtDates(b.r.animation_dates)}`} onClick={go}>
                            {b.days.map((d) => d + DAY > start.getTime() && d < end.getTime() && <i key={d} className="anim-day" style={{ left: px(d) - l, width: pxDay, background: st.color }} />)}
                            <span data-no-translate>{site || b.r.title}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
