export const STATUS = {
  reservation: { label: 'Pré-réservation', color: '#7c3aed' },
  en_demande: { label: 'En demande', color: '#d97706' },
  en_preparation: { label: 'En préparation', color: '#2563eb' },
  preparee: { label: 'En attente de livraison', color: '#0891b2' },
  livree: { label: 'Livrée', color: '#059669' },
  recuperee: { label: 'Récupérée, retour à contrôler', color: '#65a30d' },
  terminee: { label: 'Terminée', color: '#6b7280' },
  annulee: { label: 'Annulée', color: '#9ca3af' },
}
export const ACTIVE_STATUSES = ['reservation', 'en_demande', 'en_preparation', 'preparee', 'livree', 'recuperee']
export const PAST_STATUSES = ['terminee', 'annulee']

export const STATES = [
  { key: 'bon', label: 'Bon', short: 'B', color: '#16a34a' },
  { key: 'moyen', label: 'Moyen', short: 'M', color: '#d97706' },
  { key: 'mauvais', label: 'Mauvais', short: 'Mv', color: '#dc2626' },
  { key: 'hs', label: 'HS', short: 'HS', color: '#4b5563' },
]
export const stateLabel = (k) => STATES.find((s) => s.key === k)?.label || k

export const ROLES = { admin: 'Administrateur', client: 'Client (SuperBock)', logistique: 'Logistique (Keemia)' }

const dtf = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })
const df = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' })
export const fmtDateTime = (d) => (d ? dtf.format(new Date(d)) : '—')
export const fmtDate = (d) => (d ? df.format(new Date(d)) : '—')

// Valeur pour <input type="datetime-local"> en heure de Paris
export function toLocalInput(d) {
  if (!d) return ''
  const date = new Date(d)
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
  return parts.replace(' ', 'T')
}
// Conversion inverse : la saisie est en heure de Paris
export function fromLocalInput(v) {
  if (!v) return null
  const guess = new Date(v + ':00Z')
  const paris = new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/Paris' }))
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }))
  return new Date(guess.getTime() - (paris - utc)).toISOString()
}

export const personName = (p) => (p ? [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email : '—')

// Nom de l'article dans la langue choisie
export const articleName = (a, lang = 'fr') => (a ? a[`name_${lang}`] || a.name_fr || a.name_en : '')
export const unitCode = (a, u) => `${a.reference}-${String(u.num).padStart(3, '0')}`

export const normalize = (s) => (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export const CATEGORIES = {
  'BAR VISIBILITY': { fr: 'Visibilité bar', en: 'Bar visibility', pt: 'Visibilidade de bar' },
  DRINKS: { fr: 'Boissons', en: 'Drinks', pt: 'Bebidas' },
  FURNITURES: { fr: 'Mobilier', en: 'Furniture', pt: 'Mobiliário' },
  GOODIES: { fr: 'Goodies', en: 'Goodies', pt: 'Brindes' },
  OTHER: { fr: 'Autre', en: 'Other', pt: 'Outros' },
  OUTFIT: { fr: 'Textile', en: 'Outfit', pt: 'Vestuário' },
  'POS ADVERTISING': { fr: 'PLV', en: 'POS advertising', pt: 'Publicidade PDV' },
  SIGN: { fr: 'Signalétique', en: 'Signs', pt: 'Sinalética' },
  TECH: { fr: 'Technique', en: 'Tech', pt: 'Técnica' },
}
export const catLabel = (c, lang = 'fr') => CATEGORIES[c]?.[lang] || c
