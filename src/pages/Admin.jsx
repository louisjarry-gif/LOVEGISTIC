import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { useAuth } from '../lib/auth.jsx'
import { ROLES, QUOTE_CATS, personName, fmtDate, fmtEur } from '../lib/format'
import { Loading, ErrorBox, Field } from '../components/ui.jsx'
import { confirmT } from '../lib/i18n.jsx'
import { loadCategories } from '../lib/data'

export default function Admin() {
  const { profile: me } = useAuth()
  const { data, error, reload } = useAsync(async () => {
    const [users, settings, vehicles, rates, cats, subs, depots] = await Promise.all([
      q(supabase.from('profiles').select('*').order('created_at')),
      q(supabase.from('settings').select('*')),
      q(supabase.from('vehicles').select('*').order('name')),
      q(supabase.from('quote_rates').select('*').order('category').order('position')),
      q(supabase.from('categories').select('*').order('position').order('name_fr')),
      q(supabase.from('subcategories').select('*').order('name')),
      q(supabase.from('depots').select('*').order('position')),
    ])
    return { users, vehicles, rates, cats, subs, alertEmails: settings.find((s) => s.key === 'alert_emails')?.value || [], validators: settings.find((s) => s.key === 'quote_validators')?.value || [], storage: settings.find((s) => s.key === 'storage')?.value || {}, depots }
  })
  const [inv, setInv] = useState({ email: '', first_name: '', last_name: '', role: 'client' })
  const [msg, setMsg] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [emails, setEmails] = useState(null)
  const [vals, setVals] = useState(null)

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
    if (error) { setErr(error.message); return false }
    reload(); loadCategories().catch(() => {})
    return true
  }
  async function saveEmails() {
    const list = (emails ?? data.alertEmails.join('\n')).split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)
    const { error } = await supabase.from('settings').upsert({ key: 'alert_emails', value: list })
    if (error) setErr(error.message); else { setMsg('Destinataires des alertes enregistrés.'); setEmails(null); reload() }
  }

  async function saveValidators() {
    const list = (vals ?? data.validators.join('\n')).split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    const bad = list.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
    if (bad.length) return setErr('Email invalide : ' + bad.join(', '))
    const { error } = await supabase.from('settings').upsert({ key: 'quote_validators', value: list })
    if (error) setErr(error.message); else { setMsg('Valideurs des devis enregistrés.'); setVals(null); reload() }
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

      <StorageSettings value={data.storage} op={tableOp} />
      <Depots list={data.depots} op={tableOp} />
      <Categories cats={data.cats} subs={data.subs} op={tableOp} />
      <Vehicles list={data.vehicles} op={tableOp} />
      <Rates list={data.rates} op={tableOp} />

      <div className="card">
        <h3>✉️ Validation des devis (par défaut)</h3>
        <p className="muted small">Les valideurs se choisissent maintenant budget par budget (Devis → Gérer les budgets). Cette liste ne sert que pour les devis dont le budget n'a aucun valideur. Emails des personnes Super Bock qui reçoivent les devis à valider (une par ligne). Chacune reçoit un lien personnel à usage unique ; une seule validation suffit. Relance automatique après 48 h sans réponse.</p>
        <textarea rows={3} value={vals ?? data.validators.join('\n')} onChange={(e) => setVals(e.target.value)} placeholder="prenom.nom@superbock.pt" />
        <div className="actions"><button className="btn" onClick={saveValidators}>Enregistrer</button></div>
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

// Superficie : ajustement au réel (allées, zone de préparation) et tarifs de stockage
function StorageSettings({ value, op }) {
  const [v, setV] = useState({ adjust_pct: value.adjust_pct ?? 0, adjust_m2: value.adjust_m2 ?? 0, rate_m2: value.rate_m2 ?? 0, rate_pallet: value.rate_pallet ?? 0 })
  const num = (x) => +String(x).replace(',', '.') || 0
  const f = (k, label, hint) => <Field label={label} hint={hint}><input inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>
  return (
    <div className="card">
      <h3>📐 Superficie de stockage</h3>
      <p className="muted small">La surface occupée est calculée article par article (règle « x articles = y m² », sinon longueur × largeur). L'ajustement au réel ajoute les allées et la zone de préparation. Super Bock ne voit que le total ajusté. Le pic du mois sert à la refacturation.</p>
      <div className="row2">
        {f('adjust_pct', 'Ajustement au réel (%)', 'Ex. : 30 = +30 % de surface')}
        {f('adjust_m2', 'Ajustement fixe (m²)', 'Ajouté au total')}
      </div>
      <div className="row2">
        {f('rate_m2', 'Tarif de stockage (€ HT / m² / mois)')}
        {f('rate_pallet', 'Tarif de stockage (€ HT / palette / mois)', 'Palette 80 × 120 cm = 0,96 m²')}
      </div>
      <div className="actions"><button className="btn" onClick={() => op(supabase.from('settings').upsert({ key: 'storage', value: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, num(x)])) }))}>Enregistrer</button></div>
    </div>
  )
}

