import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q, humanError } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { loadProfiles } from '../lib/data'
import { fmtEur, fmtDate, fmtDateTime, fmtM2, fmtPallets, personName, PALLET_M2 } from '../lib/format'
import { Loading, ErrorBox, Empty } from '../components/ui.jsx'
import { currentLocale } from '../lib/i18n.jsx'

// Refacturation : pic mensuel de stockage + devis signés, à affecter dans FMP
export default function Refacturation() {
  const { readOnly } = useAuth()
  const [tab, setTab] = useState('active')
  const [error, setError] = useState(null)
  const { data, error: loadError, reload } = useAsync(async () => {
    const [months, quotes, profiles] = await Promise.all([
      q(supabase.from('storage_months').select('*').order('month', { ascending: false })),
      q(supabase.from('quotes').select('id, version, total_ht, sb_validated_at, fmp_at, fmp_by, request_id, requests(title, budgets(name))').eq('status', 'validee').order('sb_validated_at', { ascending: false })),
      loadProfiles(),
    ])
    return { months, quotes, profiles }
  })
  async function mark(kind, id, done) {
    setError(null)
    const { error } = await supabase.rpc('set_fmp', { p_kind: kind, p_id: id, p_done: done })
    if (error) setError(humanError(error)); else reload()
  }
  if (!data) return <div className="page"><ErrorBox error={loadError} /><Loading /></div>
  const active = tab === 'active'
  const thisMonth = new Date().toISOString().slice(0, 7)
  const months = data.months.filter((m) => !!m.fmp_at !== active)
  const quotes = data.quotes.filter((x) => !!x.fmp_at !== active)
  const monthLabel = (d) => new Date(d + 'T12:00:00').toLocaleDateString(currentLocale(), { month: 'long', year: 'numeric' })
  const cost = (m) => { const st = m.settings || {}; return (+m.peak_m2 || 0) * (+st.rate_m2 || 0) + (+m.peak_m2 || 0) / PALLET_M2 * (+st.rate_pallet || 0) }
  const Check = ({ kind, id, row }) => (
    <label className="check small" title={row.fmp_at ? `Affecté le ${fmtDateTime(row.fmp_at)} par ${personName(data.profiles[row.fmp_by])}` : ''}>
      <input type="checkbox" checked={!!row.fmp_at} disabled={readOnly} onChange={(e) => mark(kind, id, e.target.checked)} /> Affecté dans FMP
    </label>
  )

  return (
    <div className="page">
      <div className="page-head"><h1>🧾 Refacturation</h1></div>
      <p className="muted small">Coche « Affecté dans FMP » une fois le montant saisi dans FMP sous le code opération du client : la ligne passe dans l'historique.</p>
      <ErrorBox error={error} />
      <div className="tabs-inline">
        <button className={active ? 'active' : ''} onClick={() => setTab('active')}>À refacturer <small>{data.months.filter((m) => !m.fmp_at).length + data.quotes.filter((x) => !x.fmp_at).length}</small></button>
        <button className={!active ? 'active' : ''} onClick={() => setTab('history')}>Historique de refacturation</button>
      </div>

      <div className="card">
        <h3>📐 Stockage (pic mensuel de surface)</h3>
        {months.length === 0 ? <Empty>Rien ici.</Empty> : (
          <div className="table-wrap">
            <table className="table refac-table">
              <thead><tr><th>Mois</th><th className="num">Pic de surface</th><th className="num">Palettes</th><th>Atteint le</th><th className="num">Coût HT</th><th></th></tr></thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month}>
                    <td><strong>{monthLabel(m.month)}</strong>{m.month.slice(0, 7) === thisMonth && <span className="tag">en cours</span>}</td>
                    <td className="num">{fmtM2(m.peak_m2)}</td>
                    <td className="num">{fmtPallets(m.peak_m2)}</td>
                    <td className="small">{fmtDate(m.peak_at)}</td>
                    <td className="num">{cost(m) > 0 ? fmtEur(cost(m)) : '—'}</td>
                    <td className="chk"><Check kind="storage" id={m.month} row={m} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>💶 Devis signés</h3>
        {quotes.length === 0 ? <Empty>Rien ici.</Empty> : (
          <div className="table-wrap">
            <table className="table refac-table">
              <thead><tr><th>Demande</th><th>Budget</th><th>Devis</th><th>Signé le</th><th className="num">Montant HT</th><th></th></tr></thead>
              <tbody>
                {quotes.map((x) => (
                  <tr key={x.id}>
                    <td><Link to={`/demandes/${x.request_id}`}><strong data-no-translate>{x.requests?.title}</strong></Link></td>
                    <td className="small" data-no-translate>{x.requests?.budgets?.name || '—'}</td>
                    <td><Link to={`/devis/${x.id}`}>v{x.version}</Link></td>
                    <td className="small">{fmtDate(x.sb_validated_at)}</td>
                    <td className="num"><b>{fmtEur(x.total_ht)}</b></td>
                    <td className="chk"><Check kind="quote" id={x.id} row={x} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {quotes.length > 0 && <p className="small muted">Total : <b>{fmtEur(quotes.reduce((s, x) => s + (+x.total_ht || 0), 0))}</b> HT</p>}
      </div>
    </div>
  )
}
