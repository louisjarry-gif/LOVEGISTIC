import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStock } from '../lib/data'
import { cart, useCart } from '../lib/cart'
import { useAuth } from '../lib/auth.jsx'
import { articleName, catLabel, normalize, unitCode } from '../lib/format'
import { Modal, Gallery, StateCounts, StateDot, Thumb, Loading, ErrorBox, Empty } from '../components/ui.jsx'
import { Flag, StepsIcon, WarnSign } from '../components/Icons.jsx'
import { BarScene, StringLights } from '../components/Decor.jsx'

const LANGS = [{ k: 'fr', l: 'FR' }, { k: 'en', l: 'EN' }, { k: 'pt', l: 'PT' }]
const T = {
  fr: { search: 'Rechercher un article (ex. : frigo, parasol, ecocup…)', all: 'Tout', empty: 'Afficher les articles épuisés', inStock: 'en stock', add: 'Ajouter à ma sélection', units: 'Références individualisées', choose: 'Choisir', chosen: 'Sélectionné', qty: 'Quantité', selection: 'Ma sélection', create: 'Créer la demande', noResult: 'Aucun article ne correspond à ta recherche.', out: 'Sorti', anyUnit: 'Ou laisser Keemia choisir les références :', dims: 'Dimensions', weight: 'Poids', length: 'L', width: 'l', height: 'H', bad: 'Contient des pièces en mauvais état' },
  en: { search: 'Search an item (e.g. fridge, parasol, ecocup…)', all: 'All', empty: 'Show out-of-stock items', inStock: 'in stock', add: 'Add to my selection', units: 'Individualised references', choose: 'Choose', chosen: 'Selected', qty: 'Quantity', selection: 'My selection', create: 'Create the request', noResult: 'No item matches your search.', out: 'Out', anyUnit: 'Or let Keemia pick the references:', dims: 'Dimensions', weight: 'Weight', length: 'L', width: 'W', height: 'H', bad: 'Some pieces are in bad condition' },
  pt: { search: 'Procurar um artigo (ex.: frigorífico, guarda-sol, copo…)', all: 'Tudo', empty: 'Mostrar artigos esgotados', inStock: 'em stock', add: 'Adicionar à minha seleção', units: 'Referências individualizadas', choose: 'Escolher', chosen: 'Selecionado', qty: 'Quantidade', selection: 'A minha seleção', create: 'Criar o pedido', noResult: 'Nenhum artigo corresponde à pesquisa.', out: 'Fora', anyUnit: 'Ou deixar a Keemia escolher as referências:', dims: 'Dimensões', weight: 'Peso', length: 'C', width: 'L', height: 'A', bad: 'Algumas peças estão em mau estado' },
}

