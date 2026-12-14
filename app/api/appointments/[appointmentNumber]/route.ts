import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { appointmentInclude, hospitalLocalDate, newVisitNumber, parseHospitalDateTime, toAppointmentDto } from "@/lib/server/appointments";
import { writeAudit } from "@/lib/server/audit";
import { cancelBillInTransaction, createConsultationBillForVisit } from "@/lib/server/billing";
import { normalizeAppointmentTypes, normalizeShifts } from "@/lib/shared/hospital-config";
import { createLabRequestInTransaction } from "@/lib/server/laboratory";

const commandSchema = z.object({
  action: z.enum(["update", "check_in", "cancel"]),
  patientId: z.string().optional(),
  date: z.iso.date().optional(),
  time: z.string().regex(/^\d{1,2}:[0-5]\d\s*(AM|PM)$/i).optional(),
  type: z.string().trim().min(1).max(80).optional(),
  consultationType: z.string().trim().max(80).optional(),
  preferredShiftCode: z.string().trim().max(80).optional(),
  doctorId: z.string().optional(),
  notes: z.string().trim().max(2000).optional(),
  presentingComplaints: z.string().trim().max(2000).optional(),
  historyOfComplaints: z.string().trim().max(5000).optional(),
  cancellationReason: z.string().trim().max(500).optional(),
});

type Context = { params: Promise<{ appointmentNumber: string }> };