// Dépôts Keemia (K-Noisy, K-Montreuil…)
function Depots({ list, op }) {
  const [n, setN] = useState({ name: '', address: '' })
  return (
    <div className="card">
      <h3>🏭 Dépôts</h3>
      <p className="muted small">Le dépôt principal reçoit par défaut le stock et les demandes. Le client choisit le dépôt pour une mise à disposition ou une livraison au dépôt.</p>
      {list.map((d) => (
        <div key={d.id} className="admin-row">
          <input className="grow" defaultValue={d.name} onBlur={(e) => e.target.value.trim() && e.target.value !== d.name && op(supabase.from('depots').update({ name: e.target.value.trim() }).eq('id', d.id))} />
          <input className="grow" defaultValue={d.address} placeholder="Adresse" onBlur={(e) => e.target.value !== d.address && op(supabase.from('depots').update({ address: e.target.value }).eq('id', d.id))} />
          {d.is_default ? <span className="tag ok">Principal</span> : <label className="check small"><input type="checkbox" checked={d.active} onChange={(e) => op(supabase.from('depots').update({ active: e.target.checked }).eq('id', d.id))} /> Actif</label>}
        </div>
      ))}
      <div className="admin-row">
        <input className="grow" placeholder="Nouveau dépôt (ex. : K-Lyon)" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
        <input className="grow" placeholder="Adresse" value={n.address} onChange={(e) => setN({ ...n, address: e.target.value })} />
        <button className="btn small" disabled={!n.name.trim()} onClick={() => { op(supabase.from('depots').insert({ name: n.name.trim(), address: n.address, position: list.length + 1 })); setN({ name: '', address: '' }) }}>+ Ajouter</button>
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
          <button type="button" className="row-del" title="Supprimer" onClick={() => confirmT('Supprimer le véhicule « {name} » ?', { name: [x.name, x.plate].filter(Boolean).join(' · ') }) && op(supabase.from('vehicles').delete().eq('id', x.id))}>✕</button>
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
          <thead><tr><th>Catégorie</th><th>Sous-catégorie</th><th>Désignation</th><th>Unité</th><th className="num">Prix HT</th><th>Actif</th><th></th></tr></thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id}>
                <td><select value={x.category} onChange={(e) => upd(x, { category: e.target.value })}>{Object.entries(QUOTE_CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
                <td><input className="small-input" defaultValue={x.subcategory} onBlur={(e) => e.target.value !== x.subcategory && upd(x, { subcategory: e.target.value })} /></td>
                <td><input className="small-input" defaultValue={x.label} onBlur={(e) => e.target.value !== x.label && upd(x, { label: e.target.value })} /></td>
                <td><input className="tiny-input" defaultValue={x.unit} onBlur={(e) => e.target.value !== x.unit && upd(x, { unit: e.target.value })} /></td>
                <td className="num"><input className="tiny-input" inputMode="decimal" defaultValue={x.price} onBlur={(e) => +e.target.value.replace(',', '.') !== +x.price && upd(x, { price: +e.target.value.replace(',', '.') || 0 })} title={fmtEur(x.price)} /></td>
                <td><input type="checkbox" checked={x.active} onChange={(e) => upd(x, { active: e.target.checked })} /></td>
                <td><button type="button" className="row-del" title="Supprimer" onClick={() => confirmT('Supprimer le tarif « {name} » ?', { name: x.label }) && op(supabase.from('quote_rates').delete().eq('id', x.id))}>✕</button></td>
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

// Catégories et sous-catégories des articles
function Categories({ cats, subs, op }) {
  const [c, setC] = useState({ name_fr: '', name_en: '', name_pt: '' })
  const [newSub, setNewSub] = useState({})
  const [open, setOpen] = useState(null)
  const upd = (x, patch) => op(supabase.from('categories').update(patch).eq('code', x.code))
  const rpc = (fn, args) => op(supabase.rpc(fn, args))
  return (
    <div className="card">
      <h3>🗂 Catégories d'articles</h3>
      <p className="muted small">Libellés affichés en français, anglais et portugais. Une catégorie ou sous-catégorie ne peut être supprimée que si aucun article ne l'utilise (renomme-la sinon).</p>
      {cats.map((x) => {
        const list = subs.filter((s) => s.category === x.code)
        return (
          <div key={x.code} className="cat-block">
            <div className="admin-row">
              <input defaultValue={x.name_fr} placeholder="Nom FR" onBlur={(e) => e.target.value.trim() && e.target.value !== x.name_fr && upd(x, { name_fr: e.target.value.trim() })} />
              <input defaultValue={x.name_en} placeholder="Nom EN" onBlur={(e) => e.target.value !== x.name_en && upd(x, { name_en: e.target.value.trim() })} />
              <input defaultValue={x.name_pt} placeholder="Nom PT" onBlur={(e) => e.target.value !== x.name_pt && upd(x, { name_pt: e.target.value.trim() })} />
              <button type="button" className="btn small ghost" onClick={() => setOpen(open === x.code ? null : x.code)}>{list.length} sous-cat. {open === x.code ? '▴' : '▾'}</button>
              <button type="button" className="row-del" title="Supprimer" onClick={() => confirmT('Supprimer la catégorie « {name} » et ses sous-catégories ?', { name: x.name_fr }) && rpc('delete_category', { p_code: x.code })}>✕</button>
            </div>
            {open === x.code && (
              <div className="subcat-list">
                {list.map((s) => (
                  <span key={s.id} className="subcat-chip">
                    <input defaultValue={s.name} data-no-translate onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v && v !== s.name) rpc('rename_subcategory', { p_category: x.code, p_old: s.name, p_new: v }); else e.target.value = s.name }} />
                    <button type="button" className="row-del" title="Supprimer" onClick={() => confirmT('Supprimer la sous-catégorie « {name} » ?', { name: s.name }) && rpc('delete_subcategory', { p_category: x.code, p_name: s.name })}>✕</button>
                  </span>
                ))}
                <form className="subcat-chip add" onSubmit={async (e) => { e.preventDefault(); const v = (newSub[x.code] || '').trim().toUpperCase(); if (!v) return; if (await op(supabase.from('subcategories').insert({ category: x.code, name: v }))) setNewSub({ ...newSub, [x.code]: '' }) }}>
                  <input value={newSub[x.code] || ''} onChange={(e) => setNewSub({ ...newSub, [x.code]: e.target.value })} placeholder="Nouvelle sous-catégorie" />
                  <button className="btn small">+</button>
                </form>
              </div>
            )}
          </div>
        )
      })}
      <form className="admin-row" onSubmit={async (e) => {
        e.preventDefault()
        const fr = c.name_fr.trim(); if (!fr) return
        const code = (c.name_en.trim() || fr).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
        if (await op(supabase.from('categories').insert({ code, name_fr: fr, name_en: c.name_en.trim() || fr, name_pt: c.name_pt.trim(), position: cats.length + 1 }))) setC({ name_fr: '', name_en: '', name_pt: '' })
      }}>
        <input value={c.name_fr} onChange={(e) => setC({ ...c, name_fr: e.target.value })} placeholder="Nouvelle catégorie (FR)" />
        <input value={c.name_en} onChange={(e) => setC({ ...c, name_en: e.target.value })} placeholder="EN" />
        <input value={c.name_pt} onChange={(e) => setC({ ...c, name_pt: e.target.value })} placeholder="PT" />
        <button className="btn small">+ Ajouter</button>
      </form>
    </div>
  )
}
