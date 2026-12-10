import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'
import { supabase } from './lib/supabase'
import { AuthProvider } from './lib/auth.jsx'
import { configured } from './lib/supabase'
import { LangProvider } from './lib/i18n.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {configured ? (
      <BrowserRouter>
        <AuthProvider>
          <LangProvider onChange={saveLang}>
            <App />
          </LangProvider>
        </AuthProvider>
      </BrowserRouter>
    ) : (
      <div className="center-page"><div className="card"><h2>Configuration manquante</h2><p>Les variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY ne sont pas définies.</p></div></div>
    )}
  </StrictMode>,
)

// Mémorise la langue choisie sur le profil (pour les prochaines connexions)
function saveLang(lang) {
  supabase.auth.getSession().then(({ data }) => {
    const uid = data.session?.user?.id
    if (uid) supabase.from('profiles').update({ lang }).eq('id', uid).then(() => {})
  })
}
