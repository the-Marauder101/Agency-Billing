/** Admin session cookie. Works in both Edge middleware and Node routes (Web Crypto). */
export const SESSION_COOKIE = "ab_session";

export async function expectedSessionToken(): Promise<string> {
  const secret = process.env.SESSION_SECRET ?? "";
  const pw = process.env.ADMIN_PASSWORD ?? "";
  if (!secret || !pw) throw new Error("SESSION_SECRET / ADMIN_PASSWORD not set");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("admin:" + pw));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
