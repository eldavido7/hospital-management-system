import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { hash } from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertAdminRole, staffRoles } from "@/lib/server/permissions";
import { staffSelect, toStaffDto } from "@/lib/server/admin";
import { writeAudit } from "@/lib/server/audit";

const createStaffSchema = z.object({
  name: z.string().trim().min(1).max(160),
  username: z.string().trim().min(3).max(80).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(12).max(200),
  role: z.enum(staffRoles),
  email: z.email().max(254),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  address: z.string().trim().max(500).optional().or(z.literal("")),
  departmentId: z.string().optional().nullable(),
});

function newStaffCode() {
  return `STAFF-${randomBytes(4).toString("hex").toUpperCase()}`;
}

export async function GET() {
  try {
    const user = await requireUser();
    assertAdminRole(user);
    const staff = await prisma.staffUser.findMany({
      select: staffSelect,
      orderBy: [{ name: "asc" }],
    });
    return NextResponse.json({ staff: staff.map(toStaffDto) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertAdminRole(actor);
    const input = await readJson(request, createStaffSchema);
    const passwordHash = await hash(input.password, 12);

    const staff = await prisma.$transaction(async (tx) => {
      const created = await tx.staffUser.create({
        data: {
          staffCode: newStaffCode(),
          name: input.name,
          username: input.username.toLowerCase(),
          passwordHash,
          role: input.role,
          email: input.email.toLowerCase(),
          phone: input.phone || null,
          address: input.address || null,
          departmentId: input.departmentId || null,
          status: "active",
          joinDate: new Date(),
        },
        select: staffSelect,
      });
      await writeAudit(
        {
          actorId: actor.id,
          action: "admin.staff.created",
          entityType: "staff_user",
          entityId: created.id,
          metadata: { staffCode: created.staffCode, role: created.role },
        },
        tx,
      );
      return created;
    });

    return NextResponse.json({ staff: toStaffDto(staff) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
