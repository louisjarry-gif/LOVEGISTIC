// Décor « bar et soirée » : guirlande lumineuse, bouteilles, verres moussants, bulles.

function Bottle({ x, h = 150, tilt = 0 }) {
  const w = h * 0.26
  return (
    <g transform={`translate(${x} 0) rotate(${tilt} ${w / 2} ${h})`}>
      <path d={`M${w * 0.38} 0 h${w * 0.24} v${h * 0.22} c0 ${h * 0.08} ${w * 0.38} ${h * 0.1} ${w * 0.38} ${h * 0.24} V${h - 6} q0 6 -6 6 H6 q-6 0 -6 -6 V${h * 0.46} c0 -${h * 0.14} ${w * 0.38} -${h * 0.16} ${w * 0.38} -${h * 0.24}z`}
        fill="#5a1f14" opacity=".92" />
      <rect x={w * 0.36} y={-4} width={w * 0.28} height={9} rx="2" fill="#c9a24b" />
      <rect x={1} y={h * 0.56} width={w - 2} height={h * 0.25} fill="#c8102e" />
      <rect x={1} y={h * 0.56} width={w - 2} height={3} fill="#c9a24b" />
      <rect x={1} y={h * 0.81 - 3} width={w - 2} height={3} fill="#c9a24b" />
      <circle cx={w / 2} cy={h * 0.685} r={w * 0.17} fill="none" stroke="#f3d48a" strokeWidth="2" />
      <rect x={w * 0.12} y={h * 0.3} width={w * 0.1} height={h * 0.5} rx="3" fill="#fff" opacity=".18" />
    </g>
  )
}

function Glass({ x, h = 110 }) {
  const w = h * 0.62
  return (
    <g transform={`translate(${x} 0)`}>
      <path d={`M0 0 H${w} L${w * 0.88} ${h} H${w * 0.12}z`} fill="#f2b632" opacity=".9" />
      <path d={`M-4 2 q${w * 0.15} -${h * 0.2} ${w * 0.3} -${h * 0.06} q${w * 0.2} -${h * 0.2} ${w * 0.42} -${h * 0.04} q${w * 0.25} -${h * 0.14} ${w * 0.36} ${h * 0.1}z`} fill="#fffaf0" />
      <rect x="-4" y="0" width={w + 8} height={h * 0.09} rx={h * 0.04} fill="#fffaf0" />
      <circle cx={w * 0.4} cy={h * 0.5} r="2.5" fill="#fff" opacity=".7" />
      <circle cx={w * 0.55} cy={h * 0.7} r="2" fill="#fff" opacity=".7" />
      <circle cx={w * 0.33} cy={h * 0.78} r="1.6" fill="#fff" opacity=".7" />
      <path d={`M${w * 0.1} ${h * 0.12} L${w * 0.18} ${h * 0.92}`} stroke="#fff" strokeWidth="3" opacity=".35" strokeLinecap="round" />
    </g>
  )
}

export function StringLights({ className = '' }) {
  const bulbs = Array.from({ length: 14 }, (_, i) => i)
  return (
    <svg className={'string-lights ' + className} viewBox="0 0 700 60" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 8 Q175 52 350 12 T700 8" fill="none" stroke="#3a2a22" strokeWidth="1.5" opacity=".5" />
      {bulbs.map((i) => {
        const t = (i + 0.5) / bulbs.length
        const x = t * 700
        const y = t < 0.5 ? 8 + Math.sin(t * 2 * Math.PI) * 28 : 12 + Math.sin((t - 0.5) * 2 * Math.PI) * 20
        return (
          <g key={i} transform={`translate(${x} ${y + 4})`}>
            <rect x="-2.5" y="-3" width="5" height="5" fill="#3a2a22" opacity=".6" />
            <ellipse cx="0" cy="7" rx="5" ry="7" fill={i % 3 === 0 ? '#ffd36b' : i % 3 === 1 ? '#ffb347' : '#fff1c1'} className="bulb" style={{ animationDelay: `${(i % 5) * 0.4}s` }} />
          </g>
        )
      })}
    </svg>
  )
}

// Scène de bar : bouteilles et verres alignés sur un comptoir
export function BarScene({ className = '' }) {
  return (
    <svg className={'bar-scene ' + className} viewBox="0 0 420 170" aria-hidden="true">
      <g transform="translate(0 6)">
        <g transform="translate(20 8)"><Bottle x={0} h={150} tilt={-4} /></g>
        <g transform="translate(70 0)"><Bottle x={0} h={158} /></g>
        <g transform="translate(150 52)"><Glass x={0} h={106} /></g>
        <g transform="translate(232 8)"><Bottle x={0} h={150} tilt={3} /></g>
        <g transform="translate(290 62)"><Glass x={0} h={96} /></g>
        <g transform="translate(360 14)"><Bottle x={0} h={144} tilt={6} /></g>
      </g>
      <rect x="0" y="162" width="420" height="8" rx="4" fill="#c9a24b" opacity=".85" />
    </svg>
  )
}

export function Bubbles({ count = 18 }) {
  return (
    <div className="bubbles" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i * 0.7) % 6}s`, animationDuration: `${6 + (i % 5)}s`, width: 6 + (i % 4) * 3, height: 6 + (i % 4) * 3 }} />
      ))}
    </div>
  )
}
