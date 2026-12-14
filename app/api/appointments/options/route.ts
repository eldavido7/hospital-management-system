import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getDoctorDutyDtos } from "@/lib/server/doctor-duty";
import { normalizeAppointmentTypes, normalizeShifts } from "@/lib/shared/hospital-config";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET() {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "appointments");
    scheduleStaleAppointmentAndVisitSweep();
    const [doctorRows, departments, settings] = await Promise.all([
      prisma.staffUser.findMany({ where: { role: "doctor", status: "active" }, select: { id: true, staffCode: true, name: true, username: true, email: true, phone: true, status: true, joinDate: true, departmentId: true, department: { select: { id: true, name: true } } }, orderBy: { name: "asc" } }),
      prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.hospitalSettings.findUnique({ where: { id: "default" } }),
    ]);
    if (!settings) throw new ApiError(500, "Hospital settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
    const doctors = await getDoctorDutyDtos(doctorRows);
    return NextResponse.json({
      doctors: doctors.map((doctor) => ({ ...doctor, username: doctorRows.find(item => item.staffCode === doctor.id)?.username, email: doctorRows.find(item => item.staffCode === doctor.id)?.email, phone: doctorRows.find(item => item.staffCode === doctor.id)?.phone ?? undefined, joinDate: doctorRows.find(item => item.staffCode === doctor.id)?.joinDate.toISOString().slice(0, 10) })),
      departments,
      settings: settings ? {
        ...settings,
        consultationFee: Number(settings.consultationFee),
        generalMedicineFee: Number(settings.generalMedicineFee),
        pediatricsFee: Number(settings.pediatricsFee),
        specialistFee: Number(settings.specialistFee),
        staffDiscount: Number(settings.staffDiscount),
        appointmentTypes: normalizeAppointmentTypes(settings.appointmentTypes),
        shiftDefinitions: normalizeShifts(settings.shiftDefinitions),
      } : null,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
