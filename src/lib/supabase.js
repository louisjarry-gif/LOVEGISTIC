import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configured = Boolean(url && key)
export const supabase = configured ? createClient(url, key) : null

// Lance une requête Supabase et renvoie les données, ou lève une erreur lisible
export async function q(promise) {
  const { data, error } = await promise
  if (error) throw new Error(humanError(error))
  return data
}

export function humanError(error) {
  const msg = error?.message || String(error)
  if (msg.includes('CONFLIT_STOCK')) return 'Stock insuffisant sur la période : voir les conflits indiqués.'
  if (msg.includes('Invalid login credentials')) return 'Email ou mot de passe incorrect.'
  if (msg.includes('JWT expired')) return 'Session expirée, reconnecte-toi.'
  if (msg.includes('duplicate key')) return 'Ce nom existe déjà.'
  if (msg.includes('row-level security')) return 'Action non autorisée pour ton profil.'
  return msg
}
