import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStock } from '../lib/data'
import { cart, useCart } from '../lib/cart'
import { useAuth } from '../lib/auth.jsx'
import { articleName, catLabel, normalize, unitCode, fmtDate, fmtM2, fmtPallets, RETURN_MODES } from '../lib/format'
import { supabase } from '../lib/supabase'
import { useAsync } from '../lib/useAsync'
import { Modal, Gallery, StateCounts, StateDot, Thumb, Loading, ErrorBox, Empty, ArticleDocs } from '../components/ui.jsx'
import { StepsIcon, WarnSign, KitIcon } from '../components/Icons.jsx'
import { useLang } from '../lib/i18n.jsx'
import { addToCart } from '../lib/addArticle.js'

const T = {
  fr: { search: 'Rechercher un article (ex. : frigo, parasol, ecocup…)', all: 'Tout', empty: 'Afficher les articles épuisés', inStock: 'en stock', add: 'Ajouter à ma sélection', units: 'Références individualisées', choose: 'Choisir', chosen: 'Sélectionné', qty: 'Quantité', selection: 'Ma sélection', create: 'Créer la demande', noResult: 'Aucun article ne correspond à ta recherche.', out: 'Sorti', anyUnit: 'Ou laisser Keemia choisir les références :', dims: 'Dimensions', weight: 'Poids', length: 'L', width: 'l', height: 'H', bad: 'Contient des pièces en mauvais état' },
}

