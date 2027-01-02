"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const I = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const icons: Record<string, ReactNode> = {
  home: I("M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"),
  clients: I("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"),
  proposals: I("M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M9 14l2 2 4-4"),
  invoices: I("M4 3h16v18l-3-2-3 2-2-2-2 2-3-2-3 2zM8 8h8M8 12h8M8 16h5"),
  services: I("M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01"),
  team: I("M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M16 11h6"),
  reconcile: I("M3 6h18M3 12h18M3 18h12M17 16l2 2 3-3"),
  expenses: I("M2 7h20v12H2zM2 11h20M6 15h4"),
  payroll: I("M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10"),
  reports: I("M4 20V10M10 20V4M16 20v-7M21 20H3"),
  settings: I("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"),
};

const groups: { title: string; links: [string, string, keyof typeof icons][] }[] = [
  { title: "Overview", links: [["/", "Dashboard", "home"]] },
  { title: "Billing", links: [["/clients", "Clients", "clients"], ["/proposals", "Proposals", "proposals"], ["/invoices", "Invoices", "invoices"], ["/reconcile", "Reconcile", "reconcile"]] },
  { title: "Profit", links: [["/expenses", "Expenses", "expenses"], ["/payroll", "Payroll", "payroll"], ["/reports", "Reports", "reports"]] },
  { title: "Setup", links: [["/services", "Services", "services"], ["/team", "Team", "team"], ["/settings", "Settings", "settings"]] },
];

/** Main admin only: these show salaries, profit or logins. */
const OWNER_ONLY = ["/team", "/expenses", "/payroll", "/reports"];

export default function Nav({ owner }: { owner: boolean }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  return (
    <>
      {groups.map((g) => ({ ...g, links: g.links.filter(([href]) => owner || !OWNER_ONLY.includes(href)) })).filter((g) => g.links.length).map((g) => (
        <div key={g.title}>
          <div className="nav-section">{g.title}</div>
          {g.links.map(([href, label, icon]) => (
            <Link key={href} href={href} className={`nav-link${on(href) ? " active" : ""}`}>{icons[icon]}{label}</Link>
          ))}
        </div>
      ))}
    </>
  );
}
