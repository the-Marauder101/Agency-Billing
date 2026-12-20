import { NextResponse } from "next/server";
import { SESSION_COOKIE, expectedSessionToken, safeEqual } from "@/lib/auth";

export async function POST(req: Request) {
  const form = await req.formData();
  const pw = String(form.get("password") ?? "");
  const url = new URL(req.url);
  if (!safeEqual(pw, process.env.ADMIN_PASSWORD ?? "\u0000")) {
    return NextResponse.redirect(new URL("/login?error=1", url), 303);
  }
  const res = NextResponse.redirect(new URL("/", url), 303);
  res.cookies.set(SESSION_COOKIE, await expectedSessionToken(), {
    httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
