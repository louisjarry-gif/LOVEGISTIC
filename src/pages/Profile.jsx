import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useAuth } from '../lib/auth.jsx'
import { ROLES } from '../lib/format'
import { Field, ErrorBox } from '../components/ui.jsx'

export default function Profile() {
  const { profile, reloadProfile, signOut } = useAuth()
  const [f, setF] = useState({ first_name: profile.first_name || '', last_name: profile.last_name || '', phone: profile.phone || '', email_notifications: profile.email_notifications })
  const [pwd, setPwd] = useState('')
  const [msg, setMsg] = useState(null)
  const [error, setError] = useState(null)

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
        <p className="muted">{profile.email} · {ROLES[profile.role]}</p>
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
