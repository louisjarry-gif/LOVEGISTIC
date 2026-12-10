import { useLang, LANGS } from '../lib/i18n.jsx'
import { Flag } from './Icons.jsx'

// Choix de la langue (FR / EN / PT), mémorisé pour tout le site
export default function LangSwitch({ compact }) {
  const { lang, setLang } = useLang()
  return (
    <div className={'lang-switch' + (compact ? ' compact' : '')} data-no-translate>
      {LANGS.map((l) => (
        <button key={l} type="button" className={lang === l ? 'active' : ''} onClick={() => setLang(l)} title={l.toUpperCase()}>
          <Flag lang={l} w={compact ? 18 : 22} />{l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
