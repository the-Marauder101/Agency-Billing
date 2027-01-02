import { DB_SCHEMA } from "./schema";

/** Session cookies. Works in both Edge middleware and Node routes (Web Crypto, plain fetch). */
export const SESSION_COOKIE = "ab_session";
export const SESSION_DAYS = 30;
/** Login ID of the main admin, whose password is ADMIN_PASSWORD. Team members can't take it. */
export const OWNER_LOGIN = "admin";

/** Who is signed in. `owner` is the main admin; everyone else is a row in app_users. */
export type SessionUser = { owner: true; id: null; name: string } | { owner: false; id: string; name: string };

async function hmac(message: string): Promise<string> {
  const secret = process.env.SESSION_SECRET ?? "";
  if (!secret) throw new Error("SESSION_SECRET not set");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ownerToken(): Promise<string> {
  const pw = process.env.ADMIN_PASSWORD ?? "";
  if (!pw) throw new Error("ADMIN_PASSWORD not set");
  return hmac("admin:" + pw);
}

/** `userId.sessionVersion.expiry.signature` */
export async function memberToken(id: string, sessionVersion: number): Promise<string> {
  const body = `${id}.${sessionVersion}.${Date.now() + SESSION_DAYS * 86_400_000}`;
  return `${body}.${await hmac("member:" + body)}`;
}

/**
 * The signed-in user for a cookie value, or null. A member is looked up every time,
 * so removing their access or resetting their password takes effect on their next click.
 */
export async function readSession(cookie: string | undefined): Promise<SessionUser | null> {
  if (!cookie) return null;
  if (safeEqual(cookie, await ownerToken())) return { owner: true, id: null, name: "Main admin" };

  const parts = cookie.split(".");
  if (parts.length !== 4) return null;
  const [id, version, expires, sig] = parts;
  if (!safeEqual(sig, await hmac(`member:${id}.${version}.${expires}`))) return null;
  if (!(Number(expires) > Date.now())) return null;

  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const query = new URLSearchParams({ select: "name", id: `eq.${id}`, session_version: `eq.${version}`, active: "is.true" });
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/app_users?${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Accept-Profile": DB_SCHEMA }, cache: "no-store",
  });
  if (!res.ok) {
    console.error("session lookup failed", res.status);
    return null;
  }
  const [user] = (await res.json()) as { name: string }[];
  return user ? { owner: false, id, name: user.name } : null;
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
