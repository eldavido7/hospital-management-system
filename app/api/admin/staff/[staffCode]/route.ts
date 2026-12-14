import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, readJson, ApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole, staffRoles } from "@/lib/server/permissions";
import { staffSelect, toStaffDto } from "@/lib/server/admin";
import { writeAudit } from "@/lib/server/audit";
import { hash } from "bcryptjs";

const updateStaffSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    role: z.enum(staffRoles).optional(),
    email: z.email().max(254).optional(),
    phone: z.string().trim().max(40).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
    departmentId: z.string().optional().nullable(),
    status: z.enum(["active", "inactive", "on_leave"]).optional(),
    newPassword: z.string().min(8).max(128).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field must be provided.");

export async function PATCH(
  request: Request,
  context: { params: Promise<{ staffCode: string }> },
) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const { staffCode } = await context.params;
    const input = await readJson(request, updateStaffSchema);

    const updated = await prisma.$transaction(async (tx) => {
      const current = await tx.staffUser.findUnique({ where: { staffCode } });
      if (!current) throw new ApiError(404, "Staff member not found.", "NOT_FOUND");

      const removesLastActiveAdmin =
        current.role === "super_admin" &&
        current.status === "active" &&
        ((input.role !== undefined && input.role !== "super_admin") ||
          (input.status !== undefined && input.status !== "active"));
      if (removesLastActiveAdmin) {
        const activeAdmins = await tx.staffUser.count({
          where: { role: "super_admin", status: "active" },
        });
        if (activeAdmins <= 1) {
          throw new ApiError(409, "The last active super administrator cannot be disabled or demoted.", "LAST_ADMIN");
        }
      }

      const { newPassword, ...fields } = input;
      const staff = await tx.staffUser.update({
        where: { id: current.id },
        data: {
          ...fields,
          ...(fields.email !== undefined ? { email: fields.email.toLowerCase() } : {}),
          ...(newPassword ? { passwordHash: await hash(newPassword, 12) } : {}),
        },
        select: staffSelect,
      });
      if (staff.status !== "active" || newPassword) {
        await tx.authSession.deleteMany({ where: { staffId: current.id } });
      }
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.staff.updated",
          entityType: "staff_user",
          entityId: current.id,
          metadata: {
            staffCode,
            changedFields: Object.keys(input),
            previousRole: current.role,
            nextRole: staff.role,
            previousStatus: current.status,
            nextStatus: staff.status,
          },
        },
        tx,
      );
      return staff;
    });

    return NextResponse.json({ staff: toStaffDto(updated) });
  } catch (error) {
    return handleApiError(error);
  }
}
