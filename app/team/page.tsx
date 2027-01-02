import Link from "next/link";
import { redirect } from "next/navigation";
import Shell, { Flash, PageHeader, Pill } from "@/components/Shell";
import TeamForm from "@/components/TeamForm";
import { db, must, type TeamMember } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { setTeamAccess } from "@/lib/actions";

export const dynamic = "force-dynamic";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export default async function Team({ searchParams }: { searchParams: Promise<{ reset?: string; msg?: string }> }) {
  if (!(await currentUser())?.owner) redirect("/");
  const { reset, msg } = await searchParams;
  const members = must(await db().from("app_users").select("id, login_id, name, active, last_login_at")
    .order("active", { ascending: false }).order("name"), "team") as TeamMember[];
  const resetting = members.find((m) => m.id === reset && m.active);
  return (
    <Shell>
      <PageHeader title="Team" sub="Everyone here can see and change all clients, invoices and settings. Only the main admin can see this page, expenses, payroll and reports." />
      <Flash msg={msg} />
      <TeamForm key={resetting?.id ?? "add"} member={resetting} />
      <div className="card flush">
        <table>
          <thead><tr><th>Name</th><th>Login ID</th><th>Status</th><th>Last signed in</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td>
                <td>{m.login_id}</td>
                <td><Pill s={m.active ? "active" : "inactive"} /></td>
                <td>{m.last_login_at ? when(m.last_login_at) : "Never"}</td>
                <td className="r">
                  <form action={setTeamAccess} className="row" style={{ justifyContent: "flex-end" }}>
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="active" value={m.active ? "off" : "on"} />
                    {m.active && <Link className="btn secondary sm" href={`/team?reset=${m.id}`}>Reset password</Link>}
                    <button className={`sm ${m.active ? "danger" : "secondary"}`}>{m.active ? "Remove access" : "Restore access"}</button>
                  </form>
                </td>
              </tr>
            ))}
            {!members.length && <tr><td colSpan={5} className="empty">No team members yet. Add the first one above.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
