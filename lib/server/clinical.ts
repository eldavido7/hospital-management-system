import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { createConsultationBillForVisit } from "@/lib/server/billing";
import { createLabRequestInTransaction, labRequestInclude } from "@/lib/server/laboratory";
import { prisma } from "@/lib/server/prisma";
import { effectiveVisitPaymentMode } from "@/lib/server/visit-payment";
import { getPatientCareStatus } from "@/lib/server/patient-care-status";

export const clinicalVisitInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      gender: true,
      patientType: true,
      hmoProvider: { select: { name: true } },
      hmoProviderLabel: true,
      phone: true,
      allergies: true,
      medicalHistory: true,
    },
  },
  doctor: { select: { id: true, staffCode: true, name: true } },
  patientPayConsentBy: { select: { name: true, staffCode: true } },
  appointment: { select: { presentingComplaints: true, historyOfComplaints: true } },
  vitals: {
    orderBy: { recordedAt: "desc" as const },
    include: { recordedBy: { select: { name: true, staffCode: true } } },
  },
  clinicalNotes: {
    orderBy: { createdAt: "desc" as const },
    include: { authoredBy: { select: { name: true, staffCode: true } } },
  },
  assignmentChanges: {
    orderBy: { createdAt: "asc" as const },
    include: { actor: { select: { name: true, staffCode: true } } },
  },
  prescriptions: {
    where: { status: "active" as const },
    orderBy: { createdAt: "desc" as const },
    include: {
      authoredBy: { select: { name: true, staffCode: true } },
      items: { orderBy: { createdAt: "asc" as const } },
      medicationOrders: { select: { status: true } },
    },
  },
  labRequests: {
    orderBy: { createdAt: "desc" as const },
    include: labRequestInclude,
  },
  admissionRequests: {
    where: { status: { in: ["pending_admission", "hmo_pending"] as const } },
    orderBy: { createdAt: "desc" as const }, take: 1,
    select: { requestNumber: true, status: true },
  },
  admissions: {
    where: { status: { in: ["admitted", "discharge_initiated"] as const } },
    orderBy: { admittedAt: "desc" as const }, take: 1,
    select: { admissionNumber: true, status: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } },
  },
} satisfies PrismaTypes.VisitInclude;

type ClinicalVisitRecord = PrismaTypes.VisitGetPayload<{ include: typeof clinicalVisitInclude }>;

function effectiveClinicalValue(original: string, amendments: { correctedValue: string }[]) {
  return amendments.length ? amendments[amendments.length - 1].correctedValue : original;
}

