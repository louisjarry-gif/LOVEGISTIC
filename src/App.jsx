import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './lib/auth.jsx'
import Layout from './components/Layout.jsx'
import Login from './pages/Login.jsx'
import SetPassword from './pages/SetPassword.jsx'
import Catalogue from './pages/Catalogue.jsx'
import Requests from './pages/Requests.jsx'
import RequestEdit from './pages/RequestEdit.jsx'
import RequestDetail from './pages/RequestDetail.jsx'
import Sites from './pages/Sites.jsx'
import Stock from './pages/Stock.jsx'
import ArticleEdit from './pages/ArticleEdit.jsx'
import Planning from './pages/Planning.jsx'
import Keemia from './pages/Keemia.jsx'
import Admin from './pages/Admin.jsx'
import Profile from './pages/Profile.jsx'
import Notifications from './pages/Notifications.jsx'
import InboundEdit from './pages/InboundEdit.jsx'
import Quotes from './pages/Quotes.jsx'
import QuoteEdit from './pages/QuoteEdit.jsx'
import Missions from './pages/Missions.jsx'

export default function App() {
  const { session, profile, recovery, isStaff, isAdmin, isRegisseur, readOnly } = useAuth()
  if (session === undefined) return <div className="center-page"><div className="spinner" /></div>
  if (recovery && session) return <SetPassword />
  if (!session) return <Login />
  if (!profile) return <div className="center-page"><div className="spinner" /></div>
  if (!profile.active) return <div className="center-page"><div className="card">Ton compte est désactivé. Contacte l'administrateur.</div></div>

  if (isRegisseur) return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/missions" replace />} />
        <Route path="/missions" element={<Missions />} />
        <Route path="/demandes/:id" element={<RequestDetail />} />
        <Route path="/profil" element={<Profile />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="*" element={<Navigate to="/missions" replace />} />
      </Routes>
    </Layout>
  )

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to={isStaff ? '/keemia' : '/superbock'} replace />} />
        <Route path="/superbock" element={<Catalogue />} />
        <Route path="/demandes" element={<Requests />} />
        {!readOnly && <Route path="/demandes/nouvelle" element={<RequestEdit />} />}
        <Route path="/demandes/:id" element={<RequestDetail />} />
        {!readOnly && <Route path="/demandes/:id/modifier" element={<RequestEdit />} />}
        {!readOnly && <Route path="/depot/nouvelle" element={<InboundEdit />} />}
        {!readOnly && <Route path="/depot/:id/modifier" element={<InboundEdit />} />}
        <Route path="/devis" element={<Quotes />} />
        <Route path="/devis/:id" element={<QuoteEdit />} />
        {!readOnly && <Route path="/sites" element={<Sites />} />}
        <Route path="/planning" element={<Planning />} />
        <Route path="/profil" element={<Profile />} />
        <Route path="/notifications" element={<Notifications />} />
        {isStaff && <Route path="/stock" element={<Stock />} />}
        {isStaff && <Route path="/stock/:id" element={<ArticleEdit />} />}
        {isStaff && <Route path="/keemia" element={<Keemia />} />}
        {isAdmin && <Route path="/admin" element={<Admin />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}