async function hospitalTimezone() {
  const settings = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  return settings?.timezone || "Africa/Lagos";
}

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "appointments");
    const { appointmentNumber } = await context.params;
    const input = await readJson(request, commandSchema);
    const timezone = await hospitalTimezone();
    const existing = await prisma.appointment.findFirst({ where: { appointmentNumber }, include: appointmentInclude });
    if (!existing) throw new ApiError(404, "Appointment not found.", "APPOINTMENT_NOT_FOUND");
    const hospitalSettings = await prisma.hospitalSettings.findUnique({ where: { id: "default" } });
    if (!hospitalSettings) throw new ApiError(500, "Hospital settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
    const appointmentConfig = normalizeAppointmentTypes(hospitalSettings.appointmentTypes).find(item => item.value === (existing.consultationType || "initial")) ?? normalizeAppointmentTypes(hospitalSettings.appointmentTypes)[0];

    let appointment;
    if (input.action === "check_in") {
      if (!["scheduled", "no_show"].includes(existing.status)) throw new ApiError(409, "Only scheduled or no-show appointments can be checked in.", "INVALID_APPOINTMENT_STATE");
      appointment = await prisma.$transaction(async (tx) => {
        const today = hospitalLocalDate(new Date(), timezone);
        const todayAtMorning = parseHospitalDateTime(today, "12:00 AM", timezone);
        await tx.appointment.update({
          where: { id: existing.id },
          data: {
            status: "checked_in",
            checkedInAt: new Date(),
            scheduledAt: existing.status === "no_show" ? todayAtMorning : existing.scheduledAt,
            noShowAt: null,
          },
        });
        let visit = existing.visit
          ? await tx.visit.findUnique({ where: { id: existing.visit.id } })
          : null;
        if (visit) {
          visit = await tx.visit.update({
            where: { id: visit.id },
            data: {
              status: existing.consultationType === "emergency" ? "awaiting_vitals" : existing.patient.patientType === "hmo" ? "awaiting_hmo_authorization" : appointmentConfig.bypassUpfrontPayment || appointmentConfig.defaultFee === 0 ? "awaiting_vitals" : "awaiting_payment",
              paymentMode: existing.patient.patientType,
              autoClosedReason: null,
              cancellationReason: null,
              completedAt: null,
              checkedInAt: new Date(),
              routingTarget: existing.consultationType === "emergency" ? "doctor" : appointmentConfig.routingTarget,
              doctorReviewRequired: appointmentConfig.routingTarget === "doctor" || existing.consultationType === "emergency",
            },
          });
        } else {
          visit = await tx.visit.create({
            data: {
              visitNumber: newVisitNumber(),
              patientId: existing.patientId,
              appointmentId: existing.id,
              paymentMode: existing.patient.patientType,
              status: existing.consultationType === "emergency" ? "awaiting_vitals" : existing.patient.patientType === "hmo" ? "awaiting_hmo_authorization" : appointmentConfig.bypassUpfrontPayment || appointmentConfig.defaultFee === 0 ? "awaiting_vitals" : "awaiting_payment",
              doctorId: existing.doctorId,
              type: existing.consultationType || existing.type,
              routingTarget: existing.consultationType === "emergency" ? "doctor" : appointmentConfig.routingTarget,
              doctorReviewRequired: appointmentConfig.routingTarget === "doctor" || existing.consultationType === "emergency",
              presentingComplaints: existing.presentingComplaints,
              historyOfComplaints: existing.historyOfComplaints,
              notes: existing.notes,
            },
          });
        }
        if (appointmentConfig.routingTarget === "diagnostic_only") {
          if (!existing.labTestIds.length) throw new ApiError(409, "This appointment has no selected laboratory tests.", "LAB_TEST_REQUIRED");
          const existingLabRequest = await tx.labRequest.findFirst({ where: { visitId: visit.id }, select: { id: true } });
          if (!existingLabRequest) {
            await createLabRequestInTransaction(tx, { patientNumber: existing.patient.patientNumber, visitNumber: visit.visitNumber, testIds: existing.labTestIds, notes: existing.notes ?? undefined, actorId: actor.id });
          }
        }
        if (existing.visit) {
          await tx.bill.updateMany({
            where: { visitId: visit.id, type: "consultation" },
            data: { sourceKey: null },
          });
        }
        if (existing.patient.patientType === "cash" && existing.consultationType !== "emergency" && !appointmentConfig.bypassUpfrontPayment && appointmentConfig.defaultFee > 0) await createConsultationBillForVisit(tx, visit.id, actor.id, appointmentConfig.defaultFee);
        await writeAudit({ actorId: actor.id, action: "appointment.checked_in", entityType: "appointment", entityId: existing.id, metadata: { appointmentNumber, patientNumber: existing.patient.patientNumber } }, tx);
        return tx.appointment.findUniqueOrThrow({ where: { id: existing.id }, include: appointmentInclude });
      });
    } else if (input.action === "cancel") {
      if (existing.status === "completed" || existing.status === "cancelled") throw new ApiError(409, "This appointment can no longer be cancelled.", "INVALID_APPOINTMENT_STATE");
      if (existing.visit && !["awaiting_payment", "awaiting_hmo_authorization", "awaiting_vitals"].includes(existing.visit.status)) {
        throw new ApiError(409, "This visit has already progressed and cannot be cancelled here.", "VISIT_ALREADY_STARTED");
      }
      appointment = await prisma.$transaction(async (tx) => {
        await tx.appointment.update({ where: { id: existing.id }, data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.cancellationReason } });
        if (existing.visit) {
          const consultationBill = await tx.bill.findFirst({ where: { visitId: existing.visit.id, type: "consultation", status: { in: ["pending", "paid"] } }, select: { billNumber: true } });
          if (consultationBill) {
            await cancelBillInTransaction(tx, {
              billNumber: consultationBill.billNumber,
              reason: input.cancellationReason || "Consultation cancelled",
              actorId: actor.id,
              idempotencyKey: `appointment-cancel:${existing.appointmentNumber}`,
            });
          }
          await tx.visit.update({ where: { id: existing.visit.id }, data: { status: "cancelled" } });
        }
        await writeAudit({ actorId: actor.id, action: "appointment.cancelled", entityType: "appointment", entityId: existing.id, metadata: { appointmentNumber, reason: input.cancellationReason ?? null } }, tx);
        return tx.appointment.findUniqueOrThrow({ where: { id: existing.id }, include: appointmentInclude });
      });
    } else {
      if (!["scheduled", "no_show"].includes(existing.status)) throw new ApiError(409, "Only scheduled or no-show appointments can be edited.", "INVALID_APPOINTMENT_STATE");
      if ((input.date && !input.time) || (!input.date && input.time)) throw new ApiError(400, "Both date and time are required when rescheduling.", "INVALID_APPOINTMENT_TIME");
      let scheduledAt: Date | undefined;
      try {
        scheduledAt = input.date && input.time ? parseHospitalDateTime(input.date, input.time, timezone) : undefined;
      } catch {
        throw new ApiError(400, "Appointment date and time are invalid for the hospital timezone.", "INVALID_APPOINTMENT_TIME");
      }
      let doctorId: string | null | undefined;
      const updatedTypeCode = input.consultationType || input.type || existing.consultationType || "initial";
      const updatedConfig = normalizeAppointmentTypes(hospitalSettings.appointmentTypes).find(item => item.value === updatedTypeCode && item.active);
      if (!updatedConfig) throw new ApiError(400, "Select an active appointment type.", "INVALID_APPOINTMENT_TYPE");
      if (input.doctorId !== undefined) {
        if (!input.doctorId) doctorId = null;
        else {
          const doctor = await prisma.staffUser.findFirst({ where: { staffCode: input.doctorId, role: "doctor", status: "active" }, select: { id: true, departmentId: true } });
          if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
          if (updatedConfig.defaultDepartmentCode && doctor.departmentId) {
            const department = await prisma.department.findUnique({ where: { id: doctor.departmentId }, select: { name: true } });
            const code = department?.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
            if (code !== updatedConfig.defaultDepartmentCode) throw new ApiError(400, "Select a doctor in the appointment type's default department.", "APPOINTMENT_TYPE_DEPARTMENT_MISMATCH");
          }
          doctorId = doctor.id;
        }
      }
      if (input.preferredShiftCode && !normalizeShifts(hospitalSettings.shiftDefinitions).some(item => item.code === input.preferredShiftCode && item.active)) throw new ApiError(400, "Select an active preferred shift.", "INVALID_SHIFT");
      let patientId: string | undefined;
      if (input.patientId !== undefined) {
        const patient = await prisma.patient.findFirst({ where: { patientNumber: input.patientId, archivedAt: null }, select: { id: true } });
        if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
        patientId = patient.id;
      }
      appointment = await prisma.$transaction(async (tx) => {
        const record = await tx.appointment.update({
          where: { id: existing.id },
          data: {
            scheduledAt,
            status: "scheduled",
            noShowAt: null,
            rescheduledFrom: existing.appointmentNumber,
            patientId,
            type: input.type,
            consultationType: input.consultationType,
            preferredShiftCode: input.preferredShiftCode,
            doctorId,
            notes: input.notes,
            presentingComplaints: input.presentingComplaints,
            historyOfComplaints: input.historyOfComplaints,
          },
        });
        await writeAudit({ actorId: actor.id, action: "appointment.updated", entityType: "appointment", entityId: existing.id, metadata: { appointmentNumber, fields: Object.keys(input).filter((field) => field !== "action") } }, tx);
        return tx.appointment.findUniqueOrThrow({ where: { id: record.id }, include: appointmentInclude });
      });
    }
    return NextResponse.json({ appointment: toAppointmentDto(appointment, timezone) });
  } catch (error) {
    return handleApiError(error);
  }
}
