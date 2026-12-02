/** The 48px bar at the top of every page: the page name on the left, optional facts on the right. */
export function TopBar({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="topbar">
      <h1>{title}</h1>
      {children ? <div className="meta">{children}</div> : null}
    </header>
  );
}
