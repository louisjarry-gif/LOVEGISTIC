import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { QUOTE_STATUS, fmtEur, fmtDateTime } from '../lib/format'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'

// Onglet Devis : en cours, modifiés, passés
export default function Quotes() {
  const { isStaff } = useAuth()
  const [tab, setTab] = useState('encours')
  const { data, error } = useAsync(() => q(supabase.from('quotes').select('*, requests(number, title)').order('updated_at', { ascending: false })))

  const groups = useMemo(() => {
    const g = { brouillon: [], encours: [], modifies: [], passes: [] }
    for (const x of data || []) {
      if (x.status === 'brouillon') g.brouillon.push(x)
      else if (x.status === 'a_valider_sb') (x.replaces ? g.modifies : g.encours).push(x)
      else g.passes.push(x)
    }
    return g
  }, [data])

  const tabs = [
    isStaff && ['brouillon', 'Brouillons'],
    ['encours', 'En cours de validation'],
    ['modifies', 'Modifiés (nouvelle version)'],
    ['passes', 'Passés'],
  ].filter(Boolean)
  const list = groups[tab] || []

  return (
    <div className="page">
      <h1>💶 Devis</h1>
      <div className="tabs-inline">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l} <small>{groups[k].length}</small></button>)}
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : list.length === 0 ? <Empty>Aucun devis ici.</Empty> : (
        <div className="list">
          {list.map((x) => (
            <Link key={x.id} to={`/devis/${x.id}`} className="request-card quote-card">
              <div className="request-top">
                <strong>#{x.requests?.number} · {x.requests?.title} <span className="muted">· v{x.version}</span></strong>
                <span className="status" style={{ background: QUOTE_STATUS[x.status].color }}>{QUOTE_STATUS[x.status].label}</span>
              </div>
              <div className="request-meta">
                <span><b>{fmtEur(x.total_ht)}</b> HT</span>
                <span className="muted">Mis à jour le {fmtDateTime(x.updated_at)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
