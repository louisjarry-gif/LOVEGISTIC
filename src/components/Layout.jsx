import { NavLink, Link } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth.jsx'
import { supabase } from '../lib/supabase'
import { useCart } from '../lib/cart'
import Logo from './Logo.jsx'
import { StepsIcon, TruckIcon, KeemiaIcon } from './Icons.jsx'
import LangSwitch from './LangSwitch.jsx'

export default function Layout({ children }) {
  const { profile, isStaff, isAdmin, isRegisseur, isClientCom, isChef, isOffice, isAnimateur, readOnly, signOut } = useAuth()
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
    { to: '/missions', label: 'Mes missions', icon: <TruckIcon size={18} /> },
  ] : isAnimateur ? [
    { to: '/mes-animations', label: 'Mes animations', icon: <img className="nav-img" src="/icones/animations.svg" alt="" /> },
  ] : isClientCom ? [
    { to: '/animations', label: 'Animations', icon: <img className="nav-img" src="/icones/animations.svg" alt="" /> },
    { to: '/demandes', label: 'Demandes', icon: '📋' },
    { to: '/sites', label: 'Sites', icon: '📍' },
    { to: '/planning', label: 'Planning', icon: '📅' },
  ] : [
    { to: '/superbock', label: 'Superstock', icon: <img className="nav-img" src="/icones/superstock.svg" alt="" /> },
    { to: '/animations', label: 'Animations', icon: <img className="nav-img" src="/icones/animations.svg" alt="" /> },
    { to: '/demandes', label: 'Demandes', icon: '📋' },
    { to: '/devis', label: 'Devis', icon: <img className="nav-img" src="/icones/devis.svg" alt="" /> },
    !readOnly && { to: '/sites', label: 'Sites', icon: '📍' },
    (isStaff || isChef) && { to: '/stock', label: 'Stock', icon: <img className="nav-img" src="/icones/stock.svg" alt="" /> },
    { to: '/planning', label: 'Planning', icon: '📅' },
    isStaff && { to: '/keemia', label: 'Suivi', icon: '🚚' },
    isOffice && { to: '/refacturation', label: 'Refacturation', icon: '🧾' },
    isAdmin && { to: '/admin', label: 'Admin', icon: '⚙️' },
  ].filter(Boolean)

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand"><Logo /><KeemiaIcon size={36} /></span>
        <nav className="tabs desktop-only">
          {tabs.map((t) => <NavLink key={t.to} to={t.to}>{t.label}</NavLink>)}
        </nav>
        <div className="top-actions">
          {!isRegisseur && !readOnly && (
            <div className="pill-group">
              <Link to="/demandes/nouvelle" className="sel-btn" title="Ma sélection : créer une demande">
                <StepsIcon size={22} />{cart.length > 0 && <span className="badge">{cart.length}</span>}
              </Link>
            </div>
          )}
          <Link to="/notifications" className="icon-btn" title="Notifications">
            🔔{unread > 0 && <span className="badge">{unread}</span>}
          </Link>
          <Link to="/profil" className="icon-btn avatar" title="Mon profil">
            {profile.avatar_url ? <img className="avatar-img" src={profile.avatar_url} alt="" /> : (profile.first_name?.[0] || profile.email[0]).toUpperCase()}
          </Link>
          <button className="link desktop-only" onClick={signOut}>Déconnexion</button>
          <LangSwitch compact />
        </div>
      </header>
      <main className="content">{children}</main>
      {tabs.length > 0 && <nav className="bottom-nav mobile-only">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to}><span className={typeof t.icon === 'string' ? '' : 'nav-steps'}>{t.icon}</span><small>{t.label}</small></NavLink>
        ))}
      </nav>}
    </div>
  )
}
