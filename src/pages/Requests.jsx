import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadRequests, loadSites, loadProfiles, loadTransfers } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { ACTIVE_STATUSES, PAST_STATUSES, STATUS, normalize, statusInfo } from '../lib/format'
import { StepsIcon, KeemiaIcon } from '../components/Icons.jsx'
import { useAuth } from '../lib/auth.jsx'
import { useNamedList, NamedListManager } from '../components/NamedList.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import RequestCard from '../components/RequestCard.jsx'

// Onglets : en cours (hors pré-réservations), pré-réservations, historique
const tabStatuses = (tab) => (tab === 'pre' ? ['reservation'] : tab === 'past' ? PAST_STATUSES : ACTIVE_STATUSES.filter((x) => x !== 'reservation'))

export default function Requests() {
  const [tab, setTab] = useState('active')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [kind, setKind] = useState('')
  const [managing, setManaging] = useState(false)
  const { readOnly, profile, isStaff, isClientCom } = useAuth()
  const [groups, reloadGroups] = useNamedList('groups')
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles, transfers] = await Promise.all([loadRequests(), loadSites(), loadProfiles(), isStaff ? loadTransfers() : {}])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles, transfers }
  })

  const list = useMemo(() => {
    if (!data) return []
    const statuses = tabStatuses(tab)
    const s = normalize(search)
    let l = data.requests.filter((r) => statuses.includes(r.status) && (!status || r.status === status) && (!group || r.group_id === group) && (!kind || (kind === 'animation' ? r.kind === 'animation' : kind === 'depot' ? r.kind === 'depot' : !['animation', 'depot'].includes(r.kind))))
    if (s) l = l.filter((r) => normalize(`${r.number} ${r.title} ${data.sites[r.delivery_site_id]?.name || ''} ${data.sites[r.pickup_site_id]?.name || ''}`).includes(s))
    if (tab === 'past') l = [...l].sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    return l
  }, [data, tab, status, search, group, kind])

  return (
    <div className="page">
      <div className="page-head">
        <h1><StepsIcon size={22} /> Demandes</h1>
        {!readOnly && (
          <div className="actions left">
            {!isClientCom && <Link to="/depot/nouvelle" className="btn keemia"><KeemiaIcon size={18} /> Annoncer une livraison au dépôt</Link>}
            <Link to="/animations" className="btn anim-btn">🎉 Demander une animation</Link>
            {!isClientCom && <Link to="/demandes/nouvelle" className="btn primary">+ Nouvelle demande</Link>}
          </div>
        )}
      </div>
      <div className="tabs-inline">
        <button className={tab === 'active' ? 'active' : ''} onClick={() => { setTab('active'); setStatus('') }}>En cours</button>
        <button className={tab === 'pre' ? 'active' : ''} onClick={() => { setTab('pre'); setStatus('') }}>Pré-réservations</button>
        <button className={tab === 'past' ? 'active' : ''} onClick={() => { setTab('past'); setStatus('') }}>Historique</button>
      </div>
      <div className="toolbar">
        <input className="search" type="search" placeholder="Rechercher (n°, nom, site)…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {!isClientCom && (
          <select value={kind} onChange={(e) => setKind(e.target.value)} title="Type de demande">
            <option value="">Tous les types</option>
            <option value="evenement">Événements</option>
            <option value="animation">Animations</option>
            {isStaff && <option value="depot">Livraisons au dépôt</option>}
          </select>
        )}
        <select value={group} onChange={(e) => setGroup(e.target.value)} title="Groupe de demandes">
          <option value="">Tous les groupes</option>
          {(groups || []).filter((g) => g.active).map((g) => <option key={g.id} value={g.id} data-no-translate>🎪 {g.name}</option>)}
        </select>
        {['client', 'client_com', 'chef_projet', 'admin'].includes(profile.role) && <button type="button" className="btn small ghost" onClick={() => setManaging(true)} title="Créer, renommer ou supprimer des groupes">Gérer les groupes</button>}
        {tab !== 'pre' && (
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tous les statuts</option>
            {tabStatuses(tab).map((s) => <option key={s} value={s}>{(kind === 'animation' ? statusInfo(s, 'animation') : STATUS[s]).label}</option>)}
          </select>
        )}
      </div>
      <ErrorBox error={error} />
      {managing && <NamedListManager kind="groups" items={groups} onChanged={reloadGroups} onClose={() => setManaging(false)} />}
      {!data ? <Loading /> : list.length === 0 ? <Empty>Aucune demande ici.</Empty> : (
        <div className="list">
          {list.map((r) => (
            <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} transfer={!!data.transfers[r.id]}
              actions={r.kind === 'depot' || readOnly ? null : <Link className="btn small ghost" to={r.kind === 'animation' ? `/animations/demande?from=${r.id}` : `/demandes/nouvelle?from=${r.id}`}>Dupliquer</Link>} />
          ))}
        </div>
      )}
    </div>
  )
}
