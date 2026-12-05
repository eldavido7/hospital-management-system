import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";

const profileSchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.email().max(254),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  address: z.string().trim().max(500).optional().or(z.literal("")),
});

export async function PUT(request: Request) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, profileSchema);
    const staff = await prisma.$transaction(async (tx) => {
      const current = await tx.staffUser.findUnique({
        where: { id: actor.id },
        include: { department: true },
      });
      if (!current) throw new ApiError(401, "Authentication required.", "UNAUTHENTICATED");

      const updated = await tx.staffUser.update({
        where: { id: actor.id },
        data: {
          name: input.name,
          email: input.email.toLowerCase(),
          phone: input.phone || null,
          address: input.address || null,
        },
        include: { department: true },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "auth.profile.updated",
          entityType: "staff_user",
          entityId: actor.id,
          metadata: { changedFields: Object.keys(input) },
        },
        tx,
      );
      return updated;
    });

    return NextResponse.json({
      user: {
        id: staff.id,
        name: staff.name,
        username: staff.username,
        role: staff.role,
        email: staff.email,
        phone: staff.phone,
        address: staff.address,
        department: staff.department?.name ?? null,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
