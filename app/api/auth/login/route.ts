import { NextResponse } from "next/server";
import { z } from "zod";
import { compare } from "bcryptjs";
import { prisma } from "@/lib/server/prisma";
import { handleApiError, readJson } from "@/lib/server/api";
import { createAuthSession, sessionCookieOptions } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";

const loginSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});

export async function POST(request: Request) {
  try {
    const credentials = await readJson(request, loginSchema);
    const staff = await prisma.staffUser.findUnique({
      where: { username: credentials.username },
      include: { department: true },
    });

    if (!staff || !(await compare(credentials.password, staff.passwordHash))) {
      return NextResponse.json(
        { error: "Invalid username or password.", code: "INVALID_CREDENTIALS" },
        { status: 401 },
      );
    }
    if (staff.status !== "active") {
      return NextResponse.json(
        { error: "Your account is inactive. Please contact an administrator.", code: "ACCOUNT_INACTIVE" },
        { status: 403 },
      );
    }

    const { cookieValue, expiresAt } = await prisma.$transaction(async (tx) => {
      const session = await createAuthSession(staff.id, tx);
      await writeAudit(
        {
          actorId: staff.id,
          action: "auth.login",
          entityType: "staff_user",
          entityId: staff.id,
        },
        tx,
      );
      return session;
    });

    const response = NextResponse.json({
      user: {
        id: staff.id,
        name: staff.name,
        username: staff.username,
        role: staff.role,
        email: staff.email,
        phone: staff.phone,
        address: staff.address,
        department: staff.department?.name ?? null,
        departmentId: staff.departmentId,
      },
    });
    response.cookies.set("hms_session", cookieValue, sessionCookieOptions(expiresAt));
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
