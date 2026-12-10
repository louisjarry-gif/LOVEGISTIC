import { Link } from 'react-router-dom'
import { StatusBadge } from './ui.jsx'
import { fmtDateTime, personName } from '../lib/format'

export default function RequestCard({ r, sites, profiles, actions }) {
  const ds = sites?.[r.delivery_site_id]
  const ps = sites?.[r.pickup_site_id]
  const nb = r.request_lines?.reduce((s, l) => s + (l.qty_delivery || l.qty_pickup), 0)
  return (
    <div className="request-card">
      <Link to={`/demandes/${r.id}`} className="request-main">
        <div className="request-top">
          <strong>#{r.number} · {r.title}</strong>
          <StatusBadge status={r.status} />
        </div>
        <div className="request-meta">
          {r.has_delivery && <span>🚚 {fmtDateTime(r.delivery_at)}{ds && ` · ${ds.name}`}{r.delivery_installation && ' · installation'}</span>}
          {r.has_pickup && <span>📦 {fmtDateTime(r.pickup_at)}{ps && ` · ${ps.name}`}{r.pickup_uninstallation && ' · désinstallation'}</span>}
          <span className="muted">{r.request_lines?.length || 0} réf. · {nb} pièces · par {personName(profiles?.[r.created_by])} · {r.period_mode === 'periode' ? 'période' : 'ponctuelle'}</span>
          {r.modified_since_ack && <span className="tag-warn">Modifiée depuis la prise en compte</span>}
        </div>
      </Link>
      {actions && <div className="request-actions">{actions}</div>}
    </div>
  )
}
