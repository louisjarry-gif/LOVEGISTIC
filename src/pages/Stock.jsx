import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useStock } from '../lib/data'
import { articleName, catLabel, normalize } from '../lib/format'
import { Loading, ErrorBox, Thumb } from '../components/ui.jsx'

export default function Stock() {
  const { data, error } = useStock()
  const nav = useNavigate()
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')
  const [onlyAlert, setOnlyAlert] = useState(false)
  const [onlyPending, setOnlyPending] = useState(false)

  const categories = useMemo(() => data ? [...new Set(data.list.map((a) => a.category))].sort() : [], [data])
  const list = useMemo(() => (data?.list || []).filter((a) => {
    if (onlyPending && !a.pending) return false
    if (cat && a.category !== cat) return false
    if (onlyAlert && !a.alert) return false
    const s = normalize(search)
    return !s || normalize(`${a.name_fr} ${a.name_en} ${a.name_pt} ${a.reference} ${a.subcategory}`).includes(s)
  }).sort((x, y) => y.pending - x.pending), [data, search, cat, onlyAlert, onlyPending])
  const pendingCount = data?.list.filter((a) => a.pending).length || 0
  const alerts = data?.list.filter((a) => a.alert).length || 0

  return (
    <div className="page">
      <div className="page-head">
        <h1>Stock</h1>
        <div className="actions"><button className={'btn' + (onlyPending ? ' primary' : '')} onClick={() => setOnlyPending(!onlyPending)}>🆕 Articles proposés à valider{pendingCount > 0 && <span className="count-pill">{pendingCount}</span>}</button>
        <Link className="btn primary" to="/stock/nouveau">+ Nouvel article</Link></div>
      </div>
      {alerts > 0 && <div className="error-box" onClick={() => setOnlyAlert(true)} style={{ cursor: 'pointer' }}>❗ {alerts} article(s) sous leur seuil d'alerte.</div>}
      {pendingCount > 0 && <div className="warn-box" onClick={() => setOnlyPending(true)} style={{ cursor: 'pointer' }}>🆕 {pendingCount} nouvel(s) article(s) proposé(s) par le client, à valider.</div>}
      <div className="toolbar">
        <input className="search" type="search" placeholder="Rechercher (nom, référence)…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Toutes catégories</option>
          {categories.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
        </select>
        <label className="check small"><input type="checkbox" checked={onlyAlert} onChange={(e) => setOnlyAlert(e.target.checked)} /> Alertes seulement</label>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="table-wrap">
          <table className="table stock-table">
            <thead><tr><th></th><th>Article</th><th>Catégorie</th><th className="num">Bon</th><th className="num">Moyen</th><th className="num">Mauvais</th><th className="num">HS</th><th className="num">Total dispo</th><th className="num">Seuil</th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className={a.alert ? 'row-alert' : ''} onClick={() => nav(`/stock/${a.id}`)}>
                  <td><Thumb photos={a.photos} size={40} /></td>
                  <td>{a.alert && <b className="alert-mark">! </b>}<strong>{articleName(a)}</strong>{a.individualized && <span className="tag">individualisé</span>}{a.pending && <span className="tag-warn">À valider</span>}<div className="muted small">{a.reference}</div></td>
                  <td className="small">{catLabel(a.category)}<div className="muted">{a.subcategory}</div></td>
                  <td className="num">{a.stock.good}</td><td className="num">{a.stock.medium}</td><td className="num">{a.stock.bad}</td><td className="num">{a.stock.hs}</td>
                  <td className="num"><b>{a.total}</b></td>
                  <td className="num muted">{a.alert_threshold ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
