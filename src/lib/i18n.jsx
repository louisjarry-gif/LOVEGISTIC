// Traduction de tout le site en FR / EN / PT.
// Le code reste écrit en français ; un traducteur parcourt l'affichage et remplace les textes
// connus du dictionnaire (i18n-dict.js). Les données (noms d'articles, titres…) ne sont pas touchées.
import { createContext, useContext, useEffect, useLayoutEffect, useState, useCallback } from 'react'
import { DICT, PATTERNS } from './i18n-dict.js'

export const LANGS = ['fr', 'en', 'pt']
const LOCALES = { fr: 'fr-FR', en: 'en-GB', pt: 'pt-PT' }

let current = (() => { try { return localStorage.getItem('lang') || 'fr' } catch { return 'fr' } })()
if (!LANGS.includes(current)) current = 'fr'
export const currentLang = () => current
export const currentLocale = () => LOCALES[current]

// Traduit une chaîne (avec variables {x} éventuelles)
export function t(text, vars) {
  let out = translate(text, current)
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(v)
  return out
}

function translate(text, lang) {
  if (lang === 'fr' || !text) return text
  const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/)
  const core = m[2]
  if (!core || !/[A-Za-zÀ-ÿ]/.test(core)) return text
  const d = DICT[lang]
  if (d[core] != null) return m[1] + d[core] + m[3]
  for (const [re, rep] of PATTERNS[lang]) {
    if (re.test(core)) return m[1] + core.replace(re, rep) + m[3]
  }
  return text
}

// ---------- Traducteur de l'affichage ----------
const ATTRS = ['placeholder', 'title', 'aria-label']
const textSrc = new WeakMap() // nœud texte -> { src, out }
const attrSrc = new WeakMap() // élément -> { attr: { src, out } }

function skip(el) {
  return !el || el.closest?.('[data-no-translate],script,style,textarea,[contenteditable="true"]')
}

function doText(node, lang) {
  const parent = node.parentElement
  if (skip(parent)) return
  const rec = textSrc.get(node)
  const val = node.nodeValue
  const src = rec && val === rec.out ? rec.src : val
  const out = translate(src, lang)
  textSrc.set(node, { src, out })
  if (out !== val) node.nodeValue = out
}

function doAttrs(el, lang) {
  if (skip(el)) return
  let recs = attrSrc.get(el)
  for (const a of ATTRS) {
    const val = el.getAttribute(a)
    if (val == null) continue
    if (!recs) { recs = {}; attrSrc.set(el, recs) }
    const rec = recs[a]
    const src = rec && val === rec.out ? rec.src : val
    const out = translate(src, lang)
    recs[a] = { src, out }
    if (out !== val) el.setAttribute(a, out)
  }
}

function walk(root, lang) {
  if (root.nodeType === 3) return doText(root, lang)
  if (root.nodeType !== 1) return
  doAttrs(root, lang)
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let n
  while ((n = tw.nextNode())) {
    if (n.nodeType === 3) doText(n, lang)
    else doAttrs(n, lang)
  }
}

let observer = null
function startObserver() {
  if (observer) observer.disconnect()
  observer = new MutationObserver((muts) => {
    if (current === 'fr') return
    observer.disconnect()
    for (const m of muts) {
      if (m.type === 'characterData') doText(m.target, current)
      else if (m.type === 'attributes') doAttrs(m.target, current)
      else m.addedNodes.forEach((n) => walk(n, current))
    }
    observe()
  })
  observe()
}
function observe() {
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}

// ---------- Contexte React ----------
const LangCtx = createContext({ lang: 'fr', setLang: () => {} })

export function LangProvider({ children, onChange }) {
  const [lang, setLangState] = useState(current)
  const setLang = useCallback((l) => {
    if (!LANGS.includes(l)) return
    current = l
    try { localStorage.setItem('lang', l) } catch { /* rien */ }
    setLangState(l)
    onChange?.(l)
  }, [onChange])

  useLayoutEffect(() => {
    document.documentElement.lang = lang
    if (observer) observer.disconnect()
    walk(document.body, lang)
    startObserver()
  }, [lang])
  useEffect(() => () => observer?.disconnect(), [])

  return <LangCtx.Provider value={{ lang, setLang }}><div key={lang} className="lang-root">{children}</div></LangCtx.Provider>
}

export const useLang = () => useContext(LangCtx)

// window.confirm traduit
export const confirmT = (msg, vars) => window.confirm(t(msg, vars))
