import type { ReactNode } from "react";
import Nav from "./Nav";
import Brand from "./Brand";
import { currentUser } from "@/lib/session";

/** Admin page frame: sidebar navigation + content column. */
export default async function Shell({ children }: { children: ReactNode }) {
  const user = await currentUser();
  return (
    <div className="app">
      <aside className="sidebar noprint">
        <Brand />
        <Nav owner={!!user?.owner} />
        <div className="sidebar-foot">
          {user && <p className="help" style={{ margin: "0 0 8px" }}>Signed in as {user.name}</p>}
          <form action="/api/logout" method="post"><button className="sm">Log out</button></form>
        </div>
      </aside>
      <div className="main"><div className="content">{children}</div></div>
    </div>
  );
}

const LABELS: Record<string, string> = { link_sent: "link sent", one_off: "one-off" };
export function Pill({ s }: { s: string }) {
  return <span className={`pill ${s}`}>{LABELS[s] ?? s}</span>;
}

/** Page title row with optional breadcrumb, subtitle and action buttons. */
export function PageHeader({ title, sub, crumb, actions }: { title: ReactNode; sub?: ReactNode; crumb?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {crumb && <span className="crumb">{crumb}</span>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

/** Success / error banners from ?msg= and ?error= query params. */
export function Flash({ msg, error }: { msg?: string; error?: string }) {
  return <>{error && <p className="error">{error}</p>}{msg && <p className="success">{msg}</p>}</>;
}
