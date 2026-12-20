import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, expectedSessionToken, safeEqual } from "@/lib/auth";

// Public: client-facing pages, login, Razorpay webhook, cron (has its own secret).
const PUBLIC = [/^\/p\//, /^\/i\//, /^\/pm\//, /^\/api\/pm\//, /^\/login/, /^\/api\/login/, /^\/api\/proposals\/[^/]+\/accept/, /^\/api\/webhooks\//, /^\/api\/cron\//];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();

  const cookie = req.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (cookie && safeEqual(cookie, await expectedSessionToken())) return NextResponse.next();

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] };
