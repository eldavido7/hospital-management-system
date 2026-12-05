import { NextResponse } from "next/server";
import { deleteCurrentSession, expiredSessionCookieOptions, getCurrentUser } from "@/lib/server/auth";
import { handleApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";

export async function POST() {
  try {
    const user = await getCurrentUser();
    await deleteCurrentSession();
    if (user) {
      await writeAudit({
        actorId: user.id,
        action: "auth.logout",
        entityType: "staff_user",
        entityId: user.id,
      });
    }

    const response = NextResponse.json({ success: true });
    response.cookies.set("hms_session", "", expiredSessionCookieOptions());
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
