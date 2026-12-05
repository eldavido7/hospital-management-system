import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";

export async function GET() {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "patientRecordOptions");
    const [hmoProviders, staff, settings] = await Promise.all([
      prisma.hmoProvider.findMany({ where: { isActive: true }, select: { id: true, name: true, isActive: true }, orderBy: { name: "asc" } }),
      prisma.staffUser.findMany({ where: { status: "active" }, select: { staffCode: true, name: true, username: true, email: true, phone: true, role: true, status: true, joinDate: true, department: { select: { name: true } } }, orderBy: { name: "asc" } }),
      prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true } }),
    ]);
    return NextResponse.json({
      hmoProviders,
      staff: staff.map((record) => ({ id: record.staffCode, name: record.name, username: record.username, email: record.email, phone: record.phone ?? undefined, role: record.role, status: record.status, joinDate: record.joinDate.toISOString().slice(0, 10), department: record.department?.name })),
      staffDiscount: Number(settings?.staffDiscount ?? 0),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
