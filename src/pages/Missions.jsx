import { supabase } from '../lib/supabase'
import { loadRequests, loadSites, loadProfiles } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import RequestCard from '../components/RequestCard.jsx'

// Régisseur : ses livraisons et ses récupérations en cours, et celles validées depuis moins de 24 h
export default function Missions() {
  const { profile } = useAuth()
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles, assigns] = await Promise.all([loadRequests(), loadSites(), loadProfiles(),
      supabase.from('request_assignments').select('request_id, regisseur_id, pickup_regisseur_id').then((x) => x.data || [])])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles, assigns: Object.fromEntries(assigns.map((a) => [a.request_id, a])) }
  })
  if (!data) return <div className="page"><ErrorBox error={error} /><Loading /></div>
  const mine = (r, k) => data.assigns[r.id]?.[k] === profile.id
  const todo = data.requests.filter((r) => r.status === 'en_livraison' && mine(r, 'regisseur_id'))
  const pickups = data.requests.filter((r) => r.status === 'livree' && mine(r, 'pickup_regisseur_id'))
  const done = data.requests.filter((r) => (r.status === 'livree' && mine(r, 'regisseur_id') && !mine(r, 'pickup_regisseur_id')) || (r.status === 'recuperee' && mine(r, 'pickup_regisseur_id')))
  const list = (l, empty) => (l.length === 0 ? <Empty>{empty}</Empty> : <div className="list">{l.map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} />)}</div>)
  return (
    <div className="page narrow">
      <h1>Mes missions</h1>
      <h2>À livrer</h2>
      {list(todo, 'Aucune livraison en cours.')}
      <h2>À récupérer</h2>
      {list(pickups, 'Aucune récupération à faire.')}
      <h2>Terminées (modifiables pendant 24 h)</h2>
      {list(done, 'Rien ces dernières 24 h.')}
    </div>
  )
}
