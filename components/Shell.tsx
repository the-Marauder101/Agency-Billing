import Link from "next/link";
import type { ReactNode } from "react";

/** Admin page frame with navigation. */
export default function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <nav className="nav noprint">
        <b>Agency Billing</b>
        <Link href="/">Dashboard</Link>
        <Link href="/clients">Clients</Link>
        <Link href="/proposals">Proposals</Link>
        <Link href="/invoices">Invoices</Link>
        <Link href="/reconcile">Reconcile</Link>
        <Link href="/settings">Settings</Link>
        <form action="/api/logout" method="post"><button className="secondary">Log out</button></form>
      </nav>
      <main>{children}</main>
    </>
  );
}

export function Pill({ s }: { s: string }) {
  return <span className={`pill ${s}`}>{s}</span>;
}
