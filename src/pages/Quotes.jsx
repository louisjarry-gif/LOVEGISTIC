import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { DevisIcon } from '../components/Icons.jsx'
import { useAuth } from '../lib/auth.jsx'
import { QUOTE_STATUS, fmtEur, fmtDateTime } from '../lib/format'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import { useNamedList, NamedListManager } from '../components/NamedList.jsx'

// Onglet Devis : en cours, modifiés, passés
export default function Quotes() {
  const { canQuote: isStaff, profile } = useAuth()
  const [tab, setTab] = useState('encours')
  const [budget, setBudget] = useState('')
  const [managing, setManaging] = useState(false)
  const [budgets, reloadBudgets] = useNamedList('budgets')
  const { data, error } = useAsync(() => q(supabase.from('quotes').select('*, requests(number, title, budget_id)').order('updated_at', { ascending: false })))
  // Total des devis validés par budget
  const totals = useMemo(() => {
    const t = {}
    for (const x of data || []) if (x.status === 'validee') { const b = x.requests?.budget_id || 'none'; t[b] = (t[b] || 0) + (+x.total_ht || 0) }
    return t
  }, [data])

  const groups = useMemo(() => {
    const g = { brouillon: [], encours: [], modifies: [], passes: [] }
    for (const x of data || []) {
      if (budget && (x.requests?.budget_id || 'none') !== budget) continue
      if (x.status === 'brouillon') g.brouillon.push(x)
      else if (x.status === 'a_valider_sb') (x.replaces ? g.modifies : g.encours).push(x)
      else g.passes.push(x)
    }
    return g
  }, [data, budget])

  const tabs = [
    isStaff && ['brouillon', 'Brouillons'],
    ['encours', 'En cours de validation'],
    ['modifies', 'Modifiés (nouvelle version)'],
    ['passes', 'Validés'],
  ].filter(Boolean)
  const list = groups[tab] || []

  return (
    <div className="page">
      <div className="page-head">
        <h1><DevisIcon size={30} /> Devis</h1>
        {['client', 'chef_projet', 'admin'].includes(profile.role) && <button className="btn small ghost" onClick={() => setManaging(true)}>Gérer les budgets</button>}
      </div>
      <p className="muted small">Total des devis validés par budget (clique pour filtrer) :</p>
      <div className="budget-totals">
        <button className={'budget-chip' + (!budget ? ' active' : '')} onClick={() => setBudget('')}>Tous les budgets<b>{fmtEur(Object.values(totals).reduce((a, b) => a + b, 0))}</b><small>HT validé</small></button>
        {(budgets || []).filter((b) => b.active || totals[b.id]).map((b) => (
          <button key={b.id} className={'budget-chip' + (budget === b.id ? ' active' : '')} onClick={() => setBudget(budget === b.id ? '' : b.id)}><span data-no-translate>{b.name}</span><b>{fmtEur(totals[b.id] || 0)}</b><small>HT validé</small></button>
        ))}
        {totals.none > 0 && <button className={'budget-chip' + (budget === 'none' ? ' active' : '')} onClick={() => setBudget(budget === 'none' ? '' : 'none')}>Sans budget<b>{fmtEur(totals.none)}</b><small>HT validé</small></button>}
      </div>
      {managing && <NamedListManager kind="budgets" items={budgets} onChanged={reloadBudgets} onClose={() => setManaging(false)} extra={(b) => <span className="muted small nowrap">{fmtEur(totals[b.id] || 0)}</span>}
        detail={(b, run) => <BudgetValidators b={b} run={run} />} />}
      <div className="tabs-inline">
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l} <small>{groups[k].length}</small></button>)}
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : list.length === 0 ? <Empty>Aucun devis ici.</Empty> : (
        <div className="list">
          {list.map((x) => (
            <Link key={x.id} to={`/devis/${x.id}`} className="request-card quote-card">
              <div className="request-top">
                <strong>{x.requests?.title} <span className="muted">· v{x.version}</span></strong>
                <span className="status" style={{ background: QUOTE_STATUS[x.status].color }}>{QUOTE_STATUS[x.status].label}</span>
              </div>
              <div className="request-meta">
                <span><b>{fmtEur(x.total_ht)}</b> HT</span>
                {x.requests?.budget_id && <span className="muted">💶 <span data-no-translate>{budgets?.find((b) => b.id === x.requests.budget_id)?.name}</span></span>}
                <span className="muted">Mis à jour le {fmtDateTime(x.updated_at)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

// Emails des valideurs Super Bock propres à chaque budget
function BudgetValidators({ b, run }) {
  const [v, setV] = useState((b.validators || []).join(', '))
  const save = () => {
    const list = v.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    const bad = list.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
    if (bad.length) { alert(`Email invalide : ${bad.join(', ')}`); return }
    if (list.join(',') !== (b.validators || []).join(',')) run(supabase.from('budgets').update({ validators: list }).eq('id', b.id))
  }
  return (
    <label className="small validators-field">✉️ Valideurs des devis de ce budget
      <input value={v} onChange={(e) => setV(e.target.value)} onBlur={save} placeholder="prenom.nom@superbock.pt, autre@superbock.pt" />
    </label>
  )
}
