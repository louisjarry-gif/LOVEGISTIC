import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadRequests, loadSites, loadProfiles } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { ACTIVE_STATUSES, PAST_STATUSES, STATUS, normalize } from '../lib/format'
import { StepsIcon, ParcelIcon } from '../components/Icons.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import RequestCard from '../components/RequestCard.jsx'

export default function Requests() {
  const [tab, setTab] = useState('active')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles] = await Promise.all([loadRequests(), loadSites(), loadProfiles()])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles }
  })

  const list = useMemo(() => {
    if (!data) return []
    const statuses = tab === 'active' ? ACTIVE_STATUSES : PAST_STATUSES
    const s = normalize(search)
    let l = data.requests.filter((r) => statuses.includes(r.status) && (!status || r.status === status))
    if (s) l = l.filter((r) => normalize(`${r.number} ${r.title} ${data.sites[r.delivery_site_id]?.name || ''} ${data.sites[r.pickup_site_id]?.name || ''}`).includes(s))
    if (tab === 'past') l = [...l].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    return l
  }, [data, tab, status, search])

  return (
    <div className="page">
      <div className="page-head">
        <h1><StepsIcon size={22} /> Demandes</h1>
        <div className="actions left">
          <Link to="/depot/nouvelle" className="btn"><ParcelIcon size={16} /> Annoncer une livraison au dépôt</Link>
          <Link to="/demandes/nouvelle" className="btn primary">+ Nouvelle demande</Link>
        </div>
      </div>
      <div className="tabs-inline">
        <button className={tab === 'active' ? 'active' : ''} onClick={() => { setTab('active'); setStatus('') }}>En cours</button>
        <button className={tab === 'past' ? 'active' : ''} onClick={() => { setTab('past'); setStatus('') }}>Historique</button>
      </div>
      <div className="toolbar">
        <input className="search" type="search" placeholder="Rechercher (n°, nom, site)…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Tous les statuts</option>
          {(tab === 'active' ? ACTIVE_STATUSES : PAST_STATUSES).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : list.length === 0 ? <Empty>Aucune demande ici.</Empty> : (
        <div className="list">
          {list.map((r) => (
            <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles}
              actions={r.kind === 'depot' ? null : <Link className="btn small ghost" to={`/demandes/nouvelle?from=${r.id}`}>Dupliquer</Link>} />
          ))}
        </div>
      )}
    </div>
  )
}
