import { useState } from 'react'
import { supabase, humanError } from '../lib/supabase'
import { uploadPhoto } from '../lib/upload'
import { useAuth } from '../lib/auth.jsx'
import { CATEGORIES } from '../lib/format'
import SubcategorySelect from './SubcategorySelect.jsx'
import { Modal, Field, ErrorBox } from './ui.jsx'

export const DIMS = [['length_cm', 'Longueur (cm)'], ['width_cm', 'Largeur (cm)'], ['height_cm', 'Hauteur (cm)'], ['diameter_cm', 'Diamètre (cm)'], ['weight_kg', 'Poids (kg)']]

// Le client propose un nouvel article (fiche complète) ; la logistique le valide avant de l'intégrer au stock
export default function ProposeArticle({ onCreated, onClose }) {
  const { profile } = useAuth()
  const [f, setF] = useState({ name_fr: '', name_en: '', name_pt: '', reference: '', category: 'OTHER', subcategory: '', conditioning: '', comment: '', length_cm: '', width_cm: '', height_cm: '', diameter_cm: '', weight_kg: '' })
  const [files, setFiles] = useState([])
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  async function save(e) {
    e.preventDefault(); setBusy(true); setError(null)
    try {
      const urls = []
      for (const file of files) urls.push(await uploadPhoto(file, `proposals/${profile.id}`))
      const data = { ...f }
      for (const [k] of DIMS) data[k] = String(f[k]).replace(',', '.')
      const { data: id, error } = await supabase.rpc('propose_article', { p_data: data, p_photos: urls })
      if (error) throw error
      onCreated(id)
    } catch (err) { setError(humanError(err)) } finally { setBusy(false) }
  }

  return (
    <Modal title="Proposer un nouvel article" onClose={onClose} wide>
      <p className="muted small">L'article n'existe pas encore dans le stock ? Décris-le ici. La logistique Keemia le vérifiera (et pourra compléter la fiche) avant de l'intégrer définitivement au stock.</p>
      <form onSubmit={save} className="form">
        <ErrorBox error={error} />
        <Field label="Nom (FR)" required><input value={f.name_fr} onChange={set('name_fr')} required /></Field>
        <div className="row2">
          <Field label="Nom (EN)"><input value={f.name_en} onChange={set('name_en')} /></Field>
          <Field label="Nom (PT)"><input value={f.name_pt} onChange={set('name_pt')} /></Field>
        </div>
        <div className="row2">
          <Field label="Catégorie">
            <select value={f.category} onChange={set('category')}>{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v.fr}</option>)}</select>
          </Field>
          <Field label="Sous-catégorie"><SubcategorySelect category={f.category} value={f.subcategory} onChange={(v) => setF((x) => ({ ...x, subcategory: v }))} /></Field>
        </div>
        <Field label="Référence (si tu la connais)"><input value={f.reference} onChange={set('reference')} placeholder="Sinon Keemia en attribuera une" /></Field>
        <div className="dims-inputs">
          {DIMS.map(([k, label]) => <label key={k}>{label}<input inputMode="decimal" value={f[k]} onChange={set(k)} /></label>)}
        </div>
        <Field label="Conditionnement"><input value={f.conditioning} onChange={set('conditioning')} /></Field>
        <Field label="Description / commentaire"><textarea rows={2} value={f.comment} onChange={set('comment')} /></Field>
        <label className="btn small">📷 Photos ({files.length})<input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles([...files, ...e.target.files])} /></label>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose}>Annuler</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Envoi…' : 'Proposer cet article'}</button>
        </div>
      </form>
    </Modal>
  )
}
