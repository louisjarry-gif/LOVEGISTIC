import { useEffect, useState } from 'react'
import { supabase, humanError } from '../lib/supabase'
import { confirmT } from '../lib/i18n.jsx'
import { Modal, ErrorBox } from './ui.jsx'

// Listes simples gérées par Super Bock : budgets et groupes de demandes (événements)
export const LISTS = {
  budgets: { table: 'budgets', del: 'delete_budget', one: 'budget', newLabel: '+ Nouveau budget…', title: 'Budgets', placeholder: 'Nom du budget (ex. : Trade marketing 2027, Aucun)' },
  groups: { table: 'request_groups', del: 'delete_request_group', one: 'groupe', newLabel: '+ Nouveau groupe…', title: 'Groupes de demandes', placeholder: 'Nom du groupe (ex. : Fête de la musique 2027)' },
}

export function useNamedList(kind) {
  const [items, setItems] = useState(null)
  const reload = () => supabase.from(LISTS[kind].table).select('*').order('name').then(({ data }) => setItems(data || []))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [kind])
  return [items, reload]
}

// Liste déroulante avec création rapide
export function NamedSelect({ kind, items, value, onChange, onCreated, canCreate, emptyLabel }) {
  const cfg = LISTS[kind]
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState('')
  const [err, setErr] = useState(null)
  async function create() {
    const name = draft.trim(); if (!name) return setTyping(false)
    const { data, error } = await supabase.from(cfg.table).insert({ name }).select().single()
    if (error) return setErr(humanError(error))
    setTyping(false); setDraft(''); setErr(null)
    await onCreated?.(); onChange(data.id)
  }
  if (typing) return (
    <div>
      <div className="subcat-new">
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={cfg.placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create() } if (e.key === 'Escape') setTyping(false) }} />
        <button type="button" className="btn small primary" onClick={create}>OK</button>
        <button type="button" className="btn small ghost" onClick={() => setTyping(false)}>✕</button>
      </div>
      <ErrorBox error={err} />
    </div>
  )
  const list = (items || []).filter((x) => x.active || x.id === value)
  return (
    <select value={value || ''} onChange={(e) => (e.target.value === '__new' ? setTyping(true) : onChange(e.target.value || null))}>
      <option value="">{emptyLabel}</option>
      {list.map((x) => <option key={x.id} value={x.id} data-no-translate>{x.name}</option>)}
      {canCreate && <option value="__new">{cfg.newLabel}</option>}
    </select>
  )
}

// Fenêtre de gestion : renommer, supprimer, ajouter
export function NamedListManager({ kind, items, onChanged, onClose, extra, detail }) {
  const cfg = LISTS[kind]
  const [err, setErr] = useState(null)
  const [draft, setDraft] = useState('')
  const run = async (p) => { const { error } = await p; if (error) setErr(humanError(error)); else { setErr(null); onChanged() } }
  return (
    <Modal title={cfg.title} onClose={onClose}>
      <ErrorBox error={err} />
      {(items || []).filter((x) => x.active).map((x) => (
        <div key={x.id} className="admin-row">
          <input defaultValue={x.name} data-no-translate onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== x.name) run(supabase.from(cfg.table).update({ name: v }).eq('id', x.id)); else e.target.value = x.name }} />
          {extra?.(x)}
          <button type="button" className="row-del" title="Supprimer" onClick={() => confirmT('Supprimer « {name} » ?', { name: x.name }) && run(supabase.rpc(cfg.del, { p_id: x.id }))}>✕</button>
          {detail && <div className="named-detail">{detail(x, run)}</div>}
        </div>
      ))}
      <form className="admin-row" onSubmit={(e) => { e.preventDefault(); if (!draft.trim()) return; run(supabase.from(cfg.table).insert({ name: draft.trim() })); setDraft('') }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={cfg.placeholder} />
        <button className="btn small">+ Ajouter</button>
      </form>
      {kind === 'budgets' && <p className="muted small">Un budget déjà utilisé par des demandes est archivé au lieu d'être supprimé.</p>}
    </Modal>
  )
}
