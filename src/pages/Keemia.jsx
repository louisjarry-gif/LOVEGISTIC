import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { loadRequests, loadSites, loadProfiles, loadStock, loadTransfers } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { STATUS } from '../lib/format'
import { Loading, ErrorBox } from '../components/ui.jsx'
import RequestCard, { keyDate } from '../components/RequestCard.jsx'

const COLUMNS = [
  { status: 'en_demande', todo: 'À prendre en compte' },
  { status: 'en_preparation', todo: 'À préparer' },
  { status: 'preparee', todo: 'À livrer (choisir régisseur et véhicule)' },
  { status: 'en_livraison', todo: 'En cours de livraison' },
  { status: 'livree', todo: 'Sur site (à récupérer)' },
  { status: 'recuperee', todo: 'Retour à contrôler' },
  { status: 'depot', todo: 'Arrivages au dépôt à réceptionner', color: '#0f766e' },
]

export default function Keemia() {
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles, stock, transfers] = await Promise.all([loadRequests(['reservation', ...COLUMNS.map((c) => c.status).filter((s) => s !== 'depot')]), loadSites(), loadProfiles(), loadStock(), loadTransfers()])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles, alerts: stock.list.filter((a) => a.alert), transfers }
  })
  const byStatus = useMemo(() => {
    const g = {}
    for (const r of data?.requests || []) (g[r.kind === 'depot' ? 'depot' : r.status] ||= []).push(r)
    const t = (r) => (keyDate(r) ? new Date(keyDate(r)).getTime() : Infinity)
    for (const k of Object.keys(g)) g[k].sort((a, b) => t(a) - t(b))
    return g
  }, [data])

  if (!data) return <div className="page"><ErrorBox error={error} /><Loading /></div>
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const week = new Date(today.getTime() + 7 * 864e5)
  const soon = data.requests.filter((r) => r.status !== 'reservation' && [r.delivery_at, r.pickup_at].some((d) => d && new Date(d) >= today && new Date(d) < week))

  return (
    <div className="page">
      <h1>Suivi logistique Keemia</h1>
      {Object.keys(data.transfers).length > 0 && <div className="warn-box">⇄ {Object.keys(data.transfers).length} demande(s) puisent dans un autre dépôt : prévois les transferts avant la préparation (repère « Transfert »).</div>}
      <div className="kpis">
        {COLUMNS.map((c) => <a key={c.status} href={`#col-${c.status}`} className="kpi" style={{ borderColor: c.color || STATUS[c.status].color }}><b>{byStatus[c.status]?.length || 0}</b><span>{c.todo}</span></a>)}
        <div className="kpi" style={{ borderColor: STATUS.reservation.color }}><b>{byStatus.reservation?.length || 0}</b><span>Pré-réservations SuperBock</span></div>
        <Link to="/stock" className="kpi" style={{ borderColor: '#dc2626' }}><b>{data.alerts.length}</b><span>Alertes de stock</span></Link>
      </div>
      {soon.length > 0 && (
        <section>
          <h2>Cette semaine</h2>
          <div className="soon-grid">{[...soon].sort((a, b) => new Date(keyDate(a)) - new Date(keyDate(b))).map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} compact />)}</div>
        </section>
      )}
      <div className="board">
        {COLUMNS.map((c) => (
          <section key={c.status} id={`col-${c.status}`} className="board-col">
            <h3 style={{ borderColor: c.color || STATUS[c.status].color }}>{c.todo} <small>{byStatus[c.status]?.length || 0}</small></h3>
            <div className="board-scroll">
              {(byStatus[c.status] || []).map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} compact transfer={!!data.transfers[r.id]} />)}
              {!byStatus[c.status]?.length && <p className="muted small">Rien pour l'instant.</p>}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
