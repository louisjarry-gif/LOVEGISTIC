import { currentLang, currentLocale } from './i18n.jsx'
export const STATUS = {
  reservation: { label: 'Pré-réservation', color: '#7c3aed' },
  en_demande: { label: 'En demande', color: '#d97706' },
  en_preparation: { label: 'En préparation', color: '#2563eb' },
  preparee: { label: 'En attente de livraison', color: '#0891b2' },
  en_livraison: { label: 'En cours de livraison', color: '#0d9488' },
  livree: { label: 'Livrée', color: '#059669' },
  recuperee: { label: 'Récupérée, retour à contrôler', color: '#65a30d' },
  terminee: { label: 'Terminée', color: '#6b7280' },
  annulee: { label: 'Annulée', color: '#9ca3af' },
}
export const ACTIVE_STATUSES = ['reservation', 'en_demande', 'en_preparation', 'preparee', 'en_livraison', 'livree', 'recuperee']
// Libellé du statut selon le type de demande (livraison au dépôt : « Réceptionnée »)
const RETRAIT = {
  preparee: { label: 'Prête au dépôt', color: '#0891b2' },
  livree: { label: 'Récupérée au dépôt (retour attendu)', color: '#059669' },
  recuperee: { label: 'Rapportée au dépôt, retour à contrôler', color: '#65a30d' },
}
// Animations : validation par le chef de projet, remise à l'animateur, retour déclaré puis vérifié
export const ANIMATION_STATUS = {
  en_demande: { label: 'À valider par le chef de projet', color: '#d97706' },
  en_preparation: { label: 'Validée, en préparation', color: '#2563eb' },
  preparee: { label: 'Prête, à remettre à l\'animateur', color: '#0891b2' },
  livree: { label: 'Matériel remis à l\'animateur', color: '#059669' },
  recuperee: { label: 'Retour déclaré, à vérifier', color: '#65a30d' },
  terminee: { label: 'Terminée', color: '#6b7280' },
}
export const statusInfo = (status, kind) => (kind === 'depot' && status === 'terminee' ? { label: 'Réceptionnée', color: '#059669' }
  : (kind === 'retrait' && RETRAIT[status]) || (kind === 'animation' && ANIMATION_STATUS[status]) || STATUS[status] || { label: status, color: '#999' })
export const ANIM_PURPLE = '#7c3aed'
// Dates d'animation lisibles : « 23/12/2026, 24/12/2026 »
export const fmtDates = (ds) => (ds || []).map((d) => d.split('-').reverse().join('/')).join(', ')
export const KEEMIA_BLUE = '#058499'
// Créneaux d'ouverture du dépôt (minutes depuis minuit) : 9h30-12h30 et 14h-18h
export const DEPOT_SLOTS = [[570, 750], [840, 1080]]
export const PAST_STATUSES = ['terminee', 'annulee']

export const STATES = [
  { key: 'bon', label: 'Bon', short: 'B', color: '#16a34a' },
  { key: 'moyen', label: 'Moyen', short: 'M', color: '#d97706' },
  { key: 'mauvais', label: 'Mauvais', short: 'Mv', color: '#dc2626' },
  { key: 'hs', label: 'HS', short: 'HS', color: '#4b5563' },
]
export const stateLabel = (k) => STATES.find((s) => s.key === k)?.label || k

export const ROLES = { admin: 'Administrateur', client: 'Client Events (SuperBock)', client_com: 'Client commercial (SuperBock)', logistique: 'Logistique (Keemia)', chef_projet: 'Chef de Projet (Keemia)', regisseur: 'Régisseur (Keemia)', commercial: 'Commercial (Keemia)', animateur: 'Animateur (Keemia)' }

export const QUOTE_CATS = { gestion: 'Gestion', transport: 'Transport', rh: 'RH', autre: 'Autre' }
export const QUOTE_STATUS = {
  brouillon: { label: 'Brouillon', color: '#9ca3af' },
  a_valider_sb: { label: 'À valider par Super Bock', color: '#d97706' },
  validee: { label: 'Validé', color: '#059669' },
  refusee: { label: 'Refusé', color: '#dc2626' },
  remplacee: { label: 'Remplacé par une nouvelle version', color: '#6b7280' },
}
const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
export const fmtEur = (n) => eur.format(+n || 0)

const fmts = {}
function fmt(kind) {
  const loc = currentLocale()
  const k = kind + loc
  if (!fmts[k]) fmts[k] = new Intl.DateTimeFormat(loc, kind === 'dt'
    ? { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }
    : { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' })
  return fmts[k]
}
export const fmtDateTime = (d) => (d ? fmt('dt').format(new Date(d)) : '—')
export const fmtDate = (d) => (d ? fmt('d').format(new Date(d)) : '—')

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
export const articleName = (a, lang = currentLang()) => (a ? a[`name_${lang}`] || a.name_fr || a.name_en : '')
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
// Sous-catégories par catégorie (chargées depuis la base, gérées dans l'Admin)
export const SUBCATS = {}
// Remplace les catégories par celles de la base (l'ordre de l'objet suit « position »)
export function setCategories(cats, subs = []) {
  if (!cats?.length) return
  for (const k of Object.keys(CATEGORIES)) delete CATEGORIES[k]
  for (const c of [...cats].sort((a, b) => a.position - b.position || a.name_fr.localeCompare(b.name_fr))) {
    CATEGORIES[c.code] = { fr: c.name_fr, en: c.name_en || c.name_fr, pt: c.name_pt || c.name_fr }
  }
  for (const k of Object.keys(SUBCATS)) delete SUBCATS[k]
  for (const s of subs) (SUBCATS[s.category] ||= []).push(s.name)
  for (const k of Object.keys(SUBCATS)) SUBCATS[k].sort()
}
export const catLabel = (c, lang = currentLang()) => CATEGORIES[c]?.[lang] || CATEGORIES[c]?.fr || c

// Surfaces : 1 palette 80 × 120 cm = 0,96 m²
export const PALLET_M2 = 0.96
export const fmtM2 = (n) => (n == null ? '—' : `${(+n).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} m²`)
export const fmtPallets = (m2) => `≈ ${(+m2 / PALLET_M2).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} palettes`
export const RETURN_MODES = { doit: 'Doit revenir', facultatif: 'Retour facultatif', non: 'Ne revient pas' }
export const depotName = (depots, id) => (depots || []).find((d) => d.id === id)?.name || (depots || []).find((d) => d.is_default)?.name || ''
