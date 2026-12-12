// Fonction serveur (Vercel) : invitation d'un utilisateur par l'administrateur.
// Variables d'environnement : VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non autorisée' })
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return res.status(500).json({ error: 'Serveur non configuré (clé de service manquante)' })
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  const token = (req.headers.authorization || '').replace(/^Bearer /, '')
  const { data: caller } = await admin.auth.getUser(token)
  if (!caller?.user) return res.status(401).json({ error: 'Non connecté' })
  const { data: me } = await admin.from('profiles').select('role, active').eq('id', caller.user.id).single()
  if (me?.role !== 'admin' || !me.active) return res.status(403).json({ error: 'Réservé aux administrateurs' })

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}
  const email = String(body.email || '').trim().toLowerCase()
  const role = ['admin', 'client', 'client_com', 'logistique', 'chef_projet', 'regisseur', 'commercial', 'animateur'].includes(body.role) ? body.role : null
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !role) return res.status(400).json({ error: 'Email ou profil invalide' })

  const origin = req.headers.origin || `https://${req.headers.host}`
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: origin })
  if (error) {
    const msg = /already been registered|already registered|exists/i.test(error.message) ? 'Un compte existe déjà avec cet email.' : error.message
    return res.status(400).json({ error: msg })
  }
  await admin.from('profiles').upsert({
    id: data.user.id, email, role,
    first_name: body.first_name || '', last_name: body.last_name || '', phone: body.phone || '',
  })
  return res.status(200).json({ ok: true })
}
