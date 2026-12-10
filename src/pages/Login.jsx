import { useState } from 'react'
import { supabase, humanError } from '../lib/supabase'
import Logo from '../components/Logo.jsx'
import { BarScene, StringLights, Bubbles } from '../components/Decor.jsx'
import { ErrorBox, Field } from '../components/ui.jsx'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState('login')
  const [error, setError] = useState(null)
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError(null); setInfo(null)
    if (mode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setError(humanError(error))
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
      if (error) setError(humanError(error))
      else setInfo('Si ce compte existe, un email vient de partir avec un lien pour choisir un nouveau mot de passe.')
    }
    setBusy(false)
  }

  return (
    <div className="login-page">
      <StringLights />
      <Bubbles />
      <BarScene className="login-bar" />
      <div className="login-card">
        <Logo big />
        <p className="muted">Accès sur invitation uniquement.</p>
        <form onSubmit={submit} className="form">
          <ErrorBox error={error} />
          {info && <div className="info-box">{info}</div>}
          <Field label="Email"><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          {mode === 'login' && (
            <Field label="Mot de passe"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          )}
          <button className="btn primary block" disabled={busy}>{mode === 'login' ? 'Se connecter' : 'Recevoir le lien'}</button>
          <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'reset' : 'login')}>
            {mode === 'login' ? 'Mot de passe oublié ?' : 'Retour à la connexion'}
          </button>
        </form>
      </div>
    </div>
  )
}
