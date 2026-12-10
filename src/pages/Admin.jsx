import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { ROLES, personName, fmtDate } from '../lib/format'
import { Loading, ErrorBox, Field } from '../components/ui.jsx'

export default function Admin() {
  const { profile: me } = useAuth()
  const { data, error, reload } = useAsync(async () => {
    const [users, settings] = await Promise.all([
      q(supabase.from('profiles').select('*').order('created_at')),
      q(supabase.from('settings').select('*')),
    ])
    return { users, alertEmails: settings.find((s) => s.key === 'alert_emails')?.value || [] }
  })
  const [inv, setInv] = useState({ email: '', first_name: '', last_name: '', role: 'client' })
  const [msg, setMsg] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [emails, setEmails] = useState(null)

  async function invite(e) {
    e.preventDefault(); setBusy(true); setErr(null); setMsg(null)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch('/api/invite', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(inv) })
    const out = await res.json().catch(() => ({ error: 'Erreur serveur' }))
    setBusy(false)
    if (!res.ok) setErr(out.error)
    else { setMsg(`Invitation envoyée à ${inv.email}.`); setInv({ email: '', first_name: '', last_name: '', role: 'client' }); reload() }
  }
  async function update(u, patch) {
    setErr(null)
    const { error } = await supabase.from('profiles').update(patch).eq('id', u.id)
    if (error) setErr(error.message); else reload()
  }
  async function saveEmails() {
    const list = (emails ?? data.alertEmails.join('\n')).split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
    const { error } = await supabase.from('settings').upsert({ key: 'alert_emails', value: list })
    if (error) setErr(error.message); else { setMsg('Destinataires des alertes enregistrés.'); setEmails(null); reload() }
  }

  if (!data) return <div className="page"><ErrorBox error={error} /><Loading /></div>
  return (
    <div className="page narrow">
      <h1>Administration</h1>
      <ErrorBox error={err} />
      {msg && <div className="info-box">{msg}</div>}

      <div className="card">
        <h3>Inviter un utilisateur</h3>
        <form onSubmit={invite} className="form">
          <Field label="Email" required><input type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} required /></Field>
          <div className="row2">
            <Field label="Prénom"><input value={inv.first_name} onChange={(e) => setInv({ ...inv, first_name: e.target.value })} /></Field>
            <Field label="Nom"><input value={inv.last_name} onChange={(e) => setInv({ ...inv, last_name: e.target.value })} /></Field>
          </div>
          <Field label="Profil">
            <select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}>
              {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="actions"><button className="btn primary" disabled={busy}>Envoyer l'invitation</button></div>
        </form>
      </div>

      <div className="card">
        <h3>Utilisateurs</h3>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Nom</th><th>Profil</th><th>Depuis</th><th>Actif</th></tr></thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{personName(u)}</strong><div className="muted small">{u.email}{u.phone && ` · ${u.phone}`}</div></td>
                  <td>
                    <select value={u.role} disabled={u.id === me.id} onChange={(e) => update(u, { role: e.target.value })}>
                      {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                  <td className="small">{fmtDate(u.created_at)}</td>
                  <td><input type="checkbox" checked={u.active} disabled={u.id === me.id} onChange={(e) => update(u, { active: e.target.checked })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>Alertes de stock</h3>
        <p className="muted small">Adresses qui recevront un email quand un article passe sous son seuil d'alerte (une par ligne).</p>
        <textarea rows={4} value={emails ?? data.alertEmails.join('\n')} onChange={(e) => setEmails(e.target.value)} />
        <div className="actions"><button className="btn" onClick={saveEmails}>Enregistrer</button></div>
      </div>
    </div>
  )
}
