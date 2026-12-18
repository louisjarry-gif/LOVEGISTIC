import { useMemo, useState } from 'react'
import { articleName, normalize } from '../lib/format'
import { Thumb } from './ui.jsx'

// Champ de recherche pour ajouter un article à une demande
export default function ArticleSearch({ stock, onPick, filter, placeholder = 'Ajouter un article (nom ou référence)…', hideStock }) {
  const [s, setS] = useState('')
  const results = useMemo(() => {
    const n = normalize(s).trim()
    if (n.length < 2) return []
    return stock.list.filter((a) => {
      if (filter && !filter(a)) return false
      const hay = normalize([a.name_fr, a.name_en, a.name_pt, a.reference, a.subcategory].join(' '))
      return n.split(/\s+/).every((w) => hay.includes(w))
    }).slice(0, 12)
  }, [s, stock, filter])
  return (
    <div className="article-search">
      <input type="search" value={s} onChange={(e) => setS(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} placeholder={placeholder} />
      {results.length > 0 && (
        <div className="dropdown">
          {results.map((a) => (
            <button type="button" key={a.id} onClick={() => { onPick(a); setS('') }}>
              <Thumb photos={a.photos} size={36} />
              <span className="grow">{articleName(a)}<br /><small className="muted">{a.reference}</small></span>
              {!hideStock && <small>{a.total} en stock</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
