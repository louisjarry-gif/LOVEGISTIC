import { NavLink, Link } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth.jsx'
import { supabase } from '../lib/supabase'
import { useCart } from '../lib/cart'
import Logo from './Logo.jsx'
import { StepsIcon, TruckIcon } from './Icons.jsx'
import LangSwitch from './LangSwitch.jsx'

export default function Layout({ children }) {
  const { profile, isStaff, isAdmin, isRegisseur, signOut } = useAuth()
  const cart = useCart()
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    let alive = true
    const refresh = () => supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
      .then(({ count }) => alive && setUnread(count || 0))
    refresh()
    const ch = supabase.channel('notif-' + profile.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` }, refresh)
      .subscribe()
    const t = setInterval(refresh, 60000)
    window.addEventListener('notifications-changed', refresh)
    return () => { alive = false; supabase.removeChannel(ch); clearInterval(t); window.removeEventListener('notifications-changed', refresh) }
  }, [profile.id])

  const tabs = isRegisseur ? [
    { to: '/missions', label: 'Mes livraisons', icon: <TruckIcon size={18} /> },
  ] : [
    { to: '/superbock', label: 'SuperBock', icon: '🍺' },
    { to: '/demandes', label: 'Demandes', icon: <StepsIcon size={14} />, wide: true },
    { to: '/sites', label: 'Sites', icon: '📍' },
    isStaff && { to: '/stock', label: 'Stock', icon: '📦' },
    { to: '/planning', label: 'Planning', icon: '📅' },
    { to: '/devis', label: 'Devis', icon: '💶' },
    isStaff && { to: '/keemia', label: 'Keemia', icon: '🚚' },
    isAdmin && { to: '/admin', label: 'Admin', icon: '⚙️' },
  ].filter(Boolean)

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand"><Logo /></Link>
        <nav className="tabs desktop-only">
          {tabs.map((t) => <NavLink key={t.to} to={t.to}>{t.wide && <span className="tab-steps">{t.icon}</span>}{t.label}</NavLink>)}
        </nav>
        <div className="top-actions">
          <span className="desktop-only"><LangSwitch compact /></span>
          {!isRegisseur && (
            <Link to="/demandes/nouvelle" className="icon-btn sel-btn" title="Ma sélection : créer une demande">
              <StepsIcon size={17} />{cart.length > 0 && <span className="badge">{cart.length}</span>}
            </Link>
          )}
          <Link to="/notifications" className="icon-btn" title="Notifications">
            🔔{unread > 0 && <span className="badge">{unread}</span>}
          </Link>
          <Link to="/profil" className="icon-btn avatar" title="Mon profil">
            {profile.avatar_url ? <img className="avatar-img" src={profile.avatar_url} alt="" /> : (profile.first_name?.[0] || profile.email[0]).toUpperCase()}
          </Link>
          <button className="link desktop-only" onClick={signOut}>Déconnexion</button>
        </div>
      </header>
      <main className="content">{children}</main>
      <nav className="bottom-nav mobile-only">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to}><span className={t.wide ? 'nav-steps' : ''}>{t.icon}</span><small>{t.label}</small></NavLink>
        ))}
      </nav>
    </div>
  )
}
