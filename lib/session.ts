import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { SESSION_COOKIE, readSession } from "./auth";

/** The signed-in user for this request, or null. */
export const currentUser = cache(async () => readSession((await cookies()).get(SESSION_COOKIE)?.value));
