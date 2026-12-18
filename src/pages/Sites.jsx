import { useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadSites } from '../lib/data'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { normalize } from '../lib/format'
import { Loading, ErrorBox, Empty, Modal } from '../components/ui.jsx'
import SiteForm from '../components/SiteForm.jsx'
import { t, confirmT } from '../lib/i18n.jsx'

export default function Sites() {
  const { isStaff, isClientCom } = useAuth()
  const [usage, setUsage] = useState(() => sessionStorage.getItem('sites-tab') || (isClientCom ? 'animation' : 'evenement'))
  const pick = (u) => { sessionStorage.setItem('sites-tab', u); setUsage(u) }
  const { data, error, reload } = useAsync(loadSites)
  const [edit, setEdit] = useState(null)
  const [search, setSearch] = useState('')
  const [onlyFav, setOnlyFav] = useState(false)

  const list = useMemo(() => (data || []).filter((s) => (s.usage || 'evenement') === usage && (!onlyFav || s.favorite) && normalize(`${s.name} ${s.city} ${s.address} ${s.contact_name}`).includes(normalize(search))), [data, search, onlyFav, usage])

  async function toggleFav(s) {
    const { data: { user } } = await supabase.auth.getUser()
    if (s.favorite) await supabase.from('site_favorites').delete().eq('user_id', user.id).eq('site_id', s.id)
    else await supabase.from('site_favorites').upsert({ user_id: user.id, site_id: s.id })
    reload()
  }
  async function remove(s) {
    if (!confirmT('Supprimer le site « {name} » ?', { name: s.name })) return
    const { error } = await supabase.from('sites').delete().eq('id', s.id)
    if (error) alert(t('Impossible de supprimer : ce site est utilisé dans des demandes.'))
    reload()
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Sites</h1>
        <button className="btn primary" onClick={() => setEdit({})}>+ Nouveau site {usage === 'animation' ? "d'animation" : "d'événement"}</button>
      </div>
      <div className="tabs-inline">
        <button className={usage === 'evenement' ? 'active' : ''} onClick={() => pick('evenement')}>Sites Événements</button>
        <button className={usage === 'animation' ? 'active' : ''} onClick={() => pick('animation')}>Sites Animations</button>
      </div>
      <div className="toolbar">
        <input className="search" type="search" placeholder="Rechercher un site…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="check small"><input type="checkbox" checked={onlyFav} onChange={(e) => setOnlyFav(e.target.checked)} /> ⭐ Mes favoris seulement</label>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : list.length === 0 ? <Empty>Aucun site. Crée le premier avec « Nouveau site ».</Empty> : (
        <div className="grid sites-grid">
          {list.map((s) => (
            <div key={s.id} className="card site-card">
              <div className="site-card-head">
                <button className="star" onClick={() => toggleFav(s)} title="Favori">{s.favorite ? '⭐' : '☆'}</button>
                <strong className="grow">{s.name}</strong>
              </div>
              <div className="small">
                {s.address} {s.postal_code} {s.city}<br />
                👤 {s.contact_name} · 📞 <a href={`tel:${s.phone}`}>{s.phone}</a><br />
                {s.email && <>✉️ {s.email}<br /></>}
                🕒 {s.hours}
                {s.comments && <><br />💬 {s.comments}</>}
              </div>
              <div className="actions left">
                <button className="btn small ghost" onClick={() => setEdit(s)}>Modifier</button>
                {isStaff && <button className="btn small ghost" onClick={() => remove(s)}>Supprimer</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {edit && (
        <Modal title={edit.id ? 'Modifier le site' : 'Nouveau site'} onClose={() => setEdit(null)}>
          <SiteForm usage={usage} site={edit.id ? edit : null} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); reload() }} />
        </Modal>
      )}
    </div>
  )
}
