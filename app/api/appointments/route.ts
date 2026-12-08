import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { appointmentInclude, newVisitNumber, parseHospitalDateTime, toAppointmentDto } from "@/lib/server/appointments";
import { writeAudit } from "@/lib/server/audit";
import { createConsultationBillForVisit } from "@/lib/server/billing";

const appointmentSchema = z.object({
  patientId: z.string().min(1),
  date: z.iso.date(),
  time: z.string().regex(/^\d{1,2}:[0-5]\d\s*(AM|PM)$/i),
  type: z.string().trim().min(1).max(80),
  consultationType: z.string().trim().max(80).optional(),
  doctorId: z.string().optional(),
  notes: z.string().trim().max(2000).optional(),
  presentingComplaints: z.string().trim().max(2000).optional(),
  historyOfComplaints: z.string().trim().max(5000).optional(),
  walkIn: z.boolean().optional(),
});

async function hospitalTimezone() {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  return settings?.timezone || "Africa/Lagos";
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    assertFeatureRole(user, "appointments");
    const timezone = await hospitalTimezone();
    const url = new URL(request.url);
    const patientId = url.searchParams.get("patientId");
    const fromValue = url.searchParams.get("from");
    const toValue = url.searchParams.get("to");
    const now = new Date();
    const from = fromValue ? parseHospitalDateTime(fromValue, "12:00 AM", timezone) : new Date(now.getTime() - 90 * 86400000);
    const to = toValue ? new Date(parseHospitalDateTime(toValue, "11:59 PM", timezone).getTime() + 60000) : new Date(now.getTime() + 365 * 86400000);
    if (!patientId && to <= from) throw new ApiError(400, "The appointment date range is invalid.", "INVALID_DATE_RANGE");
    const appointments = await prisma.appointment.findMany({
      where: patientId
        ? { patient: { patientNumber: patientId } }
        : { scheduledAt: { gte: from, lt: to } },
      include: appointmentInclude,
      orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
      take: 500,
    });
    return NextResponse.json({ appointments: appointments.map((appointment) => toAppointmentDto(appointment, timezone)) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "appointments");
    const input = await readJson(request, appointmentSchema);
    if (input.type.toLowerCase() === "vaccination") {
      throw new ApiError(409, "Vaccination appointments are unavailable until the vaccination backend is implemented.", "VACCINATION_BACKEND_UNAVAILABLE");
    }
    const timezone = await hospitalTimezone();
    let scheduledAt: Date;
    try { scheduledAt = parseHospitalDateTime(input.date, input.time, timezone); }
    catch { throw new ApiError(400, "Appointment date and time are invalid.", "INVALID_APPOINTMENT_TIME"); }

    const patient = await prisma.patient.findFirst({ where: { patientNumber: input.patientId, archivedAt: null } });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    let doctorId: string | null = null;
    if (input.doctorId) {
      const doctor = await prisma.staffUser.findFirst({ where: { staffCode: input.doctorId, role: "doctor", status: "active" }, select: { id: true } });
      if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
      doctorId = doctor.id;
    }
    if (input.walkIn && (!doctorId || !input.presentingComplaints)) {
      throw new ApiError(400, "A doctor and presenting complaint are required for a walk-in consultation.", "WALK_IN_DETAILS_REQUIRED");
    }

    const appointment = await prisma.$transaction(async (tx) => {
      const counter = await tx.appointmentCounter.upsert({
        where: { id: "appointment" },
        create: { id: "appointment", value: 1001 },
        update: { value: { increment: 1 } },
      });
      const created = await tx.appointment.create({
        data: {
          appointmentNumber: `A-${counter.value}`,
          patientId: patient.id,
          scheduledAt,
          type: input.type,
          consultationType: input.consultationType,
          status: input.walkIn ? "checked_in" : "scheduled",
          doctorId,
          notes: input.notes,
          presentingComplaints: input.presentingComplaints,
          historyOfComplaints: input.historyOfComplaints,
          createdById: actor.id,
          checkedInAt: input.walkIn ? new Date() : null,
        },
      });
      if (input.walkIn) {
        const visit = await tx.visit.create({
          data: {
            visitNumber: newVisitNumber(),
            patientId: patient.id,
            appointmentId: created.id,
            paymentMode: patient.patientType,
            status: patient.patientType === "hmo" ? "awaiting_hmo_authorization" : "awaiting_payment",
            doctorId,
            type: input.consultationType || input.type,
            presentingComplaints: input.presentingComplaints,
            historyOfComplaints: input.historyOfComplaints,
            notes: input.notes,
          },
        });
        if (patient.patientType === "cash") await createConsultationBillForVisit(tx, visit.id, actor.id);
      }
      await writeAudit({ actorId: actor.id, action: input.walkIn ? "visit.walk_in_created" : "appointment.created", entityType: "appointment", entityId: created.id, metadata: { appointmentNumber: created.appointmentNumber, patientNumber: patient.patientNumber, walkIn: input.walkIn ?? false } }, tx);
      return tx.appointment.findUniqueOrThrow({ where: { id: created.id }, include: appointmentInclude });
    });
    return NextResponse.json({ appointment: toAppointmentDto(appointment, timezone) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
