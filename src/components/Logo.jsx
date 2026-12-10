export default function Logo({ big }) {
  return (
    <span className={'logo' + (big ? ' big' : '')}>
      <span className="logo-sb">SUPER BOCK</span>
      <span className="logo-sub">Stock événementiel · Keemia</span>
    </span>
  )
}
