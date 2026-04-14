import { NavLink } from 'react-router-dom';

export default function Header({ onLogout, userEmail }) {
  const navClass = ({ isActive }) => (
    `rounded-lg border px-3 py-1.5 text-xs tracking-[0.08em] transition ${isActive ? 'border-forest-300 bg-forest-700 text-forest-300' : 'border-forest-300/35 bg-black text-forest-300/80 hover:bg-forest-900'}`
  );

  return (
    <header className="sticky top-0 z-10 border-b border-forest-300/30 bg-black/95">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-6">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="AI Powered Smart Bins logo" className="h-10 w-10 rounded-md object-cover md:h-11 md:w-11" />
          <div>
            <p className="font-display text-sm tracking-[0.16em] text-forest-300 md:text-xl">AI POWERED SMART BINS</p>
            <p className="font-body text-xs text-forest-300/80 md:text-sm">Smart Bin Control Console</p>
          </div>
        </div>
        <nav className="flex items-center gap-2">
          <NavLink to="/throw" className={navClass}>THROW</NavLink>
          <NavLink to="/analytics" className={navClass}>ANALYTICS</NavLink>
          <NavLink to="/chatbot" className={navClass}>CHATBOT</NavLink>
        </nav>
        <div className="flex items-center gap-2">
          <p className="hidden text-xs text-forest-300/75 md:block">{userEmail}</p>
          <button
            onClick={onLogout}
            className="rounded-lg border border-forest-300/50 bg-forest-800/80 px-4 py-2 font-body text-sm text-forest-300 transition hover:bg-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-300"
          >
            Logout
          </button>
        </div>
      </div>
    </header>
  );
}
