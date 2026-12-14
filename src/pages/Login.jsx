import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase, humanError } from '../lib/supabase'
import { ErrorBox, Field } from '../components/ui.jsx'
import LangSwitch from '../components/LangSwitch.jsx'

// Accueil : visuel Super Bock ; « Login » fait pivoter le logo, les identifiants sont au dos
export default function Login() {
  const [flipped, setFlipped] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState('login')
  const [error, setError] = useState(null)
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState(false)

  const nav = useNavigate()
  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError(null); setInfo(null)
    if (mode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setError(humanError(error))
      else nav('/', { replace: true })
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
      if (error) setError(humanError(error))
      else setInfo('Si ce compte existe, un email vient de partir avec un lien pour choisir un nouveau mot de passe.')
    }
    setBusy(false)
  }

  return (
    <div className="welcome">
      <div className="welcome-bg" />
      <div className="login-lang"><LangSwitch /></div>
      <div className={'flip' + (flipped ? ' flipped' : '')}>
        <div className="flip-inner">
          <div className="flip-front">
            <img src="/logo-superbock.png" alt="Super Bock" className="flip-logo" />
          </div>
          <div className="flip-back">
            <form onSubmit={submit} className="form login-form">
              <p className="login-title">Stock événementiel · Keemia</p>
              <ErrorBox error={error} />
              {info && <div className="info-box">{info}</div>}
              <Field label="Email"><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required tabIndex={flipped ? 0 : -1} /></Field>
              {mode === 'login' && (
                <Field label="Mot de passe"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required tabIndex={flipped ? 0 : -1} /></Field>
              )}
              <button className="btn primary block" disabled={busy} tabIndex={flipped ? 0 : -1}>{mode === 'login' ? 'Se connecter' : 'Recevoir le lien'}</button>
              <div className="login-links">
                <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'reset' : 'login')} tabIndex={flipped ? 0 : -1}>
                  {mode === 'login' ? 'Mot de passe oublié ?' : 'Retour à la connexion'}
                </button>
                <button type="button" className="link muted" onClick={() => setFlipped(false)} tabIndex={flipped ? 0 : -1}>↺</button>
              </div>
            </form>
          </div>
        </div>
      </div>
      {!flipped && <button className="login-btn" onClick={() => setFlipped(true)}>Login</button>}
      <p className="welcome-note">Accès sur invitation uniquement.</p>
    </div>
  )
}
