import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole } from "@/lib/server/permissions";
import { writeAudit } from "@/lib/server/audit";

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    code: z.string().trim().max(40).optional().nullable(),
    description: z.string().trim().max(1000).optional().nullable(),
    isActive: z.boolean().optional(),
    headStaffCode: z.string().optional().nullable(),
  })
  .refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const { id } = await context.params;
    const input = await readJson(request, updateSchema);

    const department = await prisma.$transaction(async (tx) => {
      const current = await tx.department.findUnique({ where: { id } });
      if (!current) throw new ApiError(404, "Department not found.", "NOT_FOUND");

      let headStaffId: string | null | undefined;
      if (input.headStaffCode !== undefined) {
        if (input.headStaffCode === null || input.headStaffCode === "") {
          headStaffId = null;
        } else {
          const head = await tx.staffUser.findUnique({ where: { staffCode: input.headStaffCode } });
          if (!head) throw new ApiError(400, "Selected department head was not found.", "INVALID_DEPARTMENT_HEAD");
          headStaffId = head.id;
        }
      }

      const updated = await tx.department.update({
        where: { id },
        data: { name: input.name, code: input.code, description: input.description, isActive: input.isActive, headStaffId },
        include: { head: { select: { staffCode: true, name: true } } },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.department.updated",
          entityType: "department",
          entityId: id,
          metadata: { changedFields: Object.keys(input) },
        },
        tx,
      );
      return updated;
    });

    return NextResponse.json({
      department: {
        id: department.id,
        name: department.name,
        code: department.code,
        description: department.description,
        isActive: department.isActive,
        head: department.head?.name ?? "",
        headStaffCode: department.head?.staffCode ?? "",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
