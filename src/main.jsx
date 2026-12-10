import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './lib/auth.jsx'
import { configured } from './lib/supabase'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {configured ? (
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    ) : (
      <div className="center-page"><div className="card"><h2>Configuration manquante</h2><p>Les variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY ne sont pas définies.</p></div></div>
    )}
  </StrictMode>,
)
