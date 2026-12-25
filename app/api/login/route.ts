import { NextResponse } from "next/server";
import { OWNER_LOGIN, SESSION_COOKIE, SESSION_DAYS, memberToken, ownerToken, safeEqual } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { db } from "@/lib/db";

/** The session token for these details, or null if they're wrong. */
async function signIn(loginId: string, password: string): Promise<string | null> {
  // An empty ID is the main admin too, as it was before team logins.
  if (!loginId || loginId === OWNER_LOGIN) {
    return safeEqual(password, process.env.ADMIN_PASSWORD ?? "\u0000") ? ownerToken() : null;
  }
  const { data: user, error } = await db().from("app_users")
    .select("id, password_hash, session_version").eq("login_id", loginId).eq("active", true).maybeSingle();
  if (error) console.error("login lookup failed", error.message);
  if (!(await verifyPassword(password, user?.password_hash ?? null)) || !user) return null;
  await db().from("app_users").update({ last_login_at: new Date().toISOString() }).eq("id", user.id);
  return memberToken(user.id, user.session_version);
}

export async function POST(req: Request) {
  const form = await req.formData();
  const url = new URL(req.url);
  const token = await signIn(String(form.get("login_id") ?? "").trim().toLowerCase(), String(form.get("password") ?? ""));
  if (!token) return NextResponse.redirect(new URL("/login?error=1", url), 303);
  const res = NextResponse.redirect(new URL("/", url), 303);
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * SESSION_DAYS,
  });
  return res;
}
