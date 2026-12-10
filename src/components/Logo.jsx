// Wordmark inspired by the Super Bock badge: red plate, gold rims, white serif lettering, star crest.
// Replace with the official logo file (public/logo.svg) when SuperBock provides it.
function Badge({ height = 40 }) {
  return (
    <svg className="logo-badge" viewBox="0 0 240 100" height={height} role="img" aria-label="Super Bock">
      <defs>
        <linearGradient id="sbGold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3d48a" />
          <stop offset=".5" stopColor="#c9a24b" />
          <stop offset="1" stopColor="#9c7a2e" />
        </linearGradient>
      </defs>
      <path d="M14 22 Q120 4 226 22 L226 80 Q120 98 14 80 Z" fill="#c8102e" stroke="url(#sbGold)" strokeWidth="5" strokeLinejoin="round" />
      <path d="M24 30 Q120 14 216 30 L216 72 Q120 88 24 72 Z" fill="none" stroke="url(#sbGold)" strokeWidth="1.4" />
      <circle cx="120" cy="13" r="11" fill="#c8102e" stroke="url(#sbGold)" strokeWidth="3" />
      <path d="M120 5.5 l2.2 4.6 5 .6 -3.7 3.4 1 5 -4.5-2.5 -4.5 2.5 1-5 -3.7-3.4 5-.6 z" fill="url(#sbGold)" />
      <text x="120" y="61" textAnchor="middle" fill="#fff" fontFamily="'Playfair Display', Georgia, 'Times New Roman', serif"
        fontWeight="700" fontSize="31" letterSpacing="2.5" fontStyle="italic">Super Bock</text>
    </svg>
  )
}

export default function Logo({ big }) {
  return (
    <span className={'logo' + (big ? ' big' : '')}>
      <Badge height={big ? 92 : 40} />
      <span className="logo-sub">Stock événementiel · Keemia</span>
    </span>
  )
}