export function toClinicalVisitDto(visit: ClinicalVisitRecord) {
  const latestVitals = visit.vitals[0];
  const firstNote = visit.clinicalNotes[0];
  const prescriptions = visit.prescriptions.flatMap((prescription) =>
    prescription.items.map((item) => item.medication + (item.instructions ? ` - ${item.instructions}` : "")),
  );
  const labTests = visit.labRequests.flatMap((request) =>
    request.items
      .filter((item) => item.result)
      .map((item) => ({
        name: item.nameSnapshot,
        result: item.result?.parameters.length
          ? item.result.parameters.map((parameter) =>
              `${parameter.name}: ${effectiveClinicalValue(parameter.value, parameter.amendments)}`,
            ).join(", ")
          : item.result
            ? effectiveClinicalValue(item.result.value, item.result.amendments)
            : "",
        date: item.result?.finalizedAt.toISOString().slice(0, 10) ?? "",
      })),
  );
  return {
    id: visit.visitNumber,
    date: visit.checkedInAt.toISOString().slice(0, 10),
    type: visit.type,
    doctor: visit.doctor?.name ?? "",
    doctorId: visit.doctor?.id,
    diagnosis: visit.diagnosis ?? firstNote?.diagnosis ?? "",
    physicalExamination: visit.physicalExamination ?? firstNote?.physicalExamination ?? "",
    presentingComplaints: visit.presentingComplaints ?? visit.appointment?.presentingComplaints ?? "",
    historyOfComplaints: visit.historyOfComplaints ?? visit.appointment?.historyOfComplaints ?? "",
    vitals: latestVitals
      ? {
          bloodPressure: latestVitals.bloodPressure,
          temperature: `${latestVitals.temperature.toString()}°C`,
          heartRate: `${latestVitals.heartRate} bpm`,
          respiratoryRate: latestVitals.respiratoryRate === null ? "" : `${latestVitals.respiratoryRate} rpm`,
          oxygenSaturation: latestVitals.oxygenSaturation === null ? "" : `${latestVitals.oxygenSaturation.toString()}%`,
          weight: latestVitals.weight === null ? "" : `${latestVitals.weight.toString()} kg`,
          height: latestVitals.height === null ? "" : `${latestVitals.height.toString()} cm`,
          bmi: latestVitals.bmi === null ? undefined : Number(latestVitals.bmi),
          bmiInterpretation: latestVitals.bmiInterpretation ?? undefined,
        }
      : {
          bloodPressure: "",
          temperature: "",
          heartRate: "",
          respiratoryRate: "",
          oxygenSaturation: "",
          weight: "",
          height: "",
        },
    prescriptions,
    labTests,
    notes: visit.notes ?? firstNote?.notes ?? "",
    treatmentPlan: visit.treatmentPlan ?? firstNote?.treatmentPlan ?? "",
    workflowStatus: visit.status,
    careStatus: getPatientCareStatus(visit.admissionRequests, visit.admissions),
    paymentMode: effectiveVisitPaymentMode(visit),
    isHmoConverted: visit.isHmoConverted,
    patientPayConsent: visit.patientPayConsentAt
      ? {
          recordedAt: visit.patientPayConsentAt.toISOString(),
          recordedBy: visit.patientPayConsentBy?.name ?? "",
          reason: visit.patientPayConsentReason ?? "",
        }
      : undefined,
    cancellationReason: visit.cancellationReason ?? undefined,
    autoClosedReason: visit.autoClosedReason ?? undefined,
    doctorReviewRequired: visit.doctorReviewRequired,
    authorizationReason: visit.authorizationReason ?? undefined,
    claimHandoffAt: visit.claimHandoffAt?.toISOString(),
    patient: {
      id: visit.patient.patientNumber,
      name: `${visit.patient.firstName} ${visit.patient.lastName}`.trim(),
      dateOfBirth: visit.patient.dateOfBirth?.toISOString().slice(0, 10),
      gender: visit.patient.gender,
      patientType: visit.patient.patientType,
      hmoProvider: visit.patient.hmoProvider?.name ?? visit.patient.hmoProviderLabel ?? undefined,
      phone: visit.patient.phone,
      allergies: visit.patient.allergies,
      medicalHistory: visit.patient.medicalHistory,
    },
    clinicalNotes: visit.clinicalNotes.map((note) => ({
      id: note.id,
      diagnosis: note.diagnosis,
      physicalExamination: note.physicalExamination,
      notes: note.notes,
      treatmentPlan: note.treatmentPlan,
      authoredBy: note.authoredBy.name,
      createdAt: note.createdAt.toISOString(),
    })),
    assignmentChanges: visit.assignmentChanges.map((change) => ({
      id: change.id,
      fromDoctorId: change.fromDoctorId ?? undefined,
      toDoctorId: change.toDoctorId ?? undefined,
      actor: change.actor.name,
      actorCode: change.actor.staffCode,
      reason: change.reason ?? undefined,
      createdAt: change.createdAt.toISOString(),
    })),
    labRequests: visit.labRequests.map((request) => ({
      id: request.requestNumber,
      status: request.status,
      tests: request.items.map((item) => ({
        id: item.id,
        testId: item.labTest.testCode,
        name: item.nameSnapshot,
        authorizationStatus: item.authorizationStatus,
        rejectionResolution: item.rejectionResolution,
        result: item.result?.parameters.length
          ? item.result.parameters.map((parameter) =>
              `${parameter.name}: ${effectiveClinicalValue(parameter.value, parameter.amendments)}`,
            ).join(", ")
          : item.result
            ? effectiveClinicalValue(item.result.value, item.result.amendments)
            : undefined,
      })),
      billId: request.bill?.billNumber,
    })),
  };
}

