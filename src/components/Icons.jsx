// Icônes dessinées pour l'appli (SVG, nettes sur mobile)

const base = (size) => ({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true })

export function ClipboardIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z" fill="currentColor" />
      <path d="M8.5 10h7M8.5 13.5h7M8.5 17h4" />
    </svg>
  )
}

export function ParcelIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
      <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
      <path d="m7.8 5.2 8.5 4.6" />
    </svg>
  )
}

// Camion orienté vers la droite (flip = vers la gauche)
export function TruckIcon({ size = 20, flip }) {
  return (
    <svg {...base(size)} style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M2 6.5h11v9H2z" />
      <path d="M13 9.5h4.2l3.3 3.4v2.6H13z" />
      <circle cx="6" cy="17.5" r="1.8" fill="#fff" />
      <circle cx="16.8" cy="17.5" r="1.8" fill="#fff" />
    </svg>
  )
}

function Arrow({ size, color, left }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={left ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M3 12h14" stroke={color} strokeWidth="3" strokeLinecap="round" />
      <path d="m13 6 7 6-7 6" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Livraison / récupération : camion Keemia (caisse bleue, logo K) et grosse flèche verte / rouge
export function DeliveryIcon({ size = 22 }) {
  const h = Math.round(size * 1.35)
  return <img className="dir-img" src="/icones/livraison.svg" width={h * 2} height={h} alt="" title="Livraison" />
}
export function PickupIcon({ size = 22 }) {
  const h = Math.round(size * 1.35)
  return <img className="dir-img" src="/icones/recuperation.svg" width={h * 2} height={h} alt="" title="Récupération" />
}
// Entrepôt Keemia (mise à disposition au dépôt) et bourse des devis
export function WarehouseIcon({ size = 22 }) {
  return <img className="dir-img" src="/icones/stock.svg" width={size} height={size} alt="" />
}
export function DevisIcon({ size = 22 }) {
  return <img className="dir-img" src="/icones/devis.svg" width={size} height={size} alt="" />
}

// Les 3 étapes : demande → préparation → livraison
export function StepsIcon({ size = 18 }) {
  return (
    <span className="steps-icon" aria-label="Demande, préparation, livraison">
      <ClipboardIcon size={size} /><ParcelIcon size={size} /><TruckIcon size={size} />
    </span>
  )
}

// Suivi visuel d'une demande en 3 étapes
export function RequestSteps({ status, hasDelivery = true, kind }) {
  if (status === 'annulee') return null
  if (kind === 'depot') {
    const done = status === 'terminee'
    const steps = [
      { Icon: ClipboardIcon, label: 'Annoncée', done: true },
      { Icon: TruckIcon, label: 'En cours de livraison', done, current: !done },
      { Icon: ParcelIcon, label: 'Réceptionnée', done },
    ]
    return (
      <ol className="req-steps">
        {steps.map(({ Icon, label, done: d, current }, i) => (
          <li key={i} className={d ? 'done' : current ? 'current' : ''}><span className="req-step-icon"><Icon size={18} /></span><small>{label}</small></li>
        ))}
      </ol>
    )
  }
  if (kind === 'animation') {
    const order = ['en_demande', 'en_preparation', 'preparee', 'livree', 'recuperee', 'terminee']
    const pos = order.indexOf(status)
    const steps = [
      { Icon: ClipboardIcon, label: 'Demandée' },
      { Icon: CheckClipIcon, label: pos === 0 ? 'À valider (chef de projet)' : 'Validée' },
      { Icon: ParcelIcon, label: pos === 1 ? 'En préparation' : 'Préparée' },
      { Icon: AnimIcon, label: pos === 2 ? 'À remettre à l\'animateur' : 'Remise à l\'animateur' },
      { Icon: ClockIcon, label: pos === 4 ? 'Retour à vérifier' : pos === 5 ? 'Retour vérifié' : 'Retour du matériel' },
    ]
    // étape i faite quand le statut l'a atteinte ; l'étape courante est la prochaine attendue
    const st = [0, 1, 2, 3, 4].map((i) => {
      const done = i === 0 || (i < 4 ? pos >= i : pos === 5)
      return { done, current: !done && (i === pos + 1 || (i === 4 && pos >= 3)) }
    })
    return (
      <ol className="req-steps">
        {steps.map(({ Icon, label }, i) => (
          <li key={i} className={st[i].done ? 'done' : st[i].current ? 'current' : ''}><span className="req-step-icon"><Icon size={18} /></span><small>{label}</small></li>
        ))}
      </ol>
    )
  }
  // Une étape par statut réel : chaque attente a sa propre étape
  const order = ['reservation', 'en_demande', 'en_preparation', 'preparee', 'en_livraison', 'livree']
  const pos = Math.max(0, order.indexOf(['recuperee', 'terminee'].includes(status) ? 'livree' : status))
  const done = (i) => pos > i || (i === 5 && pos === 5)
  const cur = (i) => pos === i && i !== 5
  const retrait = kind === 'retrait'
  const steps = [
    { Icon: ClipboardIcon, label: pos === 0 ? 'Pré-réservation' : 'Demandée', done: done(0), current: cur(0) },
    { Icon: CheckClipIcon, label: 'En cours de validation', done: done(1), current: cur(1) },
    { Icon: ParcelIcon, label: pos === 2 ? 'En préparation' : retrait ? 'Prête au dépôt' : 'Préparée', done: done(2), current: cur(2) },
    !retrait && { Icon: ClockIcon, label: 'En attente de mise en livraison', done: done(3), current: cur(3) },
    retrait
      ? { Icon: KeemiaIcon, label: 'Récupérée', done: pos >= 5, current: pos === 3 || pos === 4 }
      : { Icon: TruckIcon, label: pos === 4 ? 'En cours de livraison' : 'Livrée', done: done(5), current: cur(4) },
  ].filter(Boolean)
  if (!hasDelivery && !retrait) steps.splice(3)
  return (
    <ol className="req-steps">
      {steps.map(({ Icon, label, done, current }, i) => (
        <li key={i} className={done ? 'done' : current ? 'current' : ''}>
          <span className="req-step-icon"><Icon size={18} /></span>
          <small>{label}</small>
        </li>
      ))}
    </ol>
  )
}

// Validation en cours (presse-papiers coché) et attente (horloge)
export function CheckClipIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z" fill="currentColor" />
      <path d="m8.5 13 2.5 2.5 4.5-5" />
    </svg>
  )
}
export function ClockIcon({ size = 20 }) {
  return (
    <svg {...base(size)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  )
}

// Drapeaux (sélecteur de langue)
export function Flag({ lang, w = 22 }) {
  const h = Math.round(w * 2 / 3)
  if (lang === 'fr') return (
    <svg width={w} height={h} viewBox="0 0 3 2" className="flag"><rect width="1" height="2" fill="#002395" /><rect x="1" width="1" height="2" fill="#fff" /><rect x="2" width="1" height="2" fill="#ed2939" /></svg>
  )
  if (lang === 'pt') return (
    <svg width={w} height={h} viewBox="0 0 30 20" className="flag"><rect width="12" height="20" fill="#046a38" /><rect x="12" width="18" height="20" fill="#da291c" /><circle cx="12" cy="10" r="4.2" fill="#ffe900" /><circle cx="12" cy="10" r="2.6" fill="#da291c" /><circle cx="12" cy="10" r="1.6" fill="#fff" /></svg>
  )
  return (
    <svg width={w} height={h} viewBox="0 0 60 40" className="flag">
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0l60 40M60 0L0 40" stroke="#fff" strokeWidth="8" />
      <path d="M0 0l60 40M60 0L0 40" stroke="#c8102e" strokeWidth="3" />
      <path d="M30 0v40M0 20h60" stroke="#fff" strokeWidth="12" />
      <path d="M30 0v40M0 20h60" stroke="#c8102e" strokeWidth="7" />
    </svg>
  )
}

// Panneau attention jaune
export function WarnSign({ title = 'Pièces en mauvais état en stock' }) {
  return (
    <svg className="warn-sign" width="18" height="16" viewBox="0 0 24 21" role="img" aria-label={title}>
      <title>{title}</title>
      <path d="M12 1 23 20H1z" fill="#facc15" stroke="#1f1f1f" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M12 7.5v6" stroke="#1f1f1f" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="12" cy="16.6" r="1.3" fill="#1f1f1f" />
    </svg>
  )
}

// Logo « K » de Keemia dans un cercle blanc (mise à disposition au dépôt, livraisons au dépôt)
export function KeemiaIcon({ size = 20 }) {
  return <span className="keemia-k" style={{ width: size + 4, height: size + 4 }}><img src="/keemia-k.png" alt="Keemia" width={size} height={size} /></span>
}

// Mallette des kits, en orange
export function KitIcon({ size = 16 }) {
  return (
    <svg className="kit-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-0.15em', flex: 'none' }}>
      <path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6" fill="none" stroke="#c2410c" strokeWidth="2" />
      <rect x="2.5" y="6" width="19" height="14" rx="2.5" fill="#f97316" />
      <rect x="2.5" y="11" width="19" height="2" fill="#c2410c" />
      <rect x="10" y="10" width="4" height="4" rx="1" fill="#fff7ed" />
    </svg>
  )
}

// Animation : la bière Super Bock (même visuel que l'onglet Animations)
export function AnimIcon({ size = 20 }) {
  return <img className="dir-img" src="/icones/animations.svg" width={size} height={size} alt="" style={{ width: size, height: size }} />
}
