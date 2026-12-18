import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { Modal } from './ui.jsx'
import SiteForm from './SiteForm.jsx'

export default function SitePicker({ sites: all, value, onChange, onSitesChanged, usage = 'evenement' }) {
  const [creating, setCreating] = useState(false)
  const site = all.find((s) => s.id === value)
  // Sites Événements et sites Animations sont séparés (on garde le site déjà choisi)
  const sites = all.filter((s) => (s.usage || 'evenement') === usage || s.id === value)
  const favs = sites.filter((s) => s.favorite)
  const others = sites.filter((s) => !s.favorite)

  async function toggleFav(s) {
    const { data: { user } } = await supabase.auth.getUser()
    if (s.favorite) await supabase.from('site_favorites').delete().eq('user_id', user.id).eq('site_id', s.id)
    else await supabase.from('site_favorites').upsert({ user_id: user.id, site_id: s.id })
    onSitesChanged()
  }

  return (
    <div className="site-picker">
      <div className="row-inline">
        <select value={value || ''} onChange={(e) => onChange(e.target.value || null)} required>
          <option value="">— Choisir un site —</option>
          {favs.length > 0 && <optgroup label="⭐ Favoris">{favs.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.city || s.address})</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Autres sites">{others.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.city || s.address})</option>)}</optgroup>}
        </select>
        <button type="button" className="btn small" onClick={() => setCreating(true)}>+ Nouveau site</button>
      </div>
      {site && (
        <div className="site-summary">
          <button type="button" className="star" title="Favori" onClick={() => toggleFav(site)}>{site.favorite ? '⭐' : '☆'}</button>
          <div>
            <strong>{site.name}</strong><br />
            {site.address} {site.postal_code} {site.city}<br />
            👤 {site.contact_name} · 📞 <a href={`tel:${site.phone}`}>{site.phone}</a>{site.email && <> · ✉️ {site.email}</>}<br />
            🕒 {site.hours}{site.comments && <><br />💬 {site.comments}</>}
          </div>
        </div>
      )}
      {creating && (
        <Modal title="Nouveau site" onClose={() => setCreating(false)}>
          <SiteForm usage={usage} onCancel={() => setCreating(false)} onSaved={(s) => { setCreating(false); onSitesChanged().then(() => onChange(s.id)) }} />
        </Modal>
      )}
    </div>
  )
}
