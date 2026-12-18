import { supabase, q } from '../lib/supabase'
import { loadSites, loadProfiles } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import RequestCard from '../components/RequestCard.jsx'
import { AnimIcon } from '../components/Icons.jsx'

// Animateur / animatrice : les animations qui lui sont confiées
export default function MyAnimations() {
  const { profile } = useAuth()
  const { data, error } = useAsync(async () => {
    const [requests, sites, profiles] = await Promise.all([
      q(supabase.from('requests').select('*, request_lines(id, article_id, unit_id, qty_delivery, qty_pickup, prepared)').eq('kind', 'animation').eq('animateur_id', profile.id).neq('status', 'annulee').order('delivery_at')),
      loadSites(), loadProfiles(),
    ])
    return { requests, sites: Object.fromEntries(sites.map((s) => [s.id, s])), profiles }
  })
  if (!data) return <div className="page"><ErrorBox error={error} /><Loading /></div>
  const by = (st) => data.requests.filter((r) => st.includes(r.status))
  const section = (title, list, empty) => (
    <>
      <h2>{title}</h2>
      {list.length === 0 ? <Empty>{empty}</Empty> : <div className="list">{list.map((r) => <RequestCard key={r.id} r={r} sites={data.sites} profiles={data.profiles} />)}</div>}
    </>
  )
  return (
    <div className="page narrow">
      <h1><AnimIcon size={28} /> Mes animations</h1>
      {section('Matériel à récupérer au dépôt', by(['preparee']), 'Rien à récupérer pour l\'instant.')}
      {section('En cours : retour à déclarer', by(['livree']), 'Aucune animation en cours.')}
      {section('À venir', by(['en_demande', 'en_preparation']), 'Aucune animation à venir.')}
      {section('Terminées', [...by(['recuperee', 'terminee'])].reverse(), 'Aucune animation terminée.')}
    </div>
  )
}
