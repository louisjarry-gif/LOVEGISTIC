import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import listPlugin from '@fullcalendar/list'
import frLocale from '@fullcalendar/core/locales/fr'
import { loadRequests, loadSites } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { STATUS } from '../lib/format'
import { Loading, ErrorBox } from '../components/ui.jsx'

export default function Planning() {
  const nav = useNavigate()
  const { data, error } = useAsync(async () => {
    const [requests, sites] = await Promise.all([loadRequests(), loadSites()])
    return { requests, sites }
  })
  const [status, setStatus] = useState('')
  const [site, setSite] = useState('')
  const [showPast, setShowPast] = useState(true)
  const mobile = window.innerWidth < 760

  const events = useMemo(() => {
    if (!data) return []
    const ev = []
    const siteName = (id) => data.sites.find((s) => s.id === id)?.name || ''
    for (const r of data.requests) {
      if (r.status === 'annulee') continue
      if (status && r.status !== status) continue
      if (!showPast && r.status === 'terminee') continue
      if (site && r.delivery_site_id !== site && r.pickup_site_id !== site) continue
      const color = STATUS[r.status]?.color
      if (r.period_mode === 'periode' && r.delivery_at && r.pickup_at && r.has_delivery && r.has_pickup) {
        ev.push({ id: r.id + '-p', title: `#${r.number} ${r.title} · réservé`, start: r.delivery_at, end: r.pickup_at, allDay: false, display: 'block', backgroundColor: color + '33', borderColor: color, textColor: '#111', extendedProps: { id: r.id } })
      }
      if (r.has_delivery && r.delivery_at) ev.push({ id: r.id + '-d', title: `🚚 #${r.number} ${r.title}${siteName(r.delivery_site_id) ? ' · ' + siteName(r.delivery_site_id) : ''}`, start: r.delivery_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
      if (r.has_pickup && r.pickup_at) ev.push({ id: r.id + '-r', title: `📦 #${r.number} ${r.title}${siteName(r.pickup_site_id) ? ' · ' + siteName(r.pickup_site_id) : ''}`, start: r.pickup_at, backgroundColor: color, borderColor: color, extendedProps: { id: r.id } })
    }
    return ev
  }, [data, status, site, showPast])

  return (
    <div className="page">
      <h1>Planning</h1>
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
        <span>🚚 livraison · 📦 récupération · bande claire = période réservée</span>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="card calendar">
          <FullCalendar
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin]}
            locale={frLocale}
            timeZone="Europe/Paris"
            initialView={mobile ? 'listMonth' : 'dayGridMonth'}
            headerToolbar={mobile ? { left: 'prev,next', center: 'title', right: 'listMonth,dayGridMonth' } : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,listMonth' }}
            buttonText={{ listMonth: 'Liste' }}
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
