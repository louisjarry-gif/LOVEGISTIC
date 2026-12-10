// Logo officiel Super Bock (fichier fourni par Louis)
export default function Logo({ big, size }) {
  const s = size || (big ? 120 : 40)
  return (
    <span className={'logo' + (big ? ' big' : '')}>
      <img className="logo-badge" src="/logo-superbock.png" width={s} height={s} alt="Super Bock" />
      <span className="logo-sub">Stock événementiel · Keemia</span>
    </span>
  )
}
