import { Link } from 'react-router-dom'
import { StatusBadge } from './ui.jsx'
import { DeliveryIcon, PickupIcon, RequestSteps, ParcelIcon } from './Icons.jsx'
import { fmtDateTime, personName } from '../lib/format'

// Date utile d'une demande : la récupération une fois livrée, sinon la livraison
export const keyDate = (r) => (['livree', 'recuperee'].includes(r.status) || !r.has_delivery ? r.pickup_at || r.delivery_at : r.delivery_at || r.pickup_at)

export default function RequestCard({ r, sites, profiles, actions, compact }) {
  const ds = sites?.[r.delivery_site_id]
  const ps = sites?.[r.pickup_site_id]
  const nb = r.request_lines?.reduce((s, l) => s + (l.qty_delivery || l.qty_pickup), 0)
  if (compact) {
    const pickupSide = keyDate(r) === r.pickup_at && r.pickup_at && (r.status === 'livree' || r.status === 'recuperee' || !r.has_delivery)
    const site = pickupSide ? ps : ds
    return (
      <Link to={`/demandes/${r.id}`} className="request-card compact">
        <strong className="rc-title">{r.title}</strong>
        <span className="rc-meta">
          {r.kind === 'depot' ? <ParcelIcon size={15} /> : pickupSide ? <PickupIcon size={16} /> : <DeliveryIcon size={16} />}
          {' '}{fmtDateTime(keyDate(r))}{site && ` · ${site.name}`}
        </span>
        <span className="rc-meta muted">{r.request_lines?.length || 0} réf. · {nb} pièces{r.modified_since_ack && <span className="tag-warn">Modifiée</span>}</span>
      </Link>
    )
  }
  return (
    <div className="request-card">
      <Link to={`/demandes/${r.id}`} className="request-main">
        <div className="request-top">
          <strong>{r.title}</strong>
          <StatusBadge status={r.status} kind={r.kind} />
        </div>
        <div className="request-meta">
          {r.kind === 'depot' && <span className="depot-tag"><ParcelIcon size={16} /> Livraison au dépôt Keemia · arrivée prévue {fmtDateTime(r.delivery_at)}</span>}
          {r.kind !== 'depot' && r.has_delivery && <span><DeliveryIcon size={18} /> {fmtDateTime(r.delivery_at)}{ds && ` · ${ds.name}`}{r.delivery_installation && ' · installation'}</span>}
          {r.kind !== 'depot' && r.has_pickup && <span><PickupIcon size={18} /> {fmtDateTime(r.pickup_at)}{ps && ` · ${ps.name}`}{r.pickup_uninstallation && ' · désinstallation'}</span>}
          <span className="muted">{r.request_lines?.length || 0} réf. · {nb} pièces · par {personName(profiles?.[r.created_by])} · {r.kind === 'depot' ? '' : r.period_mode === 'periode' ? 'période' : 'ponctuelle'}</span>
          <RequestSteps status={r.status} hasDelivery={r.has_delivery} kind={r.kind} />
          {r.modified_since_ack && <span className="tag-warn">Modifiée depuis la prise en compte</span>}
        </div>
      </Link>
      {actions && <div className="request-actions">{actions}</div>}
    </div>
  )
}
