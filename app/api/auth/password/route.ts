import { NextResponse } from "next/server";
import { compare, hash } from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser, expiredSessionCookieOptions } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
});

export async function PUT(request: Request) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, passwordSchema);
    const current = await prisma.staffUser.findUnique({ where: { id: actor.id } });
    if (!current || !(await compare(input.currentPassword, current.passwordHash))) {
      throw new ApiError(400, "Current password is incorrect.", "INVALID_CURRENT_PASSWORD");
    }
    if (input.currentPassword === input.newPassword) {
      throw new ApiError(400, "Choose a new password different from the current password.", "PASSWORD_UNCHANGED");
    }

    const passwordHash = await hash(input.newPassword, 12);
    await prisma.$transaction(async (tx) => {
      await tx.staffUser.update({ where: { id: actor.id }, data: { passwordHash } });
      await tx.authSession.deleteMany({ where: { staffId: actor.id } });
      await writeAudit(
        {
          actorId: actor.id,
          action: "auth.password.changed",
          entityType: "staff_user",
          entityId: actor.id,
        },
        tx,
      );
    });

    const response = NextResponse.json({ success: true, requiresLogin: true });
    response.cookies.set("hms_session", "", expiredSessionCookieOptions());
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
