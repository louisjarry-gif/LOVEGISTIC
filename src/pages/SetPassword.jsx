import { useState } from 'react'
import { supabase, humanError } from '../lib/supabase'
import { useAuth } from '../lib/auth.jsx'
import Logo from '../components/Logo.jsx'
import { BarScene, StringLights, Bubbles } from '../components/Decor.jsx'
import { ErrorBox, Field } from '../components/ui.jsx'

export default function SetPassword() {
  const { setRecovery, profile, reloadProfile } = useAuth()
  const [password, setPassword] = useState('')
  const [first, setFirst] = useState(profile?.first_name || '')
  const [last, setLast] = useState(profile?.last_name || '')
  const [phone, setPhone] = useState(profile?.phone || '')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (password.length < 8) return setError('Le mot de passe doit faire au moins 8 caractères.')
    setBusy(true); setError(null)
    const { error } = await supabase.auth.updateUser({ password })
    if (error) { setError(humanError(error)); setBusy(false); return }
    if (profile) await supabase.from('profiles').update({ first_name: first, last_name: last, phone }).eq('id', profile.id)
    await reloadProfile()
    window.history.replaceState(null, '', '/')
    setRecovery(false)
  }

  return (
    <div className="login-page">
      <StringLights />
      <Bubbles />
      <BarScene className="login-bar" />
      <div className="login-card">
        <Logo big />
        <h2>Bienvenue !</h2>
        <p className="muted">Choisis ton mot de passe pour finaliser ton accès.</p>
        <form onSubmit={submit} className="form">
          <ErrorBox error={error} />
          <div className="row2">
            <Field label="Prénom"><input value={first} onChange={(e) => setFirst(e.target.value)} /></Field>
            <Field label="Nom"><input value={last} onChange={(e) => setLast(e.target.value)} /></Field>
          </div>
          <Field label="Téléphone"><input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Nouveau mot de passe" hint="8 caractères minimum"><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <button className="btn primary block" disabled={busy}>Valider</button>
        </form>
      </div>
    </div>
  )
}
