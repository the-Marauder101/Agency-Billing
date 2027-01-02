import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { SESSION_COOKIE, readSession, type SessionUser } from "./auth";

/** The signed-in user for this request, or null. */
export const currentUser = cache(async () => readSession((await cookies()).get(SESSION_COOKIE)?.value));

/** Server actions can be POSTed from any URL, so each one checks the session itself. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new Error("Not signed in");
  return user;
}

/** For what only the main admin may do: team logins, and everything that shows salaries or profit. */
export async function requireOwner() {
  if (!(await requireAdmin()).owner) throw new Error("Only the main admin can do this");
}
