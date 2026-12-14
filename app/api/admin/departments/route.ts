import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole } from "@/lib/server/permissions";
import { writeAudit } from "@/lib/server/audit";

const departmentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().max(40).optional().nullable(),
  description: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
  headStaffCode: z.string().optional().nullable(),
});

function dto(department: {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  isActive: boolean;
  head: { staffCode: string; name: string } | null;
}) {
  return {
    id: department.id,
    name: department.name,
    code: department.code,
    description: department.description,
    isActive: department.isActive,
    head: department.head?.name ?? "",
    headStaffCode: department.head?.staffCode ?? "",
  };
}

export async function GET() {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const departments = await prisma.department.findMany({
      include: { head: { select: { staffCode: true, name: true } } },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({ departments: departments.map(dto) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const input = await readJson(request, departmentSchema);

    const department = await prisma.$transaction(async (tx) => {
      let headStaffId: string | null = null;
      if (input.headStaffCode) {
        const head = await tx.staffUser.findUnique({ where: { staffCode: input.headStaffCode } });
        if (!head) throw new ApiError(400, "Selected department head was not found.", "INVALID_DEPARTMENT_HEAD");
        headStaffId = head.id;
      }
      const created = await tx.department.create({
        data: { name: input.name, code: input.code ?? null, description: input.description ?? null, isActive: input.isActive ?? true, headStaffId },
        include: { head: { select: { staffCode: true, name: true } } },
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.department.created",
          entityType: "department",
          entityId: created.id,
        },
        tx,
      );
      return created;
    });

    return NextResponse.json({ department: dto(department) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
