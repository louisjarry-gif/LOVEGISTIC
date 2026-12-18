import { Link } from 'react-router-dom'
import { StatusBadge } from './ui.jsx'
import { DeliveryIcon, PickupIcon, RequestSteps, KeemiaIcon, WarehouseIcon, AnimIcon } from './Icons.jsx'
import { fmtDateTime, personName, fmtDates } from '../lib/format'
import { useAuth } from '../lib/auth.jsx'

// Date utile d'une demande : la récupération une fois livrée, sinon la livraison
export const keyDate = (r) => (r.kind === 'animation' ? (r.animation_dates?.[0] ? r.animation_dates[0] + 'T12:00:00' : r.delivery_at) : ['livree', 'recuperee'].includes(r.status) || !r.has_delivery ? r.pickup_at || r.delivery_at : r.delivery_at || r.pickup_at)

const groupName = (r) => (r.request_groups?.name ? ` · 🎪 ${r.request_groups.name}` : '')

export default function RequestCard({ r, sites, profiles, actions, compact, transfer }) {
  const showDepot = useAuth().isStaff // les dépôts ne concernent que Keemia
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
          {r.kind === 'animation' ? <AnimIcon size={16} /> : r.kind === 'depot' ? <KeemiaIcon size={14} /> : r.kind === 'retrait' ? <KeemiaIcon size={14} /> : pickupSide ? <PickupIcon size={16} /> : <DeliveryIcon size={16} />}
          {' '}{r.kind === 'animation' ? fmtDates(r.animation_dates) : fmtDateTime(keyDate(r))}{site && ` · ${site.name}`}
        </span>
        <span className="rc-meta muted">{r.request_lines?.length || 0} réf. · {nb} pièces{r.modified_since_ack && <span className="tag-warn">Modifiée</span>}{transfer && <span className="transfer-tag" title="Du matériel est dans un autre dépôt">⇄ Transfert</span>}</span>
      </Link>
    )
  }
  return (
    <div className="request-card">
      <Link to={`/demandes/${r.id}`} className="request-main">
        <div className="request-top">
          <strong>{r.title}</strong>
          <span>{transfer && <span className="transfer-tag" title="Du matériel est dans un autre dépôt">⇄ Transfert entre dépôts</span>} <StatusBadge status={r.status} kind={r.kind} /></span>
        </div>
        <div className="request-meta">
          {r.kind === 'depot' && <span className="depot-tag"><KeemiaIcon size={15} /> Livraison au dépôt {r.depots?.name || 'Keemia'} · arrivée prévue {fmtDateTime(r.delivery_at)}</span>}
          {r.kind === 'retrait' && <span className="depot-tag"><WarehouseIcon size={18} /> Mise à disposition au dépôt{showDepot && r.depots?.name ? ` ${r.depots.name}` : ''} · {fmtDateTime(r.delivery_at)}{r.has_pickup && <> · retour {fmtDateTime(r.pickup_at)}</>}</span>}
          {r.kind === 'animation' && <span className="depot-tag anim-tag"><AnimIcon size={18} /> Animation · {fmtDates(r.animation_dates)}{ds && ` · ${ds.name}`}</span>}
          {r.kind === 'evenement' && r.has_delivery && <span><DeliveryIcon size={18} /> {fmtDateTime(r.delivery_at)}{ds && ` · ${ds.name}`}{r.delivery_installation && ' · installation'}</span>}
          {r.kind === 'evenement' && r.has_pickup && <span><PickupIcon size={18} /> {fmtDateTime(r.pickup_at)}{ps && ` · ${ps.name}`}{r.pickup_uninstallation && ' · désinstallation'}</span>}
          <span className="muted">{r.request_lines?.length || 0} réf. · {nb} pièces · par {personName(profiles?.[r.created_by])} · {r.kind === 'depot' ? '' : r.kind === 'animation' ? 'animation' : r.kind === 'retrait' ? 'retrait au dépôt' : r.period_mode === 'periode' ? 'événement périodique' : 'ponctuelle'}{groupName(r)}</span>
          <RequestSteps status={r.status} hasDelivery={r.has_delivery} kind={r.kind} />
          {r.modified_since_ack && <span className="tag-warn">Modifiée depuis la prise en compte</span>}
        </div>
      </Link>
      {actions && <div className="request-actions">{actions}</div>}
    </div>
  )
}