async function findVisit(tx: PrismaTypes.TransactionClient, visitNumber: string) {
  const visit = await tx.visit.findUnique({ where: { visitNumber }, include: clinicalVisitInclude });
  if (!visit) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
  return visit;
}

function assertAssignedDoctor(actor: AuthenticatedUser, visit: { doctorId: string | null }) {
  if (actor.role === "doctor" && visit.doctorId !== actor.id) {
    throw new ApiError(403, "You are not assigned to this encounter.", "VISIT_NOT_ASSIGNED");
  }
}

function canManageClinicalRecords(actor: AuthenticatedUser) {
  return actor.role === "super_admin" || actor.role === "manager";
}

function bmiInterpretation(bmi: number) {
  if (bmi < 18.5) return "Underweight";
  if (bmi < 25) return "Normal";
  if (bmi < 30) return "Overweight";
  return "Obese";
}

export async function listClinicalQueue(actor: AuthenticatedUser, queue: "vitals" | "doctor") {
  const historySince = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const activeDuty = queue === "doctor" && actor.role === "doctor"
    ? await prisma.doctorDutyShift.findFirst({
        where: {
          doctorId: actor.id,
          checkedOutAt: null,
          status: "on_duty",
          OR: [{ expectedEndAt: null }, { expectedEndAt: { gt: new Date() } }],
        },
        select: { id: true },
      })
    : null;
  const where: PrismaTypes.VisitWhereInput = queue === "vitals"
    ? { status: "awaiting_vitals" }
    : {
        ...(actor.role === "doctor"
          ? {
              OR: [
                {
                  doctorId: actor.id,
                  OR: [
                    { status: { in: ["in_progress", "authorization_denied", "ongoing_treatment"] }, doctorReviewRequired: true },
                    { status: { in: ["completed", "admission_pending", "admitted"] }, checkedInAt: { gte: historySince } },
                    { autoClosedReason: { not: null }, checkedInAt: { gte: historySince } },
                  ],
                },
                ...(activeDuty
                  ? [{ doctorId: null, type: "emergency", status: "in_progress" as const, doctorReviewRequired: true }]
                  : []),
              ],
            }
          : {
              OR: [
                { status: { in: ["in_progress", "authorization_denied", "ongoing_treatment"] }, doctorReviewRequired: true },
                { status: { in: ["completed", "admission_pending", "admitted"] }, checkedInAt: { gte: historySince } },
                { autoClosedReason: { not: null }, checkedInAt: { gte: historySince } },
              ],
            }),
      };
  const visits = await prisma.visit.findMany({
    where,
    include: clinicalVisitInclude,
    orderBy: [{ checkedInAt: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
  if (queue === "vitals" && actor.role === "vitals") {
    return visits.map(toClinicalVisitDto);
  }
  if (queue === "doctor" && actor.role === "doctor") {
    return visits.map(toClinicalVisitDto);
  }
  return visits.map(toClinicalVisitDto);
}

export async function listHmoVisitAuthorizationQueue() {
  const visits = await prisma.visit.findMany({
    where: { status: "awaiting_hmo_authorization" },
    include: clinicalVisitInclude,
    orderBy: [{ checkedInAt: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
  return visits.map(toClinicalVisitDto);
}

export async function recordVisitVitals(
  actor: AuthenticatedUser,
  input: {
    visitNumber: string;
    bloodPressure: string;
    temperature: number;
    heartRate: number;
    respiratoryRate?: number;
    oxygenSaturation?: number;
    weight?: number;
    height?: number;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    bloodPressure: input.bloodPressure.trim(),
    temperature: input.temperature,
    heartRate: input.heartRate,
    respiratoryRate: input.respiratoryRate ?? null,
    oxygenSaturation: input.oxygenSaturation ?? null,
    weight: input.weight ?? null,
    height: input.height ?? null,
  });
  return prisma.$transaction(async (tx) => {
    const visit = await findVisit(tx, input.visitNumber);
    const previous = await tx.vitalObservation.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { visitId: true, requestSignature: true },
    });
    if (previous) {
      if (previous.visitId !== visit.id || previous.requestSignature !== signature) {
        throw new ApiError(409, "This vitals request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return toClinicalVisitDto(visit);
    }
    if (visit.status !== "awaiting_vitals") {
      throw new ApiError(409, "Vitals can only be recorded after the encounter is authorized for service.", "INVALID_VISIT_STATE");
    }

    const hasWeightAndHeight = input.weight !== undefined && input.height !== undefined;
    const bmi = hasWeightAndHeight ? input.weight! / ((input.height! / 100) ** 2) : undefined;
    const transitioned = await tx.visit.updateMany({
      where: { id: visit.id, status: "awaiting_vitals" },
      data: { status: "in_progress", doctorReviewRequired: true },
    });
    if (transitioned.count !== 1) {
      throw new ApiError(409, "Vitals were recorded by another user. Refresh the encounter queue.", "INVALID_VISIT_STATE");
    }
    const observation = await tx.vitalObservation.create({
      data: {
        visitId: visit.id,
        bloodPressure: input.bloodPressure.trim(),
        temperature: new Prisma.Decimal(input.temperature),
        heartRate: input.heartRate,
        respiratoryRate: input.respiratoryRate,
        oxygenSaturation: input.oxygenSaturation === undefined
          ? null
          : new Prisma.Decimal(input.oxygenSaturation),
        weight: input.weight === undefined ? null : new Prisma.Decimal(input.weight),
        height: input.height === undefined ? null : new Prisma.Decimal(input.height),
        bmi: bmi === undefined ? null : new Prisma.Decimal(bmi.toFixed(2)),
        bmiInterpretation: bmi === undefined ? null : bmiInterpretation(bmi),
        recordedById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "clinical.vitals_recorded",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        observationId: observation.id,
        recordedBy: actor.staffCode,
      },
    }, tx);
    return toClinicalVisitDto(await findVisit(tx, visit.visitNumber));
  });
}

export async function assignVisit(
  actor: AuthenticatedUser,
  input: { visitNumber: string; doctorStaffCode: string; reason?: string },
) {
  if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to assign encounters.", "FORBIDDEN");
  }
  return prisma.$transaction(async (tx) => {
    const visit = await findVisit(tx, input.visitNumber);
    if (!["awaiting_vitals", "in_progress"].includes(visit.status)) {
      throw new ApiError(409, "Only active encounters can be assigned.", "INVALID_VISIT_STATE");
    }
    const doctor = await tx.staffUser.findFirst({
      where: { staffCode: input.doctorStaffCode, role: "doctor", status: "active" },
      select: { id: true },
    });
    if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
    if (actor.role === "doctor" && (doctor.id !== actor.id || visit.doctorId !== null)) {
      throw new ApiError(403, "Doctors can only claim unassigned encounters for themselves.", "FORBIDDEN");
    }
    if (visit.doctorId === doctor.id) return toClinicalVisitDto(visit);

    await tx.visitAssignmentChange.create({
      data: {
        visitId: visit.id,
        fromDoctorId: visit.doctorId,
        toDoctorId: doctor.id,
        actorId: actor.id,
        reason: input.reason?.trim() || null,
      },
    });
    const assigned = await tx.visit.updateMany({
      where: { id: visit.id, doctorId: visit.doctorId },
      data: { doctorId: doctor.id },
    });
    if (assigned.count !== 1) {
      throw new ApiError(409, "The encounter assignment changed. Refresh and try again.", "VISIT_ASSIGNMENT_CONFLICT");
    }
    await writeAudit({
      actorId: actor.id,
      action: "clinical.visit_assigned",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        fromDoctorId: visit.doctorId,
        toDoctorId: doctor.id,
        reason: input.reason?.trim() || "",
      },
    }, tx);
    return toClinicalVisitDto(await findVisit(tx, visit.visitNumber));
  });
}

export async function authorizeVisit(
  actor: AuthenticatedUser,
  input: { visitNumber: string; decision: "approve" | "deny"; reason: string; idempotencyKey: string },
) {
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    decision: input.decision,
    reason: input.reason.trim(),
  });
  const visitId = await prisma.$transaction(async (tx) => {
    const visit = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      select: {
        id: true,
        visitNumber: true,
        status: true,
        paymentMode: true,
        authorizationDecisionKey: true,
        authorizationDecisionSignature: true,
        patient: { select: { patientType: true, patientNumber: true } },
      },
    });
    if (!visit) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
    if (visit.authorizationDecisionKey === input.idempotencyKey) {
      if (visit.authorizationDecisionSignature !== signature) {
        throw new ApiError(409, "This authorization key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return visit.id;
    }
    if (visit.status !== "awaiting_hmo_authorization" || visit.patient.patientType !== "hmo") {
      throw new ApiError(409, "This encounter is not awaiting HMO authorization.", "INVALID_VISIT_STATE");
    }
    const now = new Date();
    const updated = await tx.visit.updateMany({
      where: { id: visit.id, status: "awaiting_hmo_authorization" },
      data: {
        status: input.decision === "approve" ? "awaiting_vitals" : "authorization_denied",
        authorizationReviewedById: actor.id,
        authorizationReviewedAt: now,
        authorizationReason: input.reason.trim(),
        authorizationDecisionKey: input.idempotencyKey,
        authorizationDecisionSignature: signature,
        doctorReviewRequired: true,
      },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, "The authorization decision was recorded by another user.", "INVALID_VISIT_STATE");
    }
    await writeAudit({
      actorId: actor.id,
      action: `hmo.visit_authorization_${input.decision === "approve" ? "approved" : "denied"}`,
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        reason: input.reason.trim(),
      },
    }, tx);
    return visit.id;
  });
  return toClinicalVisitDto(await prisma.visit.findUniqueOrThrow({
    where: { id: visitId },
    include: clinicalVisitInclude,
  }));
}

export async function resolveDeniedVisit(
  actor: AuthenticatedUser,
  input: {
    visitNumber: string;
    resolution: "patient_pay" | "cancel";
    reason: string;
    patientConsent: boolean;
    idempotencyKey: string;
  },
) {
  const reason = input.reason.trim();
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    resolution: input.resolution,
    reason,
    patientConsent: input.patientConsent,
  });
  return prisma.$transaction(async (tx) => {
    const initial = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "visits" WHERE "id" = ${initial.id} FOR UPDATE`;
    const visit = await tx.visit.findUniqueOrThrow({
      where: { id: initial.id },
      select: {
        id: true,
        visitNumber: true,
        status: true,
        doctorId: true,
        appointmentId: true,
        patientPayResolutionKey: true,
        patientPayResolutionSignature: true,
        patient: { select: { patientType: true, patientNumber: true } },
      },
    });
    if (actor.role === "doctor" && visit.doctorId !== actor.id) {
      throw new ApiError(403, "You are not assigned to this encounter.", "VISIT_NOT_ASSIGNED");
    }
    if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
      throw new ApiError(403, "You do not have permission to resolve denied encounters.", "FORBIDDEN");
    }
    if (!reason) throw new ApiError(400, "A resolution reason is required.", "RESOLUTION_REASON_REQUIRED");
    if (input.resolution === "patient_pay" && (!input.patientConsent || visit.patient.patientType !== "hmo")) {
      throw new ApiError(400, "Patient-pay conversion requires documented consent from an HMO patient.", "HMO_PATIENT_PAY_CONSENT_REQUIRED");
    }
    if (visit.patientPayResolutionKey === input.idempotencyKey) {
      if (visit.patientPayResolutionSignature !== signature) {
        throw new ApiError(409, "This encounter resolution key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return toClinicalVisitDto(await findVisit(tx, visit.visitNumber));
    }
    if (visit.patientPayResolutionKey) {
      throw new ApiError(409, "This denied encounter has already been resolved.", "VISIT_ALREADY_RESOLVED");
    }
    if (visit.status !== "authorization_denied" || visit.patient.patientType !== "hmo") {
      throw new ApiError(409, "Only HMO encounters with a denied authorization can be resolved.", "INVALID_VISIT_STATE");
    }

    if (input.resolution === "patient_pay") {
      await tx.visit.update({
        where: { id: visit.id },
        data: {
          paymentMode: "cash",
          isHmoConverted: true,
          status: "awaiting_payment",
          patientPayConsentAt: new Date(),
          patientPayConsentById: actor.id,
          patientPayConsentReason: reason,
          patientPayResolutionKey: input.idempotencyKey,
          patientPayResolutionSignature: signature,
        },
      });
      await createConsultationBillForVisit(tx, visit.id, actor.id);
    } else {
      await tx.visit.update({
        where: { id: visit.id },
        data: {
          status: "cancelled",
          cancellationReason: reason,
          patientPayResolutionKey: input.idempotencyKey,
          patientPayResolutionSignature: signature,
        },
      });
      if (visit.appointmentId) {
        await tx.appointment.updateMany({
          where: { id: visit.appointmentId, status: "checked_in" },
          data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: reason },
        });
      }
    }

    await writeAudit({
      actorId: actor.id,
      action: input.resolution === "patient_pay" ? "hmo.visit_converted_to_patient_pay" : "hmo.denied_visit_cancelled",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        reason,
        itemsAffected: input.resolution === "patient_pay" ? ["consultation", "visit_session"] : ["visit_session"],
        patientConsent: input.resolution === "patient_pay",
      },
    }, tx);
    return toClinicalVisitDto(await findVisit(tx, visit.visitNumber));
  });
}

export async function reopenVisitAuthorization(
  actor: AuthenticatedUser,
  input: { visitNumber: string; reason: string; idempotencyKey: string },
) {
  const signature = JSON.stringify({ visitNumber: input.visitNumber, reason: input.reason.trim() });
  return prisma.$transaction(async (tx) => {
    const visit = await findVisit(tx, input.visitNumber);
    assertAssignedDoctor(actor, visit);
    if (actor.role !== "doctor" && !canManageClinicalRecords(actor)) {
      throw new ApiError(403, "You do not have permission to request HMO authorization.", "FORBIDDEN");
    }
    if (visit.authorizationRequestKey === input.idempotencyKey) {
      if (visit.authorizationRequestSignature !== signature) {
        throw new ApiError(409, "This authorization request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return toClinicalVisitDto(visit);
    }
    if (visit.status !== "authorization_denied" || visit.patient.patientType !== "hmo") {
      throw new ApiError(409, "Only HMO encounters with a denied authorization can be resubmitted.", "INVALID_VISIT_STATE");
    }
    const reopened = await tx.visit.updateMany({
      where: { id: visit.id, status: "authorization_denied" },
      data: {
        status: "awaiting_hmo_authorization",
        authorizationReviewedById: null,
        authorizationReviewedAt: null,
        authorizationReason: input.reason.trim(),
        authorizationRequestKey: input.idempotencyKey,
        authorizationRequestSignature: signature,
        doctorReviewRequired: true,
      },
    });
    if (reopened.count !== 1) {
      throw new ApiError(409, "The encounter authorization state changed. Refresh and try again.", "INVALID_VISIT_STATE");
    }
    await writeAudit({
      actorId: actor.id,
      action: "hmo.visit_authorization_resubmitted",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        reason: input.reason.trim(),
      },
    }, tx);
    return toClinicalVisitDto(await findVisit(tx, visit.visitNumber));
  });
}

export async function saveVisitConsultation(
  actor: AuthenticatedUser,
  input: {
    visitNumber: string;
    diagnosis: string;
    physicalExamination: string;
    notes: string;
    treatmentPlan: string;
    prescriptions: { medication: string; instructions: string }[];
    labTestIds: string[];
    action: "send_to_lab" | "send_to_pharmacy" | "complete";
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    diagnosis: input.diagnosis.trim(),
    physicalExamination: input.physicalExamination.trim(),
    notes: input.notes.trim(),
    treatmentPlan: input.treatmentPlan.trim(),
    prescriptions: input.prescriptions.map((item) => ({
      medication: item.medication.trim(),
      instructions: item.instructions.trim(),
    })),
    labTestIds: [...input.labTestIds].sort(),
    action: input.action,
  });

  const visitId = await prisma.$transaction(async (tx) => {
    const previous = await tx.visitClinicalNote.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { visitId: true, requestSignature: true },
    });
    if (previous) {
      if (previous.visitId !== (await tx.visit.findUnique({
        where: { visitNumber: input.visitNumber },
        select: { id: true },
      }))?.id || previous.requestSignature !== signature) {
        throw new ApiError(409, "This consultation request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return previous.visitId;
    }

    const visit = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      select: {
        id: true,
        visitNumber: true,
        appointmentId: true,
        status: true,
        updatedAt: true,
        doctorId: true,
        paymentMode: true,
        claimHandoffAt: true,
        patient: { select: { patientType: true, patientNumber: true } },
        labRequests: {
          select: {
            status: true,
            items: { select: { authorizationStatus: true, rejectionResolution: true } },
          },
        },
        prescriptions: {
          where: { status: "active" },
          select: { medicationOrders: { select: { status: true } } },
        },
      },
    });
    if (!visit) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
    assertAssignedDoctor(actor, visit);
    if (actor.role !== "doctor" && !canManageClinicalRecords(actor)) {
      throw new ApiError(403, "You do not have permission to update this encounter.", "FORBIDDEN");
    }
    if (visit.status !== "in_progress") {
      throw new ApiError(409, "The encounter is not open for consultation.", "INVALID_VISIT_STATE");
    }
    if (input.action === "send_to_lab" && input.labTestIds.length === 0) {
      throw new ApiError(400, "Select at least one laboratory test.", "LAB_TESTS_REQUIRED");
    }
    if (input.action !== "send_to_lab" && input.labTestIds.length > 0) {
      throw new ApiError(400, "Laboratory tests can only be submitted with the send-to-lab action.", "INVALID_LAB_ACTION");
    }
    const prescriptionItems = input.prescriptions
      .map((item) => ({ medication: item.medication.trim(), instructions: item.instructions.trim() }))
      .filter((item) => item.medication);
    if (input.action === "send_to_lab" && prescriptionItems.length > 0) {
      throw new ApiError(400, "Prescriptions must be sent to Pharmacy separately from laboratory tests.", "INVALID_CONSULTATION_HANDOFF");
    }
    if (input.action === "send_to_pharmacy" && prescriptionItems.length === 0) {
      throw new ApiError(400, "Add at least one prescription before sending the encounter to Pharmacy.", "PRESCRIPTIONS_REQUIRED");
    }
    if (input.action === "complete" && prescriptionItems.length > 0) {
      throw new ApiError(400, "Send prescriptions to Pharmacy before completing the encounter.", "PHARMACY_HANDOFF_REQUIRED");
    }
    if (input.action === "complete") {
      const blockingRequest = visit.labRequests.find((request) =>
        ["awaiting_payment", "awaiting_authorization", "authorized", "in_progress"].includes(request.status) ||
        (request.status === "authorization_denied" && request.items.some((item) =>
          item.authorizationStatus === "rejected" && item.rejectionResolution === "unresolved",
        )),
      );
      if (blockingRequest) {
        throw new ApiError(409, "Resolve all pending laboratory work before completing the encounter.", "LAB_WORK_PENDING");
      }
      const blockingPrescription = visit.prescriptions.some((prescription) =>
        !prescription.medicationOrders.some((order) =>
          ["authorized", "in_progress", "partially_fulfilled", "completed"].includes(order.status),
        ),
      );
      if (blockingPrescription) {
        throw new ApiError(409, "Resolve all pharmacy bills and prescriptions before completing the encounter.", "PHARMACY_WORK_PENDING");
      }
    }

    const note = await tx.visitClinicalNote.create({
      data: {
        visitId: visit.id,
        diagnosis: input.diagnosis.trim(),
        physicalExamination: input.physicalExamination.trim(),
        notes: input.notes.trim(),
        treatmentPlan: input.treatmentPlan.trim(),
        authoredById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    const visitUpdated = await tx.visit.updateMany({
      where: { id: visit.id, status: "in_progress", updatedAt: visit.updatedAt },
      data: {
        diagnosis: input.diagnosis.trim(),
        physicalExamination: input.physicalExamination.trim(),
        notes: input.notes.trim(),
        treatmentPlan: input.treatmentPlan.trim(),
        doctorReviewRequired: false,
        ...(input.action === "complete"
          ? {
              status: "completed" as const,
              completedAt: new Date(),
              ...(effectiveVisitPaymentMode({ paymentMode: visit.paymentMode, patient: visit.patient }) === "hmo" && visit.claimHandoffAt === null
                ? { claimHandoffAt: new Date() }
                : {}),
            }
          : {}),
      },
    });
    if (visitUpdated.count !== 1) {
      throw new ApiError(409, "The encounter changed while the consultation was being saved. Refresh and try again.", "VISIT_CHANGED");
    }

    if (prescriptionItems.length) {
      await tx.visitPrescription.create({
        data: {
          visitId: visit.id,
          authoredById: actor.id,
          items: { create: prescriptionItems },
        },
      });
    }

    if (input.action === "send_to_lab") {
      await createLabRequestInTransaction(tx, {
        patientNumber: visit.patient.patientNumber,
        visitNumber: visit.visitNumber,
        testIds: input.labTestIds,
        actorId: actor.id,
        idempotencyKey: `consultation:${input.idempotencyKey}`,
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: `clinical.consultation_${input.action === "send_to_lab" ? "sent_to_lab" : input.action === "send_to_pharmacy" ? "sent_to_pharmacy" : "completed"}`,
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        clinicalNoteId: note.id,
        labTestIds: input.labTestIds,
      },
    }, tx);
    if (input.action === "complete" && visit.appointmentId) {
      await tx.appointment.updateMany({
        where: { id: visit.appointmentId, status: "checked_in" },
        data: { status: "completed" },
      });
    }
    if (input.action === "complete" && effectiveVisitPaymentMode({ paymentMode: visit.paymentMode, patient: visit.patient }) === "hmo" && !visit.claimHandoffAt) {
      await writeAudit({
        actorId: actor.id,
        action: "hmo.claim_handoff_queued_for_phase_6",
        entityType: "visit",
        entityId: visit.id,
        metadata: { visitNumber: visit.visitNumber, patientNumber: visit.patient.patientNumber },
      }, tx);
    }
    return visit.id;
  });
  return toClinicalVisitDto(await prisma.visit.findUniqueOrThrow({
    where: { id: visitId },
    include: clinicalVisitInclude,
  }));
}
