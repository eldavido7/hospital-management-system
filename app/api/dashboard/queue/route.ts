import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { appointmentInclude, hospitalLocalDate, parseHospitalDateTime, toAppointmentDto } from "@/lib/server/appointments";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

export async function GET() {
  try {
    const user = await requireUser();
    if (user.role !== "manager" && user.role !== "super_admin") {
      return NextResponse.json(
        { error: "The hospital-wide queue is restricted to managers and super admins.", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
    scheduleStaleAppointmentAndVisitSweep();
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
    const timezone = settings?.timezone || "Africa/Lagos";
    const today = hospitalLocalDate(new Date(), timezone);
    const from = parseHospitalDateTime(today, "12:00 AM", timezone);
    const tomorrowDate = new Date(`${today}T12:00:00Z`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrow = tomorrowDate.toISOString().slice(0, 10);
    const to = parseHospitalDateTime(tomorrow, "12:00 AM", timezone);
    const appointments = await prisma.appointment.findMany({
      where: { scheduledAt: { gte: from, lt: to }, status: { not: "cancelled" } },
      include: appointmentInclude,
      orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
      take: 100,
    });
    return NextResponse.json({ appointments: appointments.map((item) => toAppointmentDto(item, timezone)) });
  } catch (error) {
    return handleApiError(error);
  }
}
