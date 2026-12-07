import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";

export async function GET() {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "appointments");
    const [doctors, settings] = await Promise.all([
      prisma.staffUser.findMany({ where: { role: "doctor", status: "active" }, select: { staffCode: true, name: true, username: true, email: true, phone: true, status: true, joinDate: true, department: { select: { name: true } } }, orderBy: { name: "asc" } }),
      prisma.hospitalSettings.findUnique({ where: { id: "default" } }),
    ]);
    if (!settings) throw new ApiError(500, "Hospital settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
    return NextResponse.json({
      doctors: doctors.map((doctor) => ({ id: doctor.staffCode, name: doctor.name, username: doctor.username, email: doctor.email, phone: doctor.phone ?? undefined, role: "doctor", status: doctor.status, joinDate: doctor.joinDate.toISOString().slice(0, 10), department: doctor.department?.name })),
      settings: settings ? {
        ...settings,
        consultationFee: Number(settings.consultationFee),
        generalMedicineFee: Number(settings.generalMedicineFee),
        pediatricsFee: Number(settings.pediatricsFee),
        specialistFee: Number(settings.specialistFee),
        staffDiscount: Number(settings.staffDiscount),
      } : null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
