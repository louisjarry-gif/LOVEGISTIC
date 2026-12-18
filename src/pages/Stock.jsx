import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useStock } from '../lib/data'
import { supabase } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { KitIcon } from '../components/Icons.jsx'
import { useAuth } from '../lib/auth.jsx'
import { articleName, catLabel, normalize, fmtM2, fmtPallets, fmtEur } from '../lib/format'
import { Loading, ErrorBox, Thumb } from '../components/ui.jsx'

export default function Stock() {
  const { data, error } = useStock()
  const { isStaff } = useAuth()
  const { data: area } = useAsync(() => supabase.rpc('storage_summary').then((r) => r.data))
  const nav = useNavigate()
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')
  const [sub, setSub] = useState('')
  const [depot, setDepot] = useState('')
  const [onlyAlert, setOnlyAlert] = useState(false)
  const [onlyPending, setOnlyPending] = useState(false)
  const [onlyNoArea, setOnlyNoArea] = useState(false)
  const [onlyKits, setOnlyKits] = useState(false)
  const [resv, setResv] = useState({}) // coches « Réservable » modifiées depuis la liste
  const isResv = (a) => resv[a.id] ?? !!a.reservable
  async function toggleResv(a, v) {
    setResv((x) => ({ ...x, [a.id]: v }))
    const { error: e } = await supabase.from('articles').update({ reservable: v }).eq('id', a.id)
    if (e) setResv((x) => ({ ...x, [a.id]: !v }))
  }

  const categories = useMemo(() => data ? [...new Set(data.list.map((a) => a.category))].sort() : [], [data])
  const subcats = useMemo(() => data ? [...new Set(data.list.filter((a) => !cat || a.category === cat).map((a) => a.subcategory).filter(Boolean))].sort() : [], [data, cat])
  const atDepot = (a) => (depot ? a.depots[depot] || 0 : null)
  const list = useMemo(() => (data?.list || []).filter((a) => {
    if (onlyPending && !a.pending) return false
    if (cat && a.category !== cat) return false
    if (sub && a.subcategory !== sub) return false
    if (onlyAlert && !a.alert) return false
    if (onlyKits && !a.is_kit) return false
    if (onlyNoArea && a.area !== null) return false
    if (depot && !(a.depots[depot] > 0)) return false
    const s = normalize(search)
    return !s || normalize(`${a.name_fr} ${a.name_en} ${a.name_pt} ${a.reference} ${a.subcategory}`).includes(s)
  }).sort((x, y) => y.pending - x.pending), [data, search, cat, sub, depot, onlyAlert, onlyPending, onlyNoArea, onlyKits])
  const pendingCount = data?.list.filter((a) => a.pending).length || 0
  const alerts = data?.list.filter((a) => a.alert).length || 0
  const noArea = data?.list.filter((a) => a.area === null && !a.pending).length || 0
  const multi = isStaff && (data?.depots.length || 0) > 1
  const dep = depot && area?.depots?.find((d) => d.id === depot)

  return (
    <div className="page">
      <div className="page-head">
        <h1>Stock</h1>
        {isStaff && <div className="actions"><Link className="btn kit-btn" to="/stock/nouveau?kit=1"><KitIcon /> + Nouveau kit</Link><Link className="btn primary" to="/stock/nouveau">+ Nouvel article</Link></div>}
      </div>
      {area && (
        <div className="area-summary">
          <div className="area-tile"><b>{fmtM2(dep ? dep.m2 : area.m2)}</b><small>Surface occupée{dep ? ` · ${dep.name}` : ''} (ajustée au réel)</small></div>
          <div className="area-tile"><b>{fmtPallets(dep ? dep.m2 : area.m2)}</b><small>Palettes 80 × 120 cm</small></div>
          {!dep && area.cost > 0 && <div className="area-tile"><b>{fmtEur(area.cost)}</b><small>Coût de stockage mensuel</small></div>}
          {!dep && (area.adjust_pct > 0 || area.adjust_m2 > 0) && <div className="area-tile"><b>{fmtM2(area.raw)}</b><small>Surface brute (avant ajustement)</small></div>}
          {noArea > 0 && <div className="area-tile click" onClick={() => setOnlyNoArea(true)}><b>{noArea}</b><small>article(s) sans surface</small></div>}
        </div>
      )}
      {alerts > 0 && <div className="error-box" onClick={() => setOnlyAlert(true)} style={{ cursor: 'pointer' }}>❗ {alerts} article(s) sous leur seuil d'alerte.</div>}
      {pendingCount > 0 && <div className="warn-box" onClick={() => setOnlyPending(true)} style={{ cursor: 'pointer' }}>🆕 {pendingCount} nouvel(s) article(s) proposé(s) par le client, à valider.</div>}
      <div className="stock-head-actions"><button className={'btn' + (onlyPending ? ' primary' : '')} onClick={() => setOnlyPending(!onlyPending)}>🆕 Articles à valider{pendingCount > 0 && <span className="count-pill">{pendingCount}</span>}</button></div>
      <div className="toolbar">
        <input className="search short" type="search" placeholder="Rechercher (nom, référence)…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={cat} onChange={(e) => { setCat(e.target.value); setSub('') }}>
          <option value="">Toutes catégories</option>
          {categories.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
        </select>
        <select value={sub} onChange={(e) => setSub(e.target.value)}>
          <option value="">Toutes sous-catégories</option>
          {subcats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {multi && (
          <select value={depot} onChange={(e) => setDepot(e.target.value)}>
            <option value="">Tous les dépôts</option>
            {data.depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        <label className="check small"><input type="checkbox" checked={onlyAlert} onChange={(e) => setOnlyAlert(e.target.checked)} /> Alertes seulement</label>
        <label className="check small"><input type="checkbox" checked={onlyNoArea} onChange={(e) => setOnlyNoArea(e.target.checked)} /> Surface manquante</label>
        <label className="check small"><input type="checkbox" checked={onlyKits} onChange={(e) => setOnlyKits(e.target.checked)} /> Kits</label>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : (
        <div className="table-wrap">
          <table className="table stock-table">
            <thead><tr><th></th><th>Article</th><th>Catégorie</th><th className="num">Bon</th><th className="num">Moyen</th><th className="num">Mauvais</th><th className="num">HS</th><th className="num">Total dispo</th>{depot && <th className="num">Au dépôt</th>}<th className="num">Surface</th><th className="num">Seuil</th><th className="num" title="Visible dans le Planning du matériel">Réservable</th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className={a.alert ? 'row-alert' : ''} onClick={() => nav(`/stock/${a.id}`)}>
                  <td><Thumb photos={a.photos} size={40} /></td>
                  <td>{a.alert && <b className="alert-mark">! </b>}<strong>{articleName(a)}</strong>{a.is_kit && <span className="kit-tag"><KitIcon size={12} /> Kit{a.kit_animations ? ' · Animations' : ''}</span>}{a.individualized && <span className="tag">individualisé</span>}{a.pending && <span className="tag-warn">À valider</span>}<div className="muted small">{a.reference}</div>
                    {multi && !depot && Object.keys(a.depots).filter((k) => a.depots[k] > 0).length > 1 && <div className="depot-split">{data.depots.map((d) => a.depots[d.id] ? `${d.name} ${a.depots[d.id]}` : null).filter(Boolean).join(' · ')}</div>}
                  </td>
                  <td className="small">{catLabel(a.category)}<div className="muted">{a.subcategory}</div></td>
                  <td className="num">{a.stock.good}</td><td className="num">{a.stock.medium}</td><td className="num">{a.stock.bad}</td><td className="num">{a.stock.hs}</td>
                  <td className="num"><b>{a.total}</b></td>
                  {depot && <td className="num"><b>{atDepot(a)}</b></td>}
                  <td className="num small">{a.area === null ? <span className="tag-warn">manquante</span> : fmtM2(a.area)}</td>
                  <td className="num muted">{a.alert_threshold ?? '—'}</td>
                  <td className="num" onClick={(e) => e.stopPropagation()}><input type="checkbox" disabled={!isStaff} checked={isResv(a)} onChange={(e) => toggleResv(a, e.target.checked)} title="Réservable : visible dans le Planning du matériel" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
