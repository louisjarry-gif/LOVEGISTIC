import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { supabase } from './supabase'

const AuthCtx = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined)
  const [profile, setProfile] = useState(null)
  const [recovery, setRecovery] = useState(false)

  const loadProfile = useCallback(async (s) => {
    if (!s) { setProfile(null); return }
    const { data } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    setProfile(data)
  }, [])

  useEffect(() => {
    // Lien d'invitation ou de réinitialisation : il faut choisir un mot de passe
    if (/type=(invite|recovery|signup)/.test(window.location.hash)) setRecovery(true)
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); loadProfile(data.session) })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      setSession(s)
      loadProfile(s)
    })
    return () => sub.subscription.unsubscribe()
  }, [loadProfile])

  const value = {
    session, profile, recovery, setRecovery,
    role: profile?.role,
    isAdmin: profile?.role === 'admin',
    isStaff: profile?.role === 'admin' || profile?.role === 'logistique',
    isClient: profile?.role === 'client',
    isRegisseur: profile?.role === 'regisseur',
    isCommercial: profile?.role === 'commercial',
    readOnly: profile?.role === 'commercial',
    reloadProfile: () => loadProfile(session),
    signOut: () => supabase.auth.signOut(),
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
