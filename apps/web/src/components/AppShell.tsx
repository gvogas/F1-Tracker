import { Link, Outlet } from "@tanstack/react-router";

export const DISCLAIMER =
  "Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V.";

const navClass =
  "px-1.5 py-1 min-[360px]:px-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted hover:text-text";
const activeProps = { className: `${navClass} text-text`, "aria-current": "page" as const };

export function AppShell() {
  return (
    <div className="flex min-h-screen flex-col bg-bg-0 text-text">
      <header className="flex min-h-14 flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-bg-1 px-[18px] py-2">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-[15px] font-extrabold tracking-[0.06em]"
        >
          <i aria-hidden="true" className="inline-block h-[22px] w-[9px] -skew-x-[18deg] bg-red" />
          <span>SLIPSTREAM</span>
        </Link>
        <nav
          aria-label="Primary"
          className="order-1 -mx-1.5 flex w-full items-center min-[360px]:-mx-2 sm:order-none sm:mx-0 sm:w-auto sm:gap-1"
        >
          <Link to="/live" className={navClass} activeProps={activeProps}>
            Live
          </Link>
          <Link to="/replay" className={navClass} activeProps={activeProps}>
            Replay
          </Link>
          <Link to="/standings/{-$season}" className={navClass} activeProps={activeProps}>
            Standings
          </Link>
          <Link to="/calendar/{-$season}" className={navClass} activeProps={activeProps}>
            Calendar
          </Link>
        </nav>
        <Link
          to="/profile"
          className={`${navClass} ml-auto`}
          activeProps={{ ...activeProps, className: `${activeProps.className} ml-auto` }}
        >
          Profile
        </Link>
      </header>
      <main className="flex-1 p-[18px]">
        <Outlet />
      </main>
      <footer className="border-t border-line bg-bg-1 px-[18px] py-3 text-[11px] text-muted">
        {DISCLAIMER}
      </footer>
    </div>
  );
}
