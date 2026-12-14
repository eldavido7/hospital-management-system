import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { appointmentInclude, hospitalLocalDate, newVisitNumber, parseHospitalDateTime, toAppointmentDto } from "@/lib/server/appointments";
import { writeAudit } from "@/lib/server/audit";
import { createConsultationBillForVisit } from "@/lib/server/billing";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";
import { findCurrentDuty } from "@/lib/server/doctor-duty";
import { normalizeAppointmentTypes, normalizeShifts } from "@/lib/shared/hospital-config";
import { createLabRequestInTransaction } from "@/lib/server/laboratory";

const appointmentSchema = z.object({
  patientId: z.string().min(1),
  date: z.iso.date(),
  time: z.string().regex(/^\d{1,2}:[0-5]\d\s*(AM|PM)$/i),
  type: z.string().trim().min(1).max(80),
  consultationType: z.string().trim().max(80).optional(),
  labTestIds: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  doctorId: z.string().optional(),
  notes: z.string().trim().max(2000).optional(),
  presentingComplaints: z.string().trim().max(2000).optional(),
  historyOfComplaints: z.string().trim().max(5000).optional(),
  walkIn: z.boolean().optional(),
  includeStandbyOverride: z.boolean().optional(),
  departmentId: z.string().optional(),
  preferredShiftCode: z.string().max(80).optional(),
});

async function hospitalTimezone() {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  return settings?.timezone || "Africa/Lagos";
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const url = new URL(request.url);
    const patientId = url.searchParams.get("patientId");
    assertFeatureRole(user, patientId ? "patientSearch" : "appointments");
    scheduleStaleAppointmentAndVisitSweep();
    const timezone = await hospitalTimezone();
    const fromValue = url.searchParams.get("from");
    const toValue = url.searchParams.get("to");
    const now = new Date();
    const from = fromValue ? parseHospitalDateTime(fromValue, "12:00 AM", timezone) : new Date(now.getTime() - 90 * 86400000);
    const to = toValue ? new Date(parseHospitalDateTime(toValue, "11:59 PM", timezone).getTime() + 60000) : new Date(now.getTime() + 365 * 86400000);
    if (!patientId && to <= from) throw new ApiError(400, "The appointment date range is invalid.", "INVALID_DATE_RANGE");
    const appointments = await prisma.appointment.findMany({
      where: patientId
        ? { patient: { is: { OR: [{ id: patientId }, { patientNumber: patientId }] } } }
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
    const timezone = await hospitalTimezone();
    let scheduledAt: Date;
    try { scheduledAt = parseHospitalDateTime(input.date, input.time, timezone); }
    catch { throw new ApiError(400, "Appointment date and time are invalid.", "INVALID_APPOINTMENT_TIME"); }

    const patient = await prisma.patient.findFirst({ where: { patientNumber: input.patientId, archivedAt: null } });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" } });
    if (!settings) throw new ApiError(500, "Hospital settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
    const typeCode = input.consultationType || input.type;
    const typeConfig = normalizeAppointmentTypes(settings.appointmentTypes).find((item) => item.value === typeCode && item.active);
    if (!typeConfig) throw new ApiError(400, "Select an active appointment type.", "INVALID_APPOINTMENT_TYPE");
    if (input.preferredShiftCode && !normalizeShifts(settings.shiftDefinitions).some(item => item.code === input.preferredShiftCode && item.active)) throw new ApiError(400, "Select an active preferred shift.", "INVALID_SHIFT");
    let doctorId: string | null = null;
    let selectedDoctor: { id: string; staffCode: string; departmentId: string | null } | null = null;
    if (input.doctorId) {
      const doctor = await prisma.staffUser.findFirst({ where: { staffCode: input.doctorId, role: "doctor", status: "active" }, select: { id: true, staffCode: true, departmentId: true } });
      if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
      if (input.departmentId && doctor.departmentId !== input.departmentId) throw new ApiError(400, "The selected doctor is not in the selected department.", "DOCTOR_DEPARTMENT_MISMATCH");
      if (typeConfig.defaultDepartmentCode && doctor.departmentId) {
        const department = await prisma.department.findUnique({ where: { id: doctor.departmentId }, select: { name: true } });
        const code = department?.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        if (code !== typeConfig.defaultDepartmentCode) throw new ApiError(400, "Select a doctor in the appointment type's default department.", "APPOINTMENT_TYPE_DEPARTMENT_MISMATCH");
      }
      doctorId = doctor.id;
      selectedDoctor = doctor;
    }
    const doctorRequired = typeConfig.routingTarget === "doctor";
    const emergency = typeCode === "emergency";
    if (typeConfig.routingTarget === "diagnostic_only" && !input.labTestIds?.length) throw new ApiError(400, "Select at least one laboratory test.", "LAB_TEST_REQUIRED");
    if (input.walkIn && ((!doctorId && doctorRequired) || (!input.presentingComplaints && (doctorRequired || emergency)))) {
      throw new ApiError(400, "Select the required doctor and enter a presenting complaint.", "WALK_IN_DETAILS_REQUIRED");
    }
    if (input.walkIn && selectedDoctor) {
      const duty = await findCurrentDuty(selectedDoctor.id);
      const isToday = hospitalLocalDate(scheduledAt, timezone) === hospitalLocalDate(new Date(), timezone);
      const normalDuty = duty?.status === "on_duty" && duty.acceptingNewPatients;
      const emergencyStandby = ["emergency", "specialist"].includes(typeCode) && duty?.status === "on_call_standby";
      if (isToday && !normalDuty && !emergencyStandby && !input.includeStandbyOverride) {
        throw new ApiError(409, "This doctor is off duty or not accepting new patients. Choose an on-duty doctor or enable the duty override.", "DOCTOR_NOT_ACCEPTING_PATIENTS");
      }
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
          labTestIds: input.labTestIds ?? [],
          preferredShiftCode: input.preferredShiftCode,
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
            status: emergency
              ? "awaiting_vitals"
              : patient.patientType === "hmo"
              ? "awaiting_hmo_authorization"
              : typeConfig.bypassUpfrontPayment || typeConfig.defaultFee === 0
                ? "awaiting_vitals"
                : "awaiting_payment",
            doctorId,
            type: typeCode,
            routingTarget: emergency ? "doctor" : typeConfig.routingTarget,
            doctorReviewRequired: typeConfig.routingTarget === "doctor" || emergency,
            presentingComplaints: input.presentingComplaints,
            historyOfComplaints: input.historyOfComplaints,
            notes: input.notes,
          },
        });
        if (typeConfig.routingTarget === "diagnostic_only") {
          await createLabRequestInTransaction(tx, { patientNumber: patient.patientNumber, visitNumber: visit.visitNumber, testIds: input.labTestIds ?? [], notes: input.notes, actorId: actor.id });
        }
        if (patient.patientType === "cash" && !emergency && !typeConfig.bypassUpfrontPayment && typeConfig.defaultFee > 0) {
          await createConsultationBillForVisit(tx, visit.id, actor.id, typeConfig.defaultFee);
        }
      }
      await writeAudit({ actorId: actor.id, action: input.walkIn ? "visit.walk_in_created" : "appointment.created", entityType: "appointment", entityId: created.id, metadata: { appointmentNumber: created.appointmentNumber, patientNumber: patient.patientNumber, walkIn: input.walkIn ?? false } }, tx);
      return tx.appointment.findUniqueOrThrow({ where: { id: created.id }, include: appointmentInclude });
    });
    return NextResponse.json({ appointment: toAppointmentDto(appointment, timezone) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
