import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useAuth } from '../lib/auth.jsx'
import { ROLES } from '../lib/format'
import { Field, ErrorBox } from '../components/ui.jsx'
import { uploadPhoto } from '../lib/upload'

export default function Profile() {
  const { profile, reloadProfile, signOut } = useAuth()
  const [f, setF] = useState({ first_name: profile.first_name || '', last_name: profile.last_name || '', phone: profile.phone || '', email_notifications: profile.email_notifications })
  const [pwd, setPwd] = useState('')
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)

  async function changeAvatar(file) {
    if (!file) return
    setError(null); setMsg(null)
    try {
      const old = profile.avatar_url?.match(/\/object\/public\/photos\/(.+)$/)?.[1]
      const url = await uploadPhoto(file, `avatars/${profile.id}`, { square: true, max: 400 })
      await q(supabase.from('profiles').update({ avatar_url: url }).eq('id', profile.id))
      if (old) await supabase.storage.from('photos').remove([old])
      await reloadProfile()
      setMsg('Photo de profil mise à jour.')
    } catch (err) { setError(err.message) }
  }
  async function removeAvatar() {
    const old = profile.avatar_url?.match(/\/object\/public\/photos\/(.+)$/)?.[1]
    await supabase.from('profiles').update({ avatar_url: null }).eq('id', profile.id)
    if (old) await supabase.storage.from('photos').remove([old])
    await reloadProfile()
  }

  async function save(e) {
    e.preventDefault(); setError(null); setMsg(null)
    try {
      await q(supabase.from('profiles').update(f).eq('id', profile.id))
      if (pwd) {
        if (pwd.length < 8) throw new Error('Le mot de passe doit faire au moins 8 caractères.')
        const { error } = await supabase.auth.updateUser({ password: pwd })
        if (error) throw error
        setPwd('')
      }
      await reloadProfile()
      setMsg('Profil enregistré.')
    } catch (err) { setError(err.message) }
  }

  return (
    <div className="page narrow">
      <h1>Mon profil</h1>
      <div className="card">
        <div className="profile-head">
          <div className="avatar-big">
            {profile.avatar_url ? <img className="avatar-img" src={profile.avatar_url} alt="" /> : (profile.first_name?.[0] || profile.email[0]).toUpperCase()}
          </div>
          <div>
            <p className="muted">{profile.email} · {ROLES[profile.role]}</p>
            <label className="btn small">📷 {profile.avatar_url ? 'Changer la photo' : 'Ajouter une photo'}<input type="file" accept="image/*" hidden onChange={(e) => changeAvatar(e.target.files[0])} /></label>
            {profile.avatar_url && <button type="button" className="link small" style={{ marginLeft: '.6rem' }} onClick={removeAvatar}>Retirer</button>}
          </div>
        </div>
        <form onSubmit={save} className="form">
          <ErrorBox error={error} />
          {msg && <div className="info-box">{msg}</div>}
          <div className="row2">
            <Field label="Prénom"><input value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} /></Field>
            <Field label="Nom"><input value={f.last_name} onChange={(e) => setF({ ...f, last_name: e.target.value })} /></Field>
          </div>
          <Field label="Téléphone" hint="Pour qu'on puisse te joindre si besoin"><input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={f.email_notifications} onChange={(e) => setF({ ...f, email_notifications: e.target.checked })} /> Recevoir aussi les notifications par email</label>
          <Field label="Nouveau mot de passe" hint="Laisse vide pour ne pas le changer"><input type="password" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} /></Field>
          <div className="actions">
            <button type="button" className="btn ghost" onClick={signOut}>Déconnexion</button>
            <button className="btn primary">Enregistrer</button>
          </div>
        </form>
      </div>
    </div>
  )
}
