import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import listPlugin from '@fullcalendar/list'
import multiMonthPlugin from '@fullcalendar/multimonth'
import enLocale from '@fullcalendar/core/locales/en-gb'
import ptLocale from '@fullcalendar/core/locales/pt'
import { useLang, t } from '../lib/i18n.jsx'
import frLocale from '@fullcalendar/core/locales/fr'
import { loadRequests, loadSites } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { STATUS, statusInfo } from '../lib/format'
import { Loading, ErrorBox } from '../components/ui.jsx'
import MaterialPlanning from './MaterialPlanning.jsx'
import AnimationPlanning from './AnimationPlanning.jsx'
import { useAuth } from '../lib/auth.jsx'

export default function Planning() {
  const { isClientCom } = useAuth()
  const [saved, setTab] = useState(() => sessionStorage.getItem('planning-tab') || 'events')
  // Super Bock commercial : uniquement le planning des animations
  const tab = isClientCom ? 'animations' : saved
  const pick = (t) => { sessionStorage.setItem('planning-tab', t); setTab(t) }
  return (
    <div className="page wide">
      <div className="tabs-inline">
        {!isClientCom && <button className={tab === 'events' ? 'active' : ''} onClick={() => pick('events')}>Planning des évènements</button>}
        {!isClientCom && <button className={tab === 'material' ? 'active' : ''} onClick={() => pick('material')}>Planning du matériel</button>}
        <button className={tab === 'animations' ? 'active' : ''} onClick={() => pick('animations')}>Planning des animations</button>
      </div>
      {tab === 'events' ? <EventsPlanning /> : tab === 'material' ? <MaterialPlanning /> : <AnimationPlanning />}
    </div>
  )
}

function EventsPlanning() {
  const nav = useNavigate()
  const { data, error } = useAsync(async () => {
    const [requests, sites] = await Promise.all([loadRequests(), loadSites()])
    return { requests, sites }
  })
  const [status, setStatus] = useState('')
  const [site, setSite] = useState('')
  const [showPast, setShowPast] = useState(true)
  const mobile = window.innerWidth < 760
  const { lang } = useLang()

  const events = useMemo(() => {
    if (!data) return []
    const ev = []
    const siteName = (id) => data.sites.find((s) => s.id === id)?.name || ''
    for (const r of data.requests) {
      if (r.status === 'annulee' || r.kind === 'animation') continue
      if (status && r.status !== status) continue
      if (!showPast && r.status === 'terminee') continue
      if (site && r.delivery_site_id !== site && r.pickup_site_id !== site) continue
      const color = statusInfo(r.status, r.kind).color
      if (r.kind === 'depot') {
        if (r.delivery_at) ev.push({ id: r.id + '-in', title: `📥 ${r.title} · ${t("dépôt Keemia")}`, start: r.delivery_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
        continue
      }
      if (r.period_mode === 'periode' && r.delivery_at && r.pickup_at && r.has_delivery && r.has_pickup) {
        ev.push({ id: r.id + '-p', title: `${r.title} · ${t("réservé")}`, start: r.delivery_at, end: r.pickup_at, allDay: false, display: 'block', backgroundColor: color + '33', borderColor: color, textColor: '#111', extendedProps: { id: r.id } })
      }
      if (r.kind === 'retrait') {
        if (r.delivery_at) ev.push({ id: r.id + '-d', title: `🏷 ${r.title} · ${t("retrait au dépôt")}`, start: r.delivery_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
        if (r.has_pickup && r.pickup_at) ev.push({ id: r.id + '-r', title: `↩ ${r.title} · ${t("retour au dépôt")}`, start: r.pickup_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
        continue
      }
      if (r.has_delivery && r.delivery_at) ev.push({ id: r.id + '-d', title: `🚚 ${r.title}${siteName(r.delivery_site_id) ? ' · ' + siteName(r.delivery_site_id) : ''}`, start: r.delivery_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
      if (r.has_pickup && r.pickup_at) ev.push({ id: r.id + '-r', title: `📦 ${r.title}${siteName(r.pickup_site_id) ? ' · ' + siteName(r.pickup_site_id) : ''}`, start: r.pickup_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
    }
    return ev
  }, [data, status, site, showPast])

  return (
    <div>
      <div className="toolbar">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous les statuts</option>
          {Object.entries(STATUS).filter(([k]) => k !== 'annulee').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">Tous les sites</option>
          {data?.sites.map((s) => <option key={s.id} value={s.id}>{s.favorite ? '⭐ ' : ''}{s.name}</option>)}
        </select>
        <label className="check small"><input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Afficher les demandes terminées</label>
      </div>
      <div className="legend">
        {Object.entries(STATUS).filter(([k]) => k !== 'annulee').map(([k, v]) => <span key={k}><i style={{ background: v.color }} />{v.label}</span>)}
        <span>🚚 livraison · 📦 récupération · 📥 livraison au dépôt · bande claire = période réservée</span>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="card calendar" data-no-translate>
          <FullCalendar
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin, multiMonthPlugin]}
            locale={lang === 'en' ? enLocale : lang === 'pt' ? ptLocale : frLocale}
            timeZone="Europe/Paris"
            initialView={mobile ? 'listThreeMonths' : 'threeMonths'}
            views={{
              threeMonths: { type: 'multiMonth', duration: { months: 3 }, multiMonthMaxColumns: 1, buttonText: lang === 'en' ? '3 months' : '3 mois' },
              listThreeMonths: { type: 'list', duration: { months: 3 }, buttonText: lang === 'en' ? 'List' : lang === 'pt' ? 'Lista' : 'Liste' },
            }}
            headerToolbar={mobile ? { left: 'prev,next', center: 'title', right: 'listThreeMonths,dayGridMonth' } : { left: 'prev,next today', center: 'title', right: 'threeMonths,dayGridMonth,timeGridWeek,listThreeMonths' }}
            height="auto"
            dayMaxEvents={4}
            events={events}
            eventClick={(info) => nav(`/demandes/${info.event.extendedProps.id}`)}
          />
        </div>
      )}
    </div>
  )
}
