import { loadRequests, loadSites, loadProfiles } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import RequestCard from '../components/RequestCard.jsx'

// Régisseur : ses livraisons en cours, et celles validées depuis moins de 24 h
export default function Missions() {
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles] = await Promise.all([loadRequests(), loadSites(), loadProfiles()])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles }
  })
  if (!data) return <div className="page"><ErrorBox error={error} /><Loading /></div>
  const todo = data.requests.filter((r) => r.status === 'en_livraison')
  const done = data.requests.filter((r) => r.status === 'livree')
  return (
    <div className="page narrow">
      <h1>Mes livraisons</h1>
      <h2>À livrer</h2>
      {todo.length === 0 ? <Empty>Aucune livraison en cours.</Empty> : <div className="list">{todo.map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} />)}</div>}
      <h2>Terminées (modifiables pendant 24 h)</h2>
      {done.length === 0 ? <Empty>Rien ces dernières 24 h.</Empty> : <div className="list">{done.map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} />)}</div>}
    </div>
  )
}
