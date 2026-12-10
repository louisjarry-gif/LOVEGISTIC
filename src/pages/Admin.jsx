import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { ROLES, QUOTE_CATS, personName, fmtDate, fmtEur } from '../lib/format'
import { Loading, ErrorBox, Field } from '../components/ui.jsx'

export default function Admin() {
  const { profile: me } = useAuth()
  const { data, error, reload } = useAsync(async () => {
    const [users, settings, vehicles, rates] = await Promise.all([
      q(supabase.from('profiles').select('*').order('created_at')),
      q(supabase.from('settings').select('*')),
      q(supabase.from('vehicles').select('*').order('name')),
      q(supabase.from('quote_rates').select('*').order('category').order('position')),
    ])
    return { users, vehicles, rates, alertEmails: settings.find((s) => s.key === 'alert_emails')?.value || [] }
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

  async function tableOp(promise) {
    setErr(null)
    const { error } = await promise
    if (error) setErr(error.message); else reload()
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

      <Vehicles list={data.vehicles} op={tableOp} />
      <Rates list={data.rates} op={tableOp} />

      <div className="card">
        <h3>Alertes de stock</h3>
        <p className="muted small">Adresses qui recevront un email quand un article passe sous son seuil d'alerte (une par ligne).</p>
        <textarea rows={4} value={emails ?? data.alertEmails.join('\n')} onChange={(e) => setEmails(e.target.value)} />
        <div className="actions"><button className="btn" onClick={saveEmails}>Enregistrer</button></div>
      </div>
    </div>
  )
}

// Véhicules disponibles par défaut au lancement d'une livraison
function Vehicles({ list, op }) {
  const [v, setV] = useState({ name: '', plate: '' })
  return (
    <div className="card">
      <h3>🚚 Véhicules</h3>
      <p className="muted small">Proposés par défaut quand la logistique lance une livraison. Pour un véhicule loué, l'immatriculation peut aussi être saisie à la main.</p>
      {list.map((x) => (
        <div key={x.id} className="admin-row">
          <input defaultValue={x.name} onBlur={(e) => e.target.value !== x.name && op(supabase.from('vehicles').update({ name: e.target.value }).eq('id', x.id))} />
          <input defaultValue={x.plate} placeholder="Immatriculation" onBlur={(e) => e.target.value !== x.plate && op(supabase.from('vehicles').update({ plate: e.target.value.toUpperCase() }).eq('id', x.id))} />
          <label className="check small"><input type="checkbox" checked={x.active} onChange={(e) => op(supabase.from('vehicles').update({ active: e.target.checked }).eq('id', x.id))} /> Actif</label>
        </div>
      ))}
      <form className="admin-row" onSubmit={(e) => { e.preventDefault(); if (!v.name.trim()) return; op(supabase.from('vehicles').insert({ name: v.name.trim(), plate: v.plate.trim().toUpperCase() })); setV({ name: '', plate: '' }) }}>
        <input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Nom (ex. : Master 20 m³)" />
        <input value={v.plate} onChange={(e) => setV({ ...v, plate: e.target.value })} placeholder="Immatriculation" />
        <button className="btn small">+ Ajouter</button>
      </form>
    </div>
  )
}

// Grille tarifaire des devis
function Rates({ list, op }) {
  const empty = { category: 'gestion', subcategory: '', label: '', unit: 'forfait', price: '' }
  const [r, setR] = useState(empty)
  const upd = (x, patch) => op(supabase.from('quote_rates').update(patch).eq('id', x.id))
  return (
    <div className="card">
      <h3>💶 Tarifs des devis</h3>
      <p className="muted small">Catégories Gestion, Transport, RH et Autre, avec leurs sous-catégories. Ces tarifs sont proposés quand Keemia prépare un devis (le prix reste modifiable sur chaque devis).</p>
      <div className="table-wrap">
        <table className="table small">
          <thead><tr><th>Catégorie</th><th>Sous-catégorie</th><th>Désignation</th><th>Unité</th><th className="num">Prix HT</th><th>Actif</th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id}>
                <td><select value={x.category} onChange={(e) => upd(x, { category: e.target.value })}>{Object.entries(QUOTE_CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td><input className="small-input" defaultValue={x.subcategory} onBlur={(e) => e.target.value !== x.subcategory && upd(x, { subcategory: e.target.value })} /></td>
                <td><input className="small-input" defaultValue={x.label} onBlur={(e) => e.target.value !== x.label && upd(x, { label: e.target.value })} /></td>
                <td><input className="tiny-input" defaultValue={x.unit} onBlur={(e) => e.target.value !== x.unit && upd(x, { unit: e.target.value })} /></td>
                <td className="num"><input className="tiny-input" inputMode="decimal" defaultValue={x.price} onBlur={(e) => +e.target.value.replace(',', '.') !== +x.price && upd(x, { price: +e.target.value.replace(',', '.') || 0 })} title={fmtEur(x.price)} /></td>
                <td><input type="checkbox" checked={x.active} onChange={(e) => upd(x, { active: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="admin-row wrap" onSubmit={(e) => { e.preventDefault(); if (!r.label.trim()) return; op(supabase.from('quote_rates').insert({ ...r, price: +String(r.price).replace(',', '.') || 0, position: list.length + 1 })); setR(empty) }}>
        <select value={r.category} onChange={(e) => setR({ ...r, category: e.target.value })}>{Object.entries(QUOTE_CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input value={r.subcategory} onChange={(e) => setR({ ...r, subcategory: e.target.value })} placeholder="Sous-catégorie" />
        <input value={r.label} onChange={(e) => setR({ ...r, label: e.target.value })} placeholder="Désignation" />
        <input className="tiny-input" value={r.unit} onChange={(e) => setR({ ...r, unit: e.target.value })} placeholder="Unité" />
        <input className="tiny-input" value={r.price} onChange={(e) => setR({ ...r, price: e.target.value })} placeholder="Prix HT" inputMode="decimal" />
        <button className="btn small">+ Ajouter</button>
      </form>
    </div>
  )
}
