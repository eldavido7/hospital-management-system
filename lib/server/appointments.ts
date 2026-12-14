import "server-only";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@/lib/generated/prisma/client";
import { getPatientCareStatus } from "@/lib/server/patient-care-status";

export const appointmentInclude = {
  patient: {
    select: {
      patientNumber: true, firstName: true, lastName: true, patientType: true,
      admissionRequests: { where: { status: { in: ["pending_admission", "hmo_pending"] } }, orderBy: { createdAt: "desc" }, take: 1, select: { requestNumber: true, status: true } },
      admissions: { where: { status: { in: ["admitted", "discharge_initiated"] } }, orderBy: { admittedAt: "desc" }, take: 1, select: { admissionNumber: true, status: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } } },
    },
  },
  doctor: { select: { staffCode: true, name: true } },
  visit: {
    include: {
      bills: { where: { type: "consultation", status: { in: ["pending", "paid"] } }, select: { billNumber: true }, orderBy: { createdAt: "desc" }, take: 1 },
      labRequests: { select: { status: true } },
      prescriptions: {
        where: { status: "active" },
        select: { medicationOrders: { select: { status: true } } },
      },
    },
  },
} satisfies Prisma.AppointmentInclude;

type AppointmentRecord = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

function partsAt(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

export function parseHospitalDateTime(date: string, time: string, timezone: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(time.trim());
  if (!dateMatch || !timeMatch) throw new Error("Invalid appointment date or time.");
  const [, year, month, day] = dateMatch;
  let hour = Number(timeMatch[1]) % 12;
  if (timeMatch[3].toUpperCase() === "PM") hour += 12;
  const minute = Number(timeMatch[2]);
  if (minute > 59) throw new Error("Invalid appointment date or time.");
  const calendarDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (calendarDate.getUTCFullYear() !== Number(year) || calendarDate.getUTCMonth() !== Number(month) - 1 || calendarDate.getUTCDate() !== Number(day)) {
    throw new Error("Invalid appointment date or time.");
  }
  const intendedUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), hour, minute);
  const probe = new Date(intendedUtc);
  const local = partsAt(probe, timezone);
  const observedUtc = Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), Number(local.hour), Number(local.minute));
  const result = new Date(intendedUtc - (observedUtc - intendedUtc));
  const resolved = partsAt(result, timezone);
  if (resolved.year !== year || resolved.month !== month || resolved.day !== day || Number(resolved.hour) !== hour || Number(resolved.minute) !== minute) {
    throw new Error("The appointment time does not exist in the hospital timezone.");
  }
  return result;
}

export function toAppointmentDto(appointment: AppointmentRecord, timezone: string) {
  const local = partsAt(appointment.scheduledAt, timezone);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(appointment.scheduledAt);
  return {
    id: appointment.appointmentNumber,
    patientId: appointment.patient.patientNumber,
    patientName: `${appointment.patient.firstName} ${appointment.patient.lastName}`.trim(),
    date: `${local.year}-${local.month}-${local.day}`,
    time,
    type: appointment.type,
    status: appointment.status === "checked_in" ? "In Progress" : appointment.status,
    noShowAt: appointment.noShowAt?.toISOString(),
    rescheduledFrom: appointment.rescheduledFrom ?? undefined,
    autoClosedReason: appointment.visit?.autoClosedReason ?? undefined,
    autoClosedCreditedAmount: appointment.visit?.autoClosedCreditedAmount
      ? Number(appointment.visit.autoClosedCreditedAmount)
      : undefined,
    doctor: appointment.doctor?.name,
    doctorId: appointment.doctor?.staffCode,
    consultationType: appointment.consultationType ?? undefined,
    labTestIds: appointment.labTestIds,
    preferredShiftCode: appointment.preferredShiftCode ?? undefined,
    notes: appointment.notes ?? undefined,
    presentingComplaints: appointment.presentingComplaints ?? undefined,
    historyOfComplaints: appointment.historyOfComplaints ?? undefined,
    visitId: appointment.visit?.visitNumber,
    careStatus: getPatientCareStatus(appointment.patient.admissionRequests, appointment.patient.admissions),
    billId: appointment.visit?.bills[0]?.billNumber,
    visitStatus: appointment.visit?.status,
    visitLabRequestStatuses: appointment.visit?.labRequests.map((request) => request.status),
    visitPharmacyOrderStatuses: appointment.visit?.prescriptions.flatMap((prescription) =>
      prescription.medicationOrders.map((order) => order.status),
    ),
    visitPrescriptionWaitingForPharmacy: appointment.visit?.prescriptions.some(
      (prescription) => prescription.medicationOrders.length === 0,
    ),
    vaccinationDetails: appointment.vaccinationDetails ?? undefined,
  };
}

export function newVisitNumber() {
  return `V-${randomBytes(5).toString("hex").toUpperCase()}`;
}

export function hospitalLocalDate(date: Date, timezone: string) {
  const local = partsAt(date, timezone);
  return `${local.year}-${local.month}-${local.day}`;
}