export default function Catalogue() {
  const { data, error } = useStock()
  const { isStaff } = useAuth()
  const selection = useCart()
  const [lang, setLang] = useState(localStorage.getItem('lang') || 'fr')
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')
  const [showEmpty, setShowEmpty] = useState(false)
  const [open, setOpen] = useState(null)
  const t = T[lang]

  const changeLang = (l) => { setLang(l); localStorage.setItem('lang', l) }

  const categories = useMemo(() => data ? [...new Set(data.list.map((a) => a.category))].sort() : [], [data])
  const filtered = useMemo(() => {
    if (!data) return []
    const s = normalize(search).trim()
    return data.list.filter((a) => {
      if (cat && a.category !== cat) return false
      if (!showEmpty && a.total === 0 && !s) return false
      if (!s) return true
      const hay = normalize([a.name_fr, a.name_en, a.name_pt, a.reference, a.subcategory, catLabel(a.category, 'fr'), catLabel(a.category, 'en'), catLabel(a.category, 'pt')].join(' '))
      return s.split(/\s+/).every((w) => hay.includes(w))
    })
  }, [data, search, cat, showEmpty])

  const grouped = useMemo(() => {
    const g = {}
    for (const a of filtered) (g[a.category] ||= []).push(a)
    return Object.entries(g)
  }, [filtered])

  return (
    <div className="page">
      <section className="hero">
        <StringLights />
        <BarScene />
        <div>
          <h1>Le stock <em>Super Bock</em></h1>
          <p>Consulte le matériel disponible et prépare tes demandes de livraison et de récupération.</p>
        </div>
        <div className="lang-switch">
          {LANGS.map((l) => <button key={l.k} className={lang === l.k ? 'active' : ''} onClick={() => changeLang(l.k)}><Flag lang={l.k} />{l.l}</button>)}
        </div>
      </section>

      <div className="toolbar sticky">
        <input className="search" type="search" placeholder={t.search} value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="chips">
          <button className={!cat ? 'chip active' : 'chip'} onClick={() => setCat('')}>{t.all}</button>
          {categories.map((c) => <button key={c} className={cat === c ? 'chip active' : 'chip'} onClick={() => setCat(c)}>{catLabel(c, lang)}</button>)}
        </div>
        <label className="check small"><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> {t.empty}</label>
      </div>

      <ErrorBox error={error} />
      {!data ? <Loading /> : filtered.length === 0 ? <Empty>{t.noResult}</Empty> : grouped.map(([c, items]) => (
        <section key={c}>
          <h2 className="cat-title">{catLabel(c, lang)} <small>{items.length}</small></h2>
          <div className="grid">
            {items.map((a) => {
              const inCart = selection.filter((l) => l.article_id === a.id).reduce((s, l) => s + l.qty_delivery, 0)
              return (
                <div key={a.id} className={'article-card' + (a.total === 0 ? ' dim' : '') + (isStaff && a.alert ? ' alert' : '')} onClick={() => setOpen(a)}>
                  <div className="article-photo">
                    {a.photos[0] ? <img src={a.photos[0].url} alt="" loading="lazy" /> : <span>📷</span>}
                    {inCart > 0 && <span className="in-cart">✓ {inCart}</span>}
                    {isStaff && a.alert && <span className="alert-flag" title="Seuil d'alerte atteint">!</span>}
                  </div>
                  <div className="article-info">
                    <strong>{articleName(a, lang)}</strong>
                    <small className="muted">{a.reference}</small>
                    <div className="article-qty">
                      <span><b>{a.total}</b> {t.inStock}{a.stock.bad > 0 && <WarnSign title={t.bad} />}</span>
                      <StateCounts stock={a.stock} compact />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}

      {selection.length > 0 && (
        <Link to="/demandes/nouvelle" className="floating-cart"><StepsIcon /> {t.selection} ({selection.length}) · {t.create} →</Link>
      )}

      {open && <ArticleModal a={open} lang={lang} t={t} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ArticleModal({ a, lang, t, onClose }) {
  const selection = useCart()
  const [qty, setQty] = useState(1)
  const isChosen = (u) => selection.some((l) => l.unit_id === u.id)
  return (
    <Modal title={articleName(a, lang)} onClose={onClose} wide>
      <div className="article-detail">
        <Gallery photos={a.photos} />
        <div>
          <p className="muted">{a.reference} · {catLabel(a.category, lang)} / {a.subcategory}</p>
          <div className="article-qty big">
            <span className="big-qty"><b>{a.total}</b> {t.inStock}{a.stock.bad > 0 && <WarnSign title={t.bad} />}</span>
            <StateCounts stock={a.stock} />
          </div>
          <Dimensions a={a} t={t} />
          {a.comment && <p className="note">💬 {a.comment}</p>}
          {a.conditioning && <p className="note">📦 {a.conditioning}</p>}
          {a.instruction && <p className="note">ℹ️ {a.instruction}</p>}
          {lang !== 'fr' && <p className="muted small">FR : {a.name_fr}</p>}

          {a.individualized ? (
            <>
              <h4>{t.units}</h4>
              <div className="units">
                {a.units.map((u) => (
                  <div key={u.id} className={'unit-row' + (!u.in_stock || u.state === 'hs' ? ' dim' : '')}>
                    <Thumb photos={u.photos.length ? u.photos : a.photos} size={48} />
                    <div className="grow"><strong>{unitCode(a, u)}</strong> <StateDot state={u.state} />{!u.in_stock && <span className="muted"> · {t.out}</span>}{u.comment && <div className="muted small">{u.comment}</div>}</div>
                    {u.in_stock && u.state !== 'hs' && (isChosen(u)
                      ? <button className="btn small ghost" onClick={() => cart.remove(a.id, u.id)}>✓ {t.chosen}</button>
                      : <button className="btn small" onClick={() => cart.add(a.id, u.id, 1)}>{t.choose}</button>)}
                  </div>
                ))}
              </div>
              <p className="muted small">{t.anyUnit}</p>
            </>
          ) : null}
          <div className="add-row">
            <label>{t.qty} <input type="number" min="1" value={qty} onChange={(e) => setQty(Math.max(1, +e.target.value || 1))} /></label>
            <button className="btn primary" onClick={() => { cart.add(a.id, null, qty); onClose() }}>{t.add}</button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export function Dimensions({ a, t }) {
  const n = (v) => (v == null || v === '' ? null : String(+v).replace('.', ','))
  const lwh = [[t.length, a.length_cm], [t.width, a.width_cm], [t.height, a.height_cm]].filter(([, v]) => n(v))
  const items = []
  if (lwh.length) items.push(lwh.map(([k, v]) => `${k} ${n(v)}`).join(' × ') + ' cm')
  if (n(a.diameter_cm)) items.push(`Ø ${n(a.diameter_cm)} cm`)
  if (n(a.weight_kg)) items.push(`${t.weight} ${n(a.weight_kg)} kg`)
  if (!items.length) return null
  return <div className="dims" title={t.dims}>📐 {items.map((x) => <span key={x}>{x}</span>)}</div>
}
