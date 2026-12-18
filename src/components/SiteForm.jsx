import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { Field, ErrorBox } from './ui.jsx'

const EMPTY = { name: '', address: '', postal_code: '', city: '', contact_name: '', phone: '', hours: '', email: '', comments: '' }

export default function SiteForm({ site, onSaved, onCancel, usage = 'evenement' }) {
  const [f, setF] = useState({ ...EMPTY, ...(site || {}) })
  const [favorite, setFavorite] = useState(site ? site.favorite : true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const payload = { name: f.name, address: f.address, postal_code: f.postal_code, city: f.city, contact_name: f.contact_name, phone: f.phone, hours: f.hours, email: f.email, comments: f.comments }
      let saved
      if (site?.id) saved = await q(supabase.from('sites').update(payload).eq('id', site.id).select().single())
      else {
        const { data: { user } } = await supabase.auth.getUser()
        saved = await q(supabase.from('sites').insert({ ...payload, usage, created_by: user.id }).select().single())
      }
      const { data: { user } } = await supabase.auth.getUser()
      if (favorite) await supabase.from('site_favorites').upsert({ user_id: user.id, site_id: saved.id })
      else await supabase.from('site_favorites').delete().eq('user_id', user.id).eq('site_id', saved.id)
      onSaved({ ...saved, favorite })
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={save} className="form">
      <ErrorBox error={error} />
      <Field label="Nom du lieu" required><input value={f.name} onChange={set('name')} required placeholder="Ex. : Halle Tony Garnier" /></Field>
      <Field label="Adresse" required><input value={f.address} onChange={set('address')} required /></Field>
      <div className="row2">
        <Field label="Code postal"><input value={f.postal_code} onChange={set('postal_code')} /></Field>
        <Field label="Ville"><input value={f.city} onChange={set('city')} /></Field>
      </div>
      <div className="row2">
        <Field label="Contact sur place" required><input value={f.contact_name} onChange={set('contact_name')} required /></Field>
        <Field label="Téléphone" required><input type="tel" value={f.phone} onChange={set('phone')} required /></Field>
      </div>
      <Field label="Horaires d'accès / de livraison" required><input value={f.hours} onChange={set('hours')} required placeholder="Ex. : lun-ven 8h-18h, quai B" /></Field>
      <Field label="Email"><input type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Commentaires"><textarea value={f.comments} onChange={set('comments')} rows={3} placeholder="Accès, parking, étage, monte-charge..." /></Field>
      <label className="check"><input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} /> ⭐ Enregistrer dans mes favoris</label>
      <div className="actions">
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Annuler</button>}
        <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer le site'}</button>
      </div>
    </form>
  )
}