export default function Catalogue({ animations, embedded }) {
  const { data, error } = useStock()
  const { isStaff, isClientCom } = useAuth()
  const { data: area } = useAsync(() => (animations ? Promise.resolve(null) : supabase.rpc('storage_summary').then((r) => r.data)), [animations])
  const selection = useCart()
  const { lang } = useLang()
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState(null)
  const [showEmpty, setShowEmpty] = useState(false)
  const [open, setOpen] = useState(null)
  const t = T.fr

  // Animations : filtre par type de kit ; Superstock : par catégorie
  const groupOf = (a) => (animations ? a.kit_type || '' : a.category)
  const categories = useMemo(() => data ? [...new Set(data.list.filter((a) => !animations || (a.is_kit && a.kit_animations)).map((a) => (animations ? a.kit_type || '' : a.category)))].sort((x, y) => (x === '') - (y === '') || x.localeCompare(y)) : [], [data, animations])
  const groupLabel = (c) => (animations ? c || 'Autres kits' : catLabel(c, lang))
  const filtered = useMemo(() => {
    if (!data) return []
    const s = normalize(search).trim()
    return data.list.filter((a) => {
      if (a.pending && !isStaff) return false
      if (animations && !(a.is_kit && a.kit_animations)) return false
      if (cat !== null && groupOf(a) !== cat) return false
      if (!showEmpty && a.total === 0 && !s) return false
      if (!s) return true
      const hay = normalize([a.name_fr, a.name_en, a.name_pt, a.reference, a.subcategory, catLabel(a.category, 'fr'), catLabel(a.category, 'en'), catLabel(a.category, 'pt')].join(' '))
      return s.split(/\s+/).every((w) => hay.includes(w))
    })
  }, [data, search, cat, showEmpty, isStaff, animations])

  const grouped = useMemo(() => {
    const g = {}
    for (const a of filtered) (g[groupOf(a)] ||= []).push(a)
    return Object.entries(g).sort(([x], [y]) => categories.indexOf(x) - categories.indexOf(y))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, categories])

  return (
    <div className={embedded ? '' : 'page'}>
      {!embedded && <section className="hero">
        <div>
          {animations ? <>
            <h1><em>Animations</em> - Kits Super Bock</h1>
            <p>Les kits prêts pour vos animations : ajoute-les à ta sélection et crée ta demande de livraison.</p>
          </> : <>
            <h1><em>Super Bock</em> - Superstock Keemia</h1>
            <p>Consulte le matériel disponible et prépare tes demandes de livraison et de récupération.</p>
          </>}
        </div>
      </section>}

      <div className="toolbar sticky">
        <input className="search" type="search" placeholder={t.search} value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="chips">
            <button className={cat === null ? 'chip active' : 'chip'} onClick={() => setCat(null)}>{t.all}</button>
            {categories.filter((c) => !animations || c !== '' || categories.length > 1).map((c) => <button key={c || '-'} className={cat === c ? 'chip active' : 'chip'} onClick={() => setCat(c)}>{groupLabel(c)}</button>)}
          </div>
        <div className="chips-row">
          <label className="check small"><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> {t.empty}</label>
          {area && !isClientCom && <p className="toolbar-area">📐 Surface occupée au dépôt : <b>{fmtM2(area.m2)}</b> · {fmtPallets(area.m2)}</p>}
        </div>
      </div>

      <ErrorBox error={error} />
      {!data ? <Loading /> : filtered.length === 0 ? <Empty>{t.noResult}</Empty> : grouped.map(([c, items]) => (
        <section key={c}>
          <h2 className="cat-title">{groupLabel(c)} <small>{items.length}</small></h2>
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
                    <small className="muted">{a.reference}{a.is_kit && <span className="kit-tag"><KitIcon size={12} /> Kit</span>}</small>
                    <QtyLine a={a} t={t} />
                    <StateCounts stock={a.stock} compact />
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

      {open && <ArticleModal a={open} stock={data} lang={lang} t={t} onClose={() => setOpen(null)} />}
    </div>
  )
}

export function ArticleModal({ a, stock, lang, t = T.fr, onClose }) {
  const { readOnly } = useAuth()
  const selection = useCart()
  const [qty, setQty] = useState(1)
  const [added, setAdded] = useState(null)
  function add(unitId, n) {
    const res = addToCart(stock, a, unitId, n)
    if (res.suggest.length || res.auto.length) setAdded(res)
    else if (!unitId) onClose()
  }
  const isChosen = (u) => selection.some((l) => l.unit_id === u.id)
  return (
    <Modal title={articleName(a, lang)} onClose={onClose} wide>
      <div className="article-detail">
        <Gallery photos={a.photos} />
        <div>
          <p className="muted">{a.reference} · {catLabel(a.category, lang)} / {a.subcategory}</p>
          <QtyLine a={a} t={t} big />
          <StateCounts stock={a.stock} />
          <Dimensions a={a} t={t} />
          {a.comment && <p className="note">💬 {a.comment}</p>}
          {a.conditioning && <p className="note">📦 {a.conditioning}</p>}
          {a.instruction && <p className="note">ℹ️ {a.instruction}</p>}
          {lang !== 'fr' && <p className="muted small">FR : {a.name_fr}</p>}
          <ArticleDocs a={a} />
          {a.is_kit && a.components.length > 0 && (
            <>
              <h4><KitIcon /> Contenu du kit</h4>
              <ul className="kit-list">
                {a.components.map((c) => { const b = stock.byId[c.article_id]; return b ? <li key={c.article_id}><Thumb photos={b.photos} size={32} /><span className="grow">{c.qty} × {articleName(b, lang)}</span><small className="muted">{RETURN_MODES[c.return_mode]}</small></li> : null })}
              </ul>
            </>
          )}

          {a.individualized ? (
            <>
              <h4>{t.units}</h4>
              <div className="units">
                {a.units.map((u) => (
                  <div key={u.id} className={'unit-row' + (!u.in_stock || u.state === 'hs' ? ' dim' : '')}>
                    <Thumb photos={u.photos.length ? u.photos : a.photos} size={48} />
                    <div className="grow"><strong>{unitCode(a, u)}</strong> <StateDot state={u.state} />{!u.in_stock && <span className="muted"> · {t.out}</span>}{u.comment && <div className="muted small">{u.comment}</div>}</div>
                    {!readOnly && u.in_stock && u.state !== 'hs' && (isChosen(u)
                      ? <button className="btn small ghost" onClick={() => cart.remove(a.id, u.id)}>✓ {t.chosen}</button>
                      : <button className="btn small" onClick={() => add(u.id, 1)}>{t.choose}</button>)}
                  </div>
                ))}
              </div>
              <p className="muted small">{t.anyUnit}</p>
            </>
          ) : null}
          {!readOnly && <div className="add-row">
            <label>{t.qty} <input type="number" min="1" value={qty} onChange={(e) => setQty(Math.max(1, +e.target.value || 1))} /></label>
            <button className="btn primary" onClick={() => add(null, qty)}>{t.add}</button>
          </div>}
          <LastUse a={a} />
          {added && <LinkedBox added={added} onDone={onClose} />}
        </div>
      </div>
    </Modal>
  )
}

// Dernière utilisation : date et nom de la dernière demande où l'article est sorti
function LastUse({ a }) {
  const [last, setLast] = useState(undefined)
  useEffect(() => {
    let alive = true
    supabase.from('requests').select('title, delivery_at, request_lines!inner(article_id)')
      .eq('request_lines.article_id', a.id).in('status', ['preparee', 'en_livraison', 'livree', 'recuperee', 'terminee'])
      .neq('kind', 'depot').lte('delivery_at', new Date().toISOString()).order('delivery_at', { ascending: false, nullsFirst: false }).limit(1)
      .then(({ data }) => alive && setLast(data?.[0] || null))
    return () => { alive = false }
  }, [a.id])
  if (last === undefined) return null
  if (!last && !a.last_use) return <p className="last-use">Date de dernière utilisation : jamais utilisé</p>
  return <p className="last-use">Date de dernière utilisation : <b>{fmtDate(last?.delivery_at || a.last_use)}</b>{last && <> - <span data-no-translate>{last.title}</span></>}</p>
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

// Quantité en stock ; s'il y a du Mauvais : panneau ⚠ suivi du nombre de Mauvais
function QtyLine({ a, t, big }) {
  return (
    <div className={'article-qty' + (big ? ' big' : '')}>
      <span className={big ? 'big-qty' : ''}><b>{a.total}</b> {t.inStock}</span>
      {a.stock.bad > 0 && (
        <span className="bad-flag"><WarnSign title={t.bad} /><span className="state-pill bad">Mv {a.stock.bad}</span></span>
      )}
    </div>
  )
}

// Après un ajout : articles ajoutés automatiquement et suggestions
export function LinkedBox({ added, onDone }) {
  const selection = useCart()
  const inCart = (id) => selection.some((l) => l.article_id === id)
  return (
    <div className="linked-box">
      <strong>✓ Ajouté à ta sélection</strong>
      {added.auto.length > 0 && (
        <p className="small">Ajouté automatiquement avec : {added.auto.map((x) => `${articleName(x.article)} (${x.qty})`).join(', ')}</p>
      )}
      {added.suggest.length > 0 && (
        <>
          <p className="small muted">Souvent pris avec :</p>
          {added.suggest.map((x) => (
            <div key={x.article.id} className="linked-row">
              <Thumb photos={x.article.photos} size={36} />
              <span className="grow">{articleName(x.article)}</span>
              {inCart(x.article.id)
                ? <span className="tag ok">✓</span>
                : <button className="btn small" onClick={() => cart.add(x.article.id, null, x.qty)}>+ {x.qty}</button>}
            </div>
          ))}
        </>
      )}
      {onDone && <button className="btn small ghost" onClick={onDone}>Continuer</button>}
    </div>
  )
}
