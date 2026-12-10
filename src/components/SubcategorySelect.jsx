import { useState } from 'react'
import { SUBCATS } from '../lib/format'

// Sous-catégorie : liste déroulante des sous-catégories de la catégorie + « Nouvelle sous-catégorie »
export default function SubcategorySelect({ category, value, onChange, extra = [] }) {
  const options = [...new Set([...(SUBCATS[category] || []), ...extra, value].filter(Boolean))].sort()
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState('')
  if (typing) {
    const done = () => { const v = draft.trim().toUpperCase(); if (v) onChange(v); setTyping(false); setDraft('') }
    return (
      <div className="subcat-new">
        <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Nom de la nouvelle sous-catégorie"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape') setTyping(false) }} />
        <button type="button" className="btn small primary" onClick={done}>OK</button>
        <button type="button" className="btn small ghost" onClick={() => setTyping(false)}>✕</button>
      </div>
    )
  }
  return (
    <select value={value || ''} onChange={(e) => (e.target.value === '__new' ? setTyping(true) : onChange(e.target.value))}>
      <option value="">— Aucune —</option>
      {options.map((s) => <option key={s} value={s} data-no-translate>{s}</option>)}
      <option value="__new">+ Nouvelle sous-catégorie…</option>
    </select>
  )
}
