import { NextResponse } from "next/server";
import {
  expiredSessionCookieOptions,
  getCurrentSession,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/api";

export async function GET() {
  try {
    const session = await getCurrentSession();
    const response = NextResponse.json({ user: session?.user ?? null });
    response.cookies.set(
      SESSION_COOKIE_NAME,
      session?.cookieValue ?? "",
      session ? sessionCookieOptions(session.expiresAt) : expiredSessionCookieOptions(),
    );
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
