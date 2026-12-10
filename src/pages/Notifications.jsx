import { Link } from 'react-router-dom'
import { supabase, q } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { fmtDateTime } from '../lib/format'
import { Loading, Empty, ErrorBox } from '../components/ui.jsx'

export default function Notifications() {
  const { data, error, reload } = useAsync(() => q(supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100)))
  async function markAll() {
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)
    window.dispatchEvent(new Event('notifications-changed'))
    reload()
  }
  async function markOne(n) {
    if (!n.read_at) {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id)
      window.dispatchEvent(new Event('notifications-changed'))
    }
  }
  return (
    <div className="page narrow">
      <div className="page-head">
        <h1>Notifications</h1>
        <button className="btn ghost" onClick={markAll}>Tout marquer comme lu</button>
      </div>
      <ErrorBox error={error} />
      {!data ? <Loading /> : data.length === 0 ? <Empty>Aucune notification pour l'instant.</Empty> : (
        <div className="list">
          {data.map((n) => (
            <Link key={n.id} to={n.link || '#'} onClick={() => markOne(n)} className={'list-item notif' + (n.read_at ? '' : ' unread')}>
              <div><strong>{n.title}</strong><div className="muted">{(n.body || '').replace(/#\d+\s*(·\s*)?/g, '')}</div></div>
              <small className="muted">{fmtDateTime(n.created_at)}</small>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
