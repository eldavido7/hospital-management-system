import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { money, nextBillNumber, payBillInTransaction } from "@/lib/server/billing";
import {
  consumeInpatientTreatmentReservations,
  releaseReservations,
  reserveInpatientTreatment,
} from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";
import { createMedicationOrder } from "@/lib/server/pharmacy";
import { createAndSubmitHmoClaim } from "@/lib/server/hmo";
import { newVisitNumber } from "@/lib/server/appointments";
import { calculateInpatientBedCharges } from "@/lib/server/inpatient-bed-charges";

type DbWriter = PrismaTypes.TransactionClient;

function accountTransactionNumber() {
  return `ACCT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
}

const admissionInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      gender: true,
      patientType: true,
      allergies: true,
      hmoProvider: { select: { name: true } },
    },
  },
  bed: { include: { ward: true } },
  doctor: { select: { name: true, staffCode: true } },
  admittedBy: { select: { name: true, staffCode: true } },
  dischargedBy: { select: { name: true, staffCode: true } },
  dischargeInitiatedBy: { select: { id: true, name: true, staffCode: true } },
  dischargeAuthorizedBy: { select: { id: true, name: true, staffCode: true } },
  visit: { select: { id: true, visitNumber: true } },
  bill: {
    select: {
      billNumber: true,
      status: true,
      subtotal: true,
      discountAmount: true,
      total: true,
      items: {
        orderBy: { createdAt: "asc" as const },
        select: {
          id: true,
          description: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          sourceDepartment: true,
          sourceId: true,
          status: true,
          hmoCoverageMode: true,
          hmoCoveredAmount: true,
          patientShareAmount: true,
        },
      },
      payments: { select: { amount: true, method: true, paidAt: true } },
    },
  },
  observations: {
    orderBy: { recordedAt: "desc" as const },
    include: { nurse: { select: { name: true, staffCode: true } } },
  },
  treatmentOrders: {
    orderBy: { orderedAt: "desc" as const },
    include: {
      orderedBy: { select: { name: true, staffCode: true } },
      product: { select: { code: true, name: true, form: true } },
      consumables: {
        include: {
          product: { select: { code: true, name: true, form: true } },
          administrations: {
            orderBy: { administeredAt: "asc" as const },
            include: { administeredBy: { select: { name: true, staffCode: true } } },
          },
        },
      },
      administrations: {
        orderBy: { administeredAt: "asc" as const },
        include: { administeredBy: { select: { name: true, staffCode: true } } },
      },
    },
  },
  transfers: {
    orderBy: { transferredAt: "desc" as const },
    include: {
      fromBed: { include: { ward: true } },
      toBed: { include: { ward: true } },
      actor: { select: { name: true, staffCode: true } },
    },
  },
  wardNotes: {
    orderBy: { recordedAt: "desc" as const },
    include: { author: { select: { name: true, staffCode: true, role: true } } },
  },
  admissionRequest: {
    select: {
      requestNumber: true,
      status: true,
      urgency: true,
      provisionalDiagnosis: true,
      clinicalNotes: true,
      recommendedWardType: true,
      hmoPreAuthCode: true,
      hmoApprovedTier: true,
      hmoApprovedDays: true,
    },
  },
} satisfies PrismaTypes.AdmissionInclude;

type AdmissionRecord = PrismaTypes.AdmissionGetPayload<{ include: typeof admissionInclude }>;

function ageAt(dateOfBirth: Date) {
  const today = new Date();
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDifference = today.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDifference < 0 || (monthDifference === 0 && today.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

function admissionDto(admission: AdmissionRecord) {
  const previewEnd = admission.dischargeInitiatedAt ?? new Date();
  const previewSegments = bedSegments(admission, previewEnd);
  const bedPreview = calculateInpatientBedCharges(previewSegments, previewEnd);
  return {
    id: admission.admissionNumber,
    patientId: admission.patient.patientNumber,
    patientName: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
    age: ageAt(admission.patient.dateOfBirth),
    gender: admission.patient.gender,
    patientType: admission.patient.patientType,
    allergies: Array.isArray(admission.patient.allergies)
      ? admission.patient.allergies.filter((value): value is string => typeof value === "string")
      : [],
    visitNumber: admission.visit?.visitNumber,
    hmoProvider: admission.patient.hmoProvider?.name,
    status: admission.status,
    paymentMode: admission.paymentMode ?? admission.patient.patientType,
    isHmoConverted: admission.isHmoConverted,
    depositAmount: Number(admission.depositAmount),
    depositApplied: Number(admission.depositApplied),
    balancePaid: Number(admission.balancePaid),
    netBalanceDue: Number(admission.netBalanceDue),
    hmoPreAuthCode: admission.hmoPreAuthCode ?? undefined,
    hmoApprovedTier: admission.hmoApprovedTier ?? undefined,
    hmoApprovedDays: admission.hmoApprovedDays ?? undefined,
    hmoOverrunFlag: admission.hmoOverrunFlag,
    hmoOverrunReason: admission.hmoOverrunReason ?? undefined,
    emergencyBypassReason: admission.emergencyBypassReason ?? undefined,
    diagnosis: admission.diagnosis,
    admissionNotes: admission.admissionNotes,
    dischargeSummary: admission.dischargeSummary ?? undefined,
    dischargeDisposition: admission.dischargeDisposition,
    dispositionNotes: admission.dispositionNotes,
    finalDiagnosis: admission.finalDiagnosis,
    dischargeInitiatedAt: admission.dischargeInitiatedAt?.toISOString(),
    dischargeInitiatedById: admission.dischargeInitiatedById ?? undefined,
    dischargeInitiatedBy: admission.dischargeInitiatedBy?.name,
    dischargeAuthorizedById: admission.dischargeAuthorizedById ?? undefined,
    dischargeAuthorizedBy: admission.dischargeAuthorizedBy?.name,
    dischargeAuthorizationNote: admission.dischargeAuthorizationNote ?? undefined,
    dischargeOrderSource: admission.dischargeOrderSource ?? undefined,
    dischargeDoctorAcknowledgedAt: admission.dischargeDoctorAcknowledgedAt?.toISOString(),
    admittedAt: admission.admittedAt.toISOString(),
    dischargedAt: admission.dischargedAt?.toISOString(),
    doctor: admission.doctor.name,
    doctorId: admission.doctor.staffCode,
    admittedBy: admission.admittedBy.name,
    dischargedBy: admission.dischargedBy?.name,
    bed: {
      id: admission.bed.id,
      number: admission.bed.bedNumber,
      type: admission.bed.type,
      dailyRate: Number(admission.bed.dailyRate),
      depositAmount: Number(admission.bed.ward.depositAmount),
      status: admission.bed.status,
      wardId: admission.bed.wardId,
      wardName: admission.bed.ward.name,
      wardCode: admission.bed.ward.code,
      wardTier: admission.bed.ward.tier,
    },
    billNumber: admission.bill?.billNumber,
    billStatus: admission.bill?.status,
    billSubtotal: admission.bill ? Number(admission.bill.subtotal) : undefined,
    billTotal: admission.bill ? Number(admission.bill.total) : undefined,
    billItems: admission.bill?.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      lineTotal: Number(item.lineTotal),
      sourceDepartment: item.sourceDepartment ?? undefined,
      sourceId: item.sourceId ?? undefined,
      status: item.status,
    })) ?? [],
    billPayments: admission.bill?.payments.map((payment) => ({
      amount: Number(payment.amount),
      method: payment.method,
      paidAt: payment.paidAt.toISOString(),
    })) ?? [],
    bedChargePreview: bedPreview.charges.map((line) => ({
      bedNumber: line.segment.bedNumber,
      wardName: line.segment.wardName,
      start: line.segment.start.toISOString(),
      end: line.segment.end.toISOString(),
      days: line.days,
      dailyRate: Number(line.segment.dailyRate),
      amount: Number(line.amount),
    })),
    runningBreakdown: {
      bedCharges: bedPreview.charges.reduce((sum, line) => sum.add(line.amount), new Prisma.Decimal(0)).toNumber(),
      bedHmoCoveredAmount: (() => {
        if (admission.paymentMode !== "hmo") return 0;
        let remaining = admission.hmoApprovedDays ?? 0;
        return bedPreview.charges.reduce((sum, line) => {
          const covered = Math.min(Math.max(0, remaining), line.days);
          remaining -= covered;
          return sum.add(line.segment.dailyRate.mul(covered));
        }, new Prisma.Decimal(0)).toNumber();
      })(),
      bedOverstayAmount: (() => {
        if (admission.paymentMode !== "hmo") return 0;
        let remaining = admission.hmoApprovedDays ?? 0;
        return bedPreview.charges.reduce((sum, line) => {
          const covered = Math.min(Math.max(0, remaining), line.days);
          remaining -= covered;
          return sum.add(line.amount.sub(line.segment.dailyRate.mul(covered)));
        }, new Prisma.Decimal(0)).toNumber();
      })(),
      laboratory: (admission.bill?.items ?? []).filter((item) => item.sourceDepartment === "laboratory").reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)).toNumber(),
      pharmacy: (admission.bill?.items ?? []).filter((item) => item.sourceDepartment === "pharmacy").reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)).toNumber(),
      wardMedications: (admission.bill?.items ?? []).filter((item) => item.sourceDepartment === "inpatient" && !item.sourceId?.startsWith(`${admission.id}:bed:`) && item.sourceId !== admission.id).reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)).toNumber(),
      injections: (admission.bill?.items ?? []).filter((item) => item.sourceDepartment === "injection_room").reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)).toNumber(),
      consumables: (admission.bill?.items ?? []).filter((item) => item.description.toLowerCase().includes("consumable") || item.description.toLowerCase().includes("syringe") || item.description.toLowerCase().includes("cannula") || item.description.toLowerCase().includes("water for injection")).reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)).toNumber(),
      deposits: Number(admission.depositAmount),
      payments: (admission.bill?.payments ?? []).reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)).toNumber(),
      hmoCoveredAmount: (() => {
        if (admission.paymentMode !== "hmo") return 0;
        return (admission.bill?.items ?? []).filter((item) => item.status === "active").reduce((sum, item) => {
          if (item.hmoCoverageMode || item.hmoCoveredAmount.gt(0) || item.patientShareAmount.gt(0)) {
            return sum.add(item.hmoCoveredAmount);
          }
          const isBedLine = item.sourceDepartment === "inpatient" &&
            (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`));
          return isBedLine ? sum : sum;
        }, new Prisma.Decimal(0)).toNumber();
      })(),
      patientShareAmount: (() => {
        if (admission.paymentMode !== "hmo") return Number(admission.netBalanceDue);
        return (admission.bill?.items ?? []).filter((item) => item.status === "active").reduce((sum, item) => {
          if (item.hmoCoverageMode || item.hmoCoveredAmount.gt(0) || item.patientShareAmount.gt(0)) {
            return sum.add(item.patientShareAmount);
          }
          const isBedLine = item.sourceDepartment === "inpatient" &&
            (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`));
          return isBedLine ? sum : sum.add(item.lineTotal);
        }, new Prisma.Decimal(0)).toNumber();
      })(),
    },
    observations: admission.observations.map((observation) => ({
      id: observation.id,
      temperature: observation.temperature ? Number(observation.temperature) : undefined,
      bloodPressure: observation.bloodPressure,
      pulseRate: observation.pulseRate ?? undefined,
      respiratoryRate: observation.respiratoryRate ?? undefined,
      oxygenSaturation: observation.oxygenSaturation ? Number(observation.oxygenSaturation) : undefined,
      weight: observation.weight ? Number(observation.weight) : undefined,
      height: observation.height ? Number(observation.height) : undefined,
      bmi: observation.bmi ? Number(observation.bmi) : undefined,
      bmiInterpretation: observation.bmiInterpretation,
      remarks: observation.remarks,
      nurse: observation.nurse.name,
      recordedAt: observation.recordedAt.toISOString(),
    })),
    treatmentOrders: admission.treatmentOrders.map((order) => ({
      id: order.orderNumber,
      internalId: order.id,
      description: order.description,
      medicationType: order.medicationType,
      route: order.route,
      dosage: order.dosage,
      duration: order.duration,
      frequency: order.frequency,
      instructions: order.instructions,
      productCode: order.product?.code,
      productName: order.product?.name,
      bundleRole: order.bundleRole || undefined,
      quantity: Number(order.quantity),
      unitPrice: Number(order.unitPrice),
      lineTotal: Number(order.lineTotal),
      status: order.status,
      orderedBy: order.orderedBy.name,
      orderedAt: order.orderedAt.toISOString(),
      administrations: order.administrations.map((entry) => ({
        id: entry.id,
        quantity: Number(entry.quantity),
        dose: entry.dose,
        route: entry.route,
        site: entry.site,
        notes: entry.notes,
        outcome: entry.outcome,
        outcomeReason: entry.outcomeReason,
        administeredBy: entry.administeredBy.name,
        administeredAt: entry.administeredAt.toISOString(),
      })),
      consumables: order.consumables.map((consumable) => ({
        id: consumable.orderNumber,
        internalId: consumable.id,
        description: consumable.description,
        productCode: consumable.product?.code,
        productName: consumable.product?.name,
        quantity: Number(consumable.quantity),
        unitPrice: Number(consumable.unitPrice),
        lineTotal: Number(consumable.lineTotal),
        status: consumable.status,
        bundleRole: consumable.bundleRole || undefined,
        administrations: consumable.administrations.map((entry) => ({
          id: entry.id,
          quantity: Number(entry.quantity),
          dose: entry.dose,
          route: entry.route,
          site: entry.site,
          notes: entry.notes,
          administeredBy: entry.administeredBy.name,
          administeredAt: entry.administeredAt.toISOString(),
        })),
      })),
    })),
    wardNotes: admission.wardNotes.map((note) => ({
      id: note.id,
      category: note.category,
      note: note.note,
      author: note.author.name,
      authorRole: note.authorRole,
      recordedAt: note.recordedAt.toISOString(),
    })),
    admissionRequest: admission.admissionRequest
      ? {
          requestNumber: admission.admissionRequest.requestNumber,
          status: admission.admissionRequest.status,
          urgency: admission.admissionRequest.urgency,
          provisionalDiagnosis: admission.admissionRequest.provisionalDiagnosis,
          clinicalNotes: admission.admissionRequest.clinicalNotes,
          recommendedWardType: admission.admissionRequest.recommendedWardType,
          hmoPreAuthCode: admission.admissionRequest.hmoPreAuthCode ?? undefined,
          hmoApprovedTier: admission.admissionRequest.hmoApprovedTier ?? undefined,
          hmoApprovedDays: admission.admissionRequest.hmoApprovedDays ?? undefined,
        }
      : undefined,
    transfers: admission.transfers.map((transfer) => ({
      id: transfer.id,
      from: `${transfer.fromBed.ward.name} ${transfer.fromBed.bedNumber}`,
      fromDailyRate: Number(transfer.fromBed.dailyRate),
      to: `${transfer.toBed.ward.name} ${transfer.toBed.bedNumber}`,
      toDailyRate: Number(transfer.toBed.dailyRate),
      reason: transfer.reason,
      actor: transfer.actor.name,
      transferredAt: transfer.transferredAt.toISOString(),
    })),
  };
}

export async function listInpatientSummary() {
  const [wards, beds, admissions, admissionRequests] = await Promise.all([
    prisma.ward.findMany({
      where: { active: true },
      include: { beds: { orderBy: [{ bedNumber: "asc" }] } },
      orderBy: [{ name: "asc" }],
    }),
    prisma.bed.findMany({
      include: { ward: true },
      orderBy: [{ ward: { name: "asc" } }, { bedNumber: "asc" }],
    }),
    prisma.admission.findMany({
      include: admissionInclude,
      orderBy: [{ admittedAt: "desc" }],
      take: 500,
    }),
    prisma.admissionRequest.findMany({
      where: { status: { in: ["pending_admission", "hmo_pending"] } },
      include: {
        patient: { select: { patientNumber: true, firstName: true, lastName: true, patientType: true } },
        visit: { select: { visitNumber: true } },
        recommendedWard: { select: { id: true, name: true, code: true } },
        requestedBy: { select: { name: true, staffCode: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    }),
  ]);
  const maintenanceEvents = await prisma.auditEvent.findMany({
    where: {
      action: "inpatient.bed_set_maintenance",
      entityType: "bed",
      entityId: { in: beds.map((bed) => bed.id) },
    },
    orderBy: { createdAt: "desc" },
    distinct: ["entityId"],
    select: { entityId: true, metadata: true },
  });
  const maintenanceReasons = new Map<string, string>();
  for (const event of maintenanceEvents) {
    if (!event.entityId || typeof event.metadata !== "object" || event.metadata === null || Array.isArray(event.metadata)) {
      continue;
    }
    const reason = event.metadata.reason;
    if (typeof reason === "string") maintenanceReasons.set(event.entityId, reason);
  }
  const occupied = beds.filter((bed) => bed.status === "occupied").length;
  return {
    wards: wards.map((ward) => ({
      id: ward.id,
      name: ward.name,
      code: ward.code,
      location: ward.location,
      tier: ward.tier,
      depositAmount: Number(ward.depositAmount),
      beds: ward.beds.map((bed) => ({
        id: bed.id,
        number: bed.bedNumber,
        type: bed.type,
        dailyRate: Number(bed.dailyRate),
        depositAmount: Number(ward.depositAmount),
        status: bed.status,
        maintenanceReason: maintenanceReasons.get(bed.id),
      })),
    })),
    beds: beds.map((bed) => ({
      id: bed.id,
      number: bed.bedNumber,
      type: bed.type,
      dailyRate: Number(bed.dailyRate),
      depositAmount: Number(bed.ward.depositAmount),
      status: bed.status,
      wardId: bed.wardId,
      wardName: bed.ward.name,
      wardCode: bed.ward.code,
      wardTier: bed.ward.tier,
      maintenanceReason: maintenanceReasons.get(bed.id),
    })),
    admissions: admissions.map(admissionDto),
    admissionRequests: admissionRequests.map((request) => ({
      id: request.requestNumber,
      patientId: request.patient.patientNumber,
      patientName: `${request.patient.firstName} ${request.patient.lastName}`.trim(),
      patientType: request.patient.patientType,
      visitNumber: request.visit?.visitNumber,
      requestedBy: request.requestedBy.name,
      recommendedWardId: request.recommendedWard?.id,
      recommendedWardName: request.recommendedWard?.name,
      recommendedWardType: request.recommendedWardType,
      provisionalDiagnosis: request.provisionalDiagnosis,
      clinicalNotes: request.clinicalNotes,
      urgency: request.urgency,
      status: request.status,
      hmoPreAuthCode: request.hmoPreAuthCode ?? undefined,
      hmoApprovedTier: request.hmoApprovedTier ?? undefined,
      hmoApprovedDays: request.hmoApprovedDays ?? undefined,
      hmoDecisionReason: request.hmoDecisionReason ?? undefined,
      createdAt: request.createdAt.toISOString(),
    })),
    stats: {
      totalBeds: beds.length,
      occupiedBeds: occupied,
      availableBeds: beds.filter((bed) => bed.status === "available").length,
      occupancyRate: beds.length ? (occupied / beds.length) * 100 : 0,
    },
  };
}

export async function admitInpatient(
  actor: AuthenticatedUser,
  input: {
    patientNumber: string;
    bedId: string;
    doctorStaffCode: string;
    visitNumber?: string;
    diagnosis: string;
    notes?: string;
    depositAmount?: number;
    emergencyBypassReason?: string;
    hmoPreAuthCode?: string;
    hmoApprovedTier?: string;
    hmoApprovedDays?: number;
    patientPayConsent?: boolean;
    patientPayConsentReason?: string;
    requestNumber?: string;
    idempotencyKey: string;
  },
) {
  if (actor.role === "registration" && money(input.depositAmount ?? 0).gt(0)) {
    throw new ApiError(403, "Admission deposits must be collected at Cash Point.", "ADMISSION_DEPOSIT_RESTRICTED");
  }
  if (input.emergencyBypassReason?.trim() && !["manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Emergency HMO bypass is restricted to manager or super-admin.", "EMERGENCY_BYPASS_RESTRICTED");
  }
  const signature = JSON.stringify({
    patientNumber: input.patientNumber,
    bedId: input.bedId,
    doctorStaffCode: input.doctorStaffCode,
    visitNumber: input.visitNumber ?? "",
    diagnosis: input.diagnosis.trim(),
    notes: input.notes?.trim() ?? "",
    depositAmount: input.depositAmount ?? 0,
    emergencyBypassReason: input.emergencyBypassReason?.trim() ?? "",
    patientPayConsent: input.patientPayConsent ?? false,
    patientPayConsentReason: input.patientPayConsentReason?.trim() ?? "",
    requestNumber: input.requestNumber ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.admission.findFirst({
      where: { idempotencyKey: input.idempotencyKey },
      include: admissionInclude,
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This admission key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return admissionDto(previous);
    }
    const patient = await tx.patient.findFirst({
      where: { patientNumber: input.patientNumber, archivedAt: null },
    });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${patient.id} FOR UPDATE`;
    const activeAdmission = await tx.admission.findFirst({
      where: { patientId: patient.id, status: { in: ["admitted", "discharge_initiated"] } },
      select: { admissionNumber: true },
    });
    if (activeAdmission) {
      throw new ApiError(409, `Patient already has active admission ${activeAdmission.admissionNumber}.`, "PATIENT_ALREADY_ADMITTED");
    }
    const admissionRequest = input.requestNumber
      ? await tx.admissionRequest.findUnique({
          where: { requestNumber: input.requestNumber },
          select: {
            id: true,
            patientId: true,
            visitId: true,
            status: true,
            hmoPreAuthCode: true,
            hmoApprovedTier: true,
            hmoApprovedDays: true,
          },
        })
      : null;
    if (input.requestNumber && (!admissionRequest || admissionRequest.patientId !== patient.id || admissionRequest.status !== "pending_admission")) {
      throw new ApiError(409, "This admission request is no longer awaiting bed assignment.", "INVALID_ADMISSION_REQUEST_STATE");
    }
    if (!input.requestNumber) {
      const pendingRequest = await tx.admissionRequest.findFirst({ where: { patientId: patient.id, status: { in: ["pending_admission", "hmo_pending"] } }, select: { requestNumber: true } });
      if (pendingRequest) throw new ApiError(409, "Patient already has a pending admission request.", "PENDING_ADMISSION_EXISTS");
    }
    const doctor = await tx.staffUser.findFirst({
      where: { staffCode: input.doctorStaffCode, role: "doctor", status: "active" },
    });
    if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${input.bedId} FOR UPDATE`;
    const bed = await tx.bed.findUnique({ where: { id: input.bedId }, include: { ward: true } });
    if (!bed) throw new ApiError(404, "Bed not found.", "BED_NOT_FOUND");
    if (bed.status !== "available") throw new ApiError(409, "The selected bed is no longer available.", "BED_NOT_AVAILABLE");
    const visitNumber = input.visitNumber;
    let visit = visitNumber
      ? await tx.visit.findUnique({ where: { visitNumber } })
      : admissionRequest?.visitId
        ? await tx.visit.findUnique({ where: { id: admissionRequest.visitId } })
      : null;
    if ((visitNumber || admissionRequest?.visitId) && (!visit || visit.patientId !== patient.id)) {
      throw new ApiError(400, "Select a visit belonging to this patient.", "INVALID_VISIT");
    }
    if (admissionRequest?.visitId && visit && admissionRequest.visitId !== visit.id) {
      throw new ApiError(409, "Use the encounter linked to this admission request.", "ADMISSION_REQUEST_VISIT_MISMATCH");
    }
    const isHmoConverted = patient.patientType === "hmo" && input.patientPayConsent === true;
    if (isHmoConverted && !input.patientPayConsentReason?.trim()) {
      throw new ApiError(400, "Patient-pay conversion requires a consent reason.", "PATIENT_PAY_CONSENT_REQUIRED");
    }
    const paymentMode = isHmoConverted ? "cash" : patient.patientType;
    if (visit && visit.paymentMode !== paymentMode) {
      visit = await tx.visit.update({
        where: { id: visit.id },
        data: {
          paymentMode,
          isHmoConverted,
          patientPayConsentAt: isHmoConverted ? new Date() : null,
          patientPayConsentById: isHmoConverted ? actor.id : null,
          patientPayConsentReason: isHmoConverted ? input.patientPayConsentReason?.trim() : null,
        },
      });
    }
    if (!visit) {
      visit = await tx.visit.create({
        data: {
          visitNumber: newVisitNumber(),
          patientId: patient.id,
          paymentMode,
          status: "ongoing_treatment",
          doctorId: doctor.id,
          type: "inpatient",
          presentingComplaints: input.diagnosis.trim(),
          notes: input.notes?.trim() || undefined,
        },
      });
    }
    const depositAmount = money(input.depositAmount ?? 0);
    if (depositAmount.lt(0)) throw new ApiError(400, "Deposit amount cannot be negative.", "INVALID_DEPOSIT");
    if (patient.patientType === "hmo" && !isHmoConverted) {
      const verifiedPreAuth =
        admissionRequest?.status === "pending_admission" &&
        Boolean(admissionRequest.hmoPreAuthCode?.trim()) &&
        Boolean(admissionRequest.hmoApprovedTier?.trim()) &&
        Number(admissionRequest.hmoApprovedDays) > 0;
      const auditedEmergencyBypass =
        ["manager", "super_admin"].includes(actor.role) &&
        Boolean(input.emergencyBypassReason?.trim());
      if (!verifiedPreAuth && !auditedEmergencyBypass) {
        throw new ApiError(
          409,
          "HMO pre-authorization from HMO Desk is required before admitting this patient.",
          "HMO_PREAUTH_REQUIRED",
        );
      }
    }
    if (depositAmount.isZero() && input.emergencyBypassReason?.trim()) {
      // The reason is recorded on the admission below; no deposit is required for an emergency bypass.
    } else if (depositAmount.isZero() && bed.ward.depositAmount.gt(0)) {
      throw new ApiError(400, `A deposit of ${bed.ward.depositAmount.toString()} is required for this ward.`, "ADMISSION_DEPOSIT_REQUIRED");
    }
    const bedUpdate = await tx.bed.updateMany({
      where: { id: bed.id, status: "available" },
      data: { status: "occupied" },
    });
    if (bedUpdate.count !== 1) throw new ApiError(409, "The bed changed during admission. Refresh and retry.", "BED_CONFLICT");

    const admissionNumber = `ADM-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const admission = await tx.admission.create({
      data: {
        admissionNumber,
        patientId: patient.id,
        visitId: visit?.id,
        bedId: bed.id,
        doctorId: doctor.id,
        admittedById: actor.id,
        status: "admitted",
        paymentMode,
        isHmoConverted,
        depositAmount,
        depositApplied: depositAmount,
        bedDailyRateSnapshot: bed.dailyRate,
        hmoPreAuthCode: patient.patientType === "hmo" && !isHmoConverted ? admissionRequest?.hmoPreAuthCode?.trim() : null,
        hmoApprovedTier: patient.patientType === "hmo" && !isHmoConverted ? admissionRequest?.hmoApprovedTier?.trim() : null,
        hmoApprovedDays: patient.patientType === "hmo" && !isHmoConverted ? admissionRequest?.hmoApprovedDays ?? null : null,
        hmoAuthorizedAt: patient.patientType === "hmo" && !isHmoConverted ? new Date() : null,
        hmoAuthorizedById: patient.patientType === "hmo" && !isHmoConverted ? actor.id : null,
        patientPayConsentAt: isHmoConverted ? new Date() : null,
        patientPayConsentById: isHmoConverted ? actor.id : null,
        patientPayConsentReason: isHmoConverted ? input.patientPayConsentReason?.trim() : null,
        emergencyBypassReason: input.emergencyBypassReason?.trim() || null,
        emergencyBypassAt: input.emergencyBypassReason?.trim() ? new Date() : null,
        emergencyBypassById: input.emergencyBypassReason?.trim() ? actor.id : null,
        diagnosis: input.diagnosis.trim(),
        admissionNotes: input.notes?.trim() ?? "",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
      include: admissionInclude,
    });

    const billNumber = await nextBillNumber(tx);
    const openingCharge = money(bed.dailyRate);
    const bill = await tx.bill.create({
      data: {
        billNumber,
        patientId: patient.id,
        visitId: visit.id,
        sourceKey: `admission:${admission.id}`,
        type: "inpatient",
        status: paymentMode === "hmo" ? "hmo_pending" : "pending",
        subtotal: openingCharge,
        total: openingCharge,
        createdById: actor.id,
        items: {
          create: {
            description: `Inpatient bed ${bed.ward.name} ${bed.bedNumber} - opening day`,
            quantity: 1,
            unitPrice: openingCharge,
            lineTotal: openingCharge,
            sourceDepartment: "inpatient",
            sourceId: admission.id,
          },
        },
      },
    });
    await tx.admission.update({ where: { id: admission.id }, data: { billId: bill.id } });
    if (visit) {
      await tx.visit.update({ where: { id: visit.id }, data: { status: "admitted", doctorReviewRequired: false, completedAt: null } });
      if (visit.appointmentId) await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: "completed" } });
    }
    if (depositAmount.gt(0)) {
      const account = await tx.patientAccount.upsert({
        where: { patientId: patient.id },
        create: { patientId: patient.id, balance: depositAmount },
        update: { balance: { increment: depositAmount } },
      });
      await tx.patientAccountTransaction.create({
        data: {
          transactionNumber: accountTransactionNumber(),
          patientId: patient.id,
          accountId: account.id,
          type: "deposit_credit",
          amount: depositAmount,
          balanceAfter: account.balance,
          actorId: actor.id,
          reason: `Admission deposit for ${admissionNumber}`,
          idempotencyKey: `${input.idempotencyKey}:deposit`,
        },
      });
    }
    if (input.requestNumber) {
      const linkedRequest = await tx.admissionRequest.updateMany({
        where: { requestNumber: input.requestNumber, status: { in: ["pending_admission", "hmo_pending"] } },
        data: { status: "admitted", admissionId: admission.id },
      });
      if (linkedRequest.count !== 1) throw new ApiError(409, "This admission request was already assigned or cancelled.", "INVALID_ADMISSION_REQUEST_STATE");
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.admitted",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber,
        admissionRequestNumber: input.requestNumber ?? null,
        patientNumber: patient.patientNumber,
        visitId: visit?.id ?? null,
        visitNumber: visit?.visitNumber ?? null,
        bedId: bed.id,
        bedNumber: bed.bedNumber,
        doctorStaffCode: doctor.staffCode,
        emergencyBypassReason: input.emergencyBypassReason?.trim() || null,
        idempotencyKey: input.idempotencyKey,
      },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function transferInpatient(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; toBedId: string; reason: string },
) {
  if (!input.reason.trim()) throw new ApiError(400, "A transfer reason is required.", "TRANSFER_REASON_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, bedId: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Only active admissions can be transferred.", "INVALID_ADMISSION_STATE");
    }
    if (initial.bedId === input.toBedId) {
      throw new ApiError(409, "The patient is already assigned to this bed.", "BED_ALREADY_ASSIGNED");
    }
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${input.toBedId} FOR UPDATE`;
    const target = await tx.bed.findUnique({ where: { id: input.toBedId }, include: { ward: true } });
    if (!target) throw new ApiError(404, "Destination bed not found.", "BED_NOT_FOUND");
    if (target.status !== "available") {
      throw new ApiError(409, "The destination bed is not available.", "BED_NOT_AVAILABLE");
    }
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${initial.bedId} FOR UPDATE`;
    await tx.bed.updateMany({
      where: { id: initial.bedId, status: "occupied" },
      data: { status: "cleaning" },
    });
    const targetClaim = await tx.bed.updateMany({
      where: { id: target.id, status: "available" },
      data: { status: "occupied" },
    });
    if (targetClaim.count !== 1) {
      throw new ApiError(409, "The target bed is no longer available.", "BED_NOT_AVAILABLE");
    }
    await tx.admission.update({ where: { id: admission.id }, data: { bedId: target.id } });
    await tx.admissionTransfer.create({
      data: {
        admissionId: admission.id,
        fromBedId: initial.bedId,
        toBedId: target.id,
        actorId: actor.id,
        reason: input.reason.trim(),
        fromDailyRateSnapshot: admission.bed.dailyRate,
        toDailyRateSnapshot: target.dailyRate,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.transferred",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: admission.admissionNumber, fromBedId: initial.bedId, toBedId: target.id, reason: input.reason.trim() },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function recordInpatientObservation(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    temperature?: number;
    bloodPressure?: string;
    pulseRate?: number;
    respiratoryRate?: number;
    oxygenSaturation?: number;
    weight?: number;
    height?: number;
    remarks?: string;
  },
) {
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Observations require an active admission.", "INVALID_ADMISSION_STATE");
    }
    let bmi: Prisma.Decimal | null = null;
    let bmiInterpretation = "";
    if (input.weight && input.height) {
      const heightMeters = input.height / 100;
      const value = input.weight / (heightMeters * heightMeters);
      bmi = money(value);
      bmiInterpretation = value < 18.5 ? "Underweight" : value < 25 ? "Normal weight" : value < 30 ? "Overweight" : "Obese";
    }
    await tx.inpatientObservation.create({
      data: {
        admissionId: admission.id,
        temperature: input.temperature === undefined ? null : new Prisma.Decimal(input.temperature),
        bloodPressure: input.bloodPressure?.trim() ?? "",
        pulseRate: input.pulseRate,
        respiratoryRate: input.respiratoryRate,
        oxygenSaturation: input.oxygenSaturation === undefined ? null : new Prisma.Decimal(input.oxygenSaturation),
        weight: input.weight === undefined ? null : new Prisma.Decimal(input.weight),
        height: input.height === undefined ? null : new Prisma.Decimal(input.height),
        bmi,
        bmiInterpretation,
        remarks: input.remarks?.trim() ?? "",
        nurseId: actor.id,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.observation_recorded",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: input.admissionNumber },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function orderInpatientTreatment(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    productId?: string;
    description: string;
    medicationType?: string;
    route?: string;
    dosage?: string;
    duration?: string;
    frequency?: string;
    instructions?: string;
    quantity: number;
    consumables?: Array<{ productId: string; quantity: number; role: "syringe" | "water_for_injection" | "cannula" }>;
    idempotencyKey: string;
  },
) {
  if (!input.description.trim()) throw new ApiError(400, "A treatment description is required.", "TREATMENT_DESCRIPTION_REQUIRED");
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    productId: input.productId ?? "",
    description: input.description.trim(),
    medicationType: input.medicationType?.trim() ?? "",
    route: input.route?.trim() ?? "",
    dosage: input.dosage?.trim() ?? "",
    duration: input.duration?.trim() ?? "",
    frequency: input.frequency?.trim() ?? "",
    instructions: input.instructions?.trim() ?? "",
    quantity: input.quantity,
    consumables: (input.consumables ?? []).map((item) => ({ productId: item.productId, quantity: item.quantity, role: item.role })).sort((a, b) => a.productId.localeCompare(b.productId)),
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.inpatientTreatmentOrder.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { admission: { include: admissionInclude } },
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This treatment request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return admissionDto(previous.admission);
    }
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Treatment orders require an active admission.", "INVALID_ADMISSION_STATE");
    }
    const quantity = new Prisma.Decimal(input.quantity);
    if (!Number.isFinite(input.quantity) || quantity.lte(0)) {
      throw new ApiError(400, "Treatment quantity must be positive.", "INVALID_TREATMENT_QUANTITY");
    }
    let product = null as { id: string; name: string; price: Prisma.Decimal; form: string; requiresWaterForInjection: boolean } | null;
    if (input.productId) {
      product = await tx.inventoryProduct.findFirst({
        where: { code: input.productId, active: true },
      });
      if (!product) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
    }
    if (product?.form.toLowerCase() === "injection") {
      const roles = (input.consumables ?? []).map((item) => item.role);
      if (!roles.includes("syringe")) {
        throw new ApiError(400, "A required syringe must be selected for an injection treatment.", "REQUIRED_SYRINGE_MISSING");
      }
      if (product.requiresWaterForInjection && !roles.includes("water_for_injection")) {
        throw new ApiError(400, "Water for Injection is required for this injection treatment.", "REQUIRED_WATER_FOR_INJECTION_MISSING");
      }
      if (roles.includes("cannula") && input.route?.trim().toUpperCase() !== "IV") {
        throw new ApiError(400, "Cannulas can only be selected for IV injections.", "INVALID_CANNULA_ROUTE");
      }
    } else if ((input.consumables ?? []).length > 0) {
      throw new ApiError(400, "Consumables can only be selected for injection treatments.", "INVALID_CONSUMABLE_SELECTION");
    }
    const unitPrice = product ? money(product.price) : new Prisma.Decimal(0);
    const lineTotal = money(unitPrice.mul(quantity));
    const orderNumber = `TREAT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const treatmentOrder = await tx.inpatientTreatmentOrder.create({
      data: {
        orderNumber,
        admissionId: admission.id,
        productId: product?.id,
        description: product ? `${product.name} - ${input.description.trim()}` : input.description.trim(),
        medicationType: input.medicationType?.trim() || (product?.form ?? ""),
        route: input.route?.trim() ?? "",
        dosage: input.dosage?.trim() ?? "",
        duration: input.duration?.trim() ?? "",
        frequency: input.frequency?.trim() ?? "",
        instructions: input.instructions?.trim() ?? "",
        quantity,
        unitPrice,
        lineTotal,
        orderedById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    if (product) {
      await reserveInpatientTreatment(tx, {
        orderId: treatmentOrder.id,
        productId: product.id,
        quantity,
      });
    }
    const consumables = [];
    for (const selected of input.consumables ?? []) {
      const consumable = await tx.inventoryProduct.findFirst({
        where: { code: selected.productId, active: true, type: "consumable" },
      });
      if (!consumable) throw new ApiError(404, "Consumable product not found.", "CONSUMABLE_NOT_FOUND");
      const quantity = new Prisma.Decimal(selected.quantity);
      if (!Number.isFinite(selected.quantity) || quantity.lte(0)) {
        throw new ApiError(400, "Consumable quantity must be positive.", "INVALID_CONSUMABLE_QUANTITY");
      }
      const unitPrice = money(consumable.price);
      const lineTotal = money(unitPrice.mul(quantity));
      const consumableOrder = await tx.inpatientTreatmentOrder.create({
        data: {
          orderNumber: `TREAT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
          admissionId: admission.id,
          productId: consumable.id,
          description: `${consumable.name} - ${selected.role.replaceAll("_", " ")}`,
          medicationType: consumable.form,
          quantity,
          unitPrice,
          lineTotal,
          orderedById: actor.id,
          bundleRole: selected.role,
          bundleForTreatmentOrderId: treatmentOrder.id,
          idempotencyKey: `${input.idempotencyKey}:${selected.role}`,
          requestSignature: signature,
        },
      });
      await reserveInpatientTreatment(tx, {
        orderId: consumableOrder.id,
        productId: consumable.id,
        quantity,
      });
      consumables.push({ order: consumableOrder, quantity, unitPrice, lineTotal });
    }
    if (admission.billId) {
      await tx.billItem.create({
        data: {
          billId: admission.billId,
          description: product ? `${product.name} - ${input.description.trim()}` : input.description.trim(),
          quantity,
          unitPrice,
          lineTotal,
          sourceDepartment: "inpatient",
          sourceId: orderNumber,
        },
      });
      for (const consumable of consumables) {
        await tx.billItem.create({
          data: {
            billId: admission.billId,
            description: consumable.order.description,
            quantity: consumable.quantity,
            unitPrice: consumable.unitPrice,
            lineTotal: consumable.lineTotal,
            sourceDepartment: "inpatient",
            sourceId: consumable.order.orderNumber,
          },
        });
      }
      const consumableTotal = consumables.reduce(
        (sum, consumable) => sum.add(consumable.lineTotal),
        new Prisma.Decimal(0),
      );
      await tx.bill.update({
        where: { id: admission.billId },
        data: {
          subtotal: { increment: lineTotal.add(consumableTotal) },
          total: { increment: lineTotal.add(consumableTotal) },
        },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.treatment_ordered",
      entityType: "inpatient_treatment_order",
      entityId: orderNumber,
      metadata: { admissionNumber: admission.admissionNumber, orderNumber, description: input.description.trim(), quantity: quantity.toString(), lineTotal: lineTotal.toString() },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function discontinueInpatientTreatment(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    orderNumber: string;
    reason: string;
    idempotencyKey: string;
  },
) {
  if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Only a doctor, manager, or super-admin can discontinue ward medication.", "FORBIDDEN");
  }
  if (!input.reason.trim()) {
    throw new ApiError(400, "A short discontinuation reason is required.", "DISCONTINUE_REASON_REQUIRED");
  }
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Only an active admission can discontinue ward medication.", "INVALID_ADMISSION_STATE");
    }
    const order = await tx.inpatientTreatmentOrder.findUnique({
      where: { orderNumber: input.orderNumber },
      include: { administrations: true },
    });
    if (!order || order.admissionId !== admission.id) {
      throw new ApiError(404, "Ward medication order not found.", "TREATMENT_ORDER_NOT_FOUND");
    }
    if (order.status === "discontinued" || order.status === "cancelled") {
      throw new ApiError(409, "The ward medication is already stopped.", "INVALID_TREATMENT_STATE");
    }
    await releaseReservations(tx, { inpatientTreatmentOrderId: order.id });
    await tx.inpatientTreatmentOrder.update({
      where: { id: order.id },
      data: {
        status: "discontinued",
        cancelledAt: new Date(),
        cancellationReason: input.reason.trim(),
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.treatment_discontinued",
      entityType: "inpatient_treatment_order",
      entityId: order.id,
      metadata: {
        admissionNumber: input.admissionNumber,
        orderNumber: input.orderNumber,
        reason: input.reason.trim(),
        givenQuantity: order.administrations
          .filter((entry) => entry.outcome === "given")
          .reduce((sum, entry) => sum.add(entry.quantity), new Prisma.Decimal(0))
          .toString(),
      },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function administerInpatientTreatment(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    orderNumber: string;
    quantity: number;
    dose?: string;
    route?: string;
    site?: string;
    notes?: string;
    outcome?: "given" | "held" | "refused";
    outcomeReason?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    orderNumber: input.orderNumber,
    quantity: input.quantity,
    dose: input.dose?.trim() ?? "",
    route: input.route?.trim() ?? "",
    site: input.site?.trim() ?? "",
    notes: input.notes?.trim() ?? "",
    outcome: input.outcome ?? "given",
    outcomeReason: input.outcomeReason?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const prior = await tx.inpatientTreatmentAdministration.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (prior) {
      if (prior.requestSignature !== signature) {
        throw new ApiError(409, "This administration key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const admission = await tx.admission.findUnique({
        where: { admissionNumber: input.admissionNumber },
        include: admissionInclude,
      });
      if (!admission) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
      return admissionDto(admission);
    }
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Administration requires an active admission.", "INVALID_ADMISSION_STATE");
    }
    const order = await tx.inpatientTreatmentOrder.findUnique({
      where: { orderNumber: input.orderNumber },
      include: { administrations: true, product: true, consumables: { select: { orderNumber: true, quantity: true, unitPrice: true } } },
    });
    if (!order || order.admissionId !== admission.id) {
      throw new ApiError(404, "Treatment order not found.", "TREATMENT_ORDER_NOT_FOUND");
    }
    if (order.status === "cancelled" || order.status === "administered" || order.status === "discontinued") {
      throw new ApiError(409, "The treatment order is discontinued or cannot be administered in its current state.", "INVALID_TREATMENT_STATE");
    }
    const quantity = new Prisma.Decimal(input.quantity);
    const administered = order.administrations
      .filter((entry) => entry.outcome === "given")
      .reduce((total, entry) => total.add(entry.quantity), new Prisma.Decimal(0));
    if (!Number.isFinite(input.quantity) || quantity.lte(0) || administered.add(quantity).gt(order.quantity)) {
      throw new ApiError(400, "Administration quantity exceeds the outstanding ordered quantity.", "INVALID_ADMINISTRATION_QUANTITY");
    }
    const outcome = input.outcome ?? "given";
    if (outcome !== "given" && !input.outcomeReason?.trim()) {
      throw new ApiError(400, "A reason is required for held or refused doses.", "MAR_OUTCOME_REASON_REQUIRED");
    }
    if (outcome === "given" && order.productId && order.product) {
      await consumeInpatientTreatmentReservations(tx, {
        orderId: order.id,
        productId: order.productId,
        quantity,
        actorId: actor.id,
        orderNumber: order.orderNumber,
        idempotencyKey: input.idempotencyKey,
      });
    }
    await tx.inpatientTreatmentAdministration.create({
      data: {
        orderId: order.id,
        quantity,
        dose: input.dose?.trim() ?? "",
        route: input.route?.trim() ?? "",
        site: input.site?.trim() ?? "",
        notes: input.notes?.trim() ?? "",
        outcome,
        outcomeReason: outcome === "given" ? "" : input.outcomeReason!.trim(),
        administeredById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    const nextGiven = outcome === "given" ? administered.add(quantity) : administered;
    if (admission.billId) {
      const billLine = await tx.billItem.findFirst({
        where: { billId: admission.billId, sourceId: order.orderNumber },
      });
      if (billLine) {
        if (nextGiven.gt(0)) {
          const givenLineTotal = money(billLine.unitPrice.mul(nextGiven));
          await tx.billItem.update({
            where: { id: billLine.id },
            data: {
              quantity: nextGiven,
              lineTotal: givenLineTotal,
              status: "active",
              cancelledAt: null,
              cancellationReason: null,
            },
          });
        } else if (outcome !== "given") {
          await tx.billItem.update({
            where: { id: billLine.id },
            data: {
              quantity: 0,
              lineTotal: 0,
              status: "cancelled",
              cancelledAt: new Date(),
              cancellationReason: `${outcome} MAR outcome: ${input.outcomeReason!.trim()}`,
            },
          });
        }
      }
      for (const consumable of order.consumables) {
        const consumableLine = await tx.billItem.findFirst({
          where: { billId: admission.billId, sourceId: consumable.orderNumber },
        });
        if (!consumableLine) continue;
        if (nextGiven.gt(0)) {
          await tx.billItem.update({
            where: { id: consumableLine.id },
            data: {
              quantity: consumable.quantity,
              lineTotal: money(consumable.unitPrice.mul(consumable.quantity)),
              status: "active",
              cancelledAt: null,
              cancellationReason: null,
            },
          });
        } else {
          await tx.billItem.update({
            where: { id: consumableLine.id },
            data: {
              quantity: 0,
              lineTotal: 0,
              status: "cancelled",
              cancelledAt: new Date(),
              cancellationReason: `${outcome} MAR outcome: ${input.outcomeReason!.trim()}`,
            },
          });
        }
      }
    }
    await tx.inpatientTreatmentOrder.update({
      where: { id: order.id },
      data: { status: outcome === "given" && nextGiven.gte(order.quantity) ? "administered" : "ordered" },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.treatment_administered",
      entityType: "inpatient_treatment_order",
      entityId: order.id,
      metadata: { admissionNumber: input.admissionNumber, orderNumber: input.orderNumber, quantity: quantity.toString(), route: input.route?.trim() ?? "", outcome, outcomeReason: outcome === "given" ? null : input.outcomeReason!.trim() },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

function admissionRequestDto(request: {
  requestNumber: string;
  patient: { patientNumber: string; firstName: string; lastName: string; patientType: "cash" | "hmo" };
  visit?: { visitNumber: string } | null;
  requestedBy: { name: string; staffCode: string };
  recommendedWard?: { id: string; name: string; code: string } | null;
  recommendedWardType: string;
  provisionalDiagnosis: string;
  clinicalNotes: string;
  urgency: "routine" | "emergency";
  status: "pending_admission" | "hmo_pending" | "admitted" | "cancelled";
  hmoPreAuthCode?: string | null;
  hmoApprovedTier?: string | null;
  hmoApprovedDays?: number | null;
  hmoDecisionReason?: string | null;
  createdAt: Date;
}) {
  return {
    id: request.requestNumber,
    patientId: request.patient.patientNumber,
    patientName: `${request.patient.firstName} ${request.patient.lastName}`.trim(),
    patientType: request.patient.patientType,
    visitNumber: request.visit?.visitNumber,
    requestedBy: request.requestedBy.name,
    recommendedWardId: request.recommendedWard?.id,
    recommendedWardName: request.recommendedWard?.name,
    recommendedWardType: request.recommendedWardType,
    provisionalDiagnosis: request.provisionalDiagnosis,
    clinicalNotes: request.clinicalNotes,
    urgency: request.urgency,
    status: request.status,
    hmoPreAuthCode: request.hmoPreAuthCode ?? undefined,
    hmoApprovedTier: request.hmoApprovedTier ?? undefined,
    hmoApprovedDays: request.hmoApprovedDays ?? undefined,
    hmoDecisionReason: request.hmoDecisionReason ?? undefined,
    createdAt: request.createdAt.toISOString(),
  };
}

export async function createAdmissionRequest(
  actor: AuthenticatedUser,
  input: {
    patientNumber: string;
    visitNumber?: string;
    recommendedWardId?: string;
    recommendedWardType?: string;
    provisionalDiagnosis: string;
    clinicalNotes?: string;
    encounterDocumentation?: { diagnosis: string; physicalExamination: string; notes: string; treatmentPlan: string };
    urgency: "routine" | "emergency";
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    patientNumber: input.patientNumber,
    visitNumber: input.visitNumber ?? "",
    recommendedWardId: input.recommendedWardId ?? "",
    recommendedWardType: input.recommendedWardType?.trim() ?? "",
    provisionalDiagnosis: input.provisionalDiagnosis.trim(),
    clinicalNotes: input.clinicalNotes?.trim() ?? "",
    encounterDocumentation: input.encounterDocumentation ?? null,
    urgency: input.urgency,
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.admissionRequest.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: {
        patient: true,
        visit: true,
        recommendedWard: true,
        requestedBy: true,
      },
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This admission request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return admissionRequestDto(previous);
    }
    const patient = await tx.patient.findFirst({
      where: { patientNumber: input.patientNumber, archivedAt: null },
    });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${patient.id} FOR UPDATE`;
    const activeAdmission = await tx.admission.findFirst({
      where: { patientId: patient.id, status: { in: ["admitted", "discharge_initiated"] } },
      select: { admissionNumber: true },
    });
    if (activeAdmission) throw new ApiError(409, "Patient is already admitted.", "PATIENT_ALREADY_ADMITTED");
    const pendingRequest = await tx.admissionRequest.findFirst({
      where: { patientId: patient.id, status: { in: ["pending_admission", "hmo_pending"] } },
      select: { requestNumber: true },
    });
    if (pendingRequest) throw new ApiError(409, "Patient already has a pending admission request.", "PENDING_ADMISSION_EXISTS");
    const visit = input.visitNumber
      ? await tx.visit.findFirst({ where: { visitNumber: input.visitNumber, patientId: patient.id } })
      : null;
    if (input.visitNumber && !visit) throw new ApiError(404, "Encounter not found for this patient.", "VISIT_NOT_FOUND");
    if (visit && actor.role === "doctor" && visit.doctorId !== actor.id) throw new ApiError(403, "You are not assigned to this encounter.", "VISIT_NOT_ASSIGNED");
    const ward = input.recommendedWardId
      ? await tx.ward.findUnique({ where: { id: input.recommendedWardId } })
      : null;
    if (input.recommendedWardId && !ward) throw new ApiError(404, "Recommended ward not found.", "WARD_NOT_FOUND");
    const request = await tx.admissionRequest.create({
      data: {
        requestNumber: `ADMR-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
        patientId: patient.id,
        visitId: visit?.id,
        requestedById: actor.id,
        recommendedWardId: ward?.id,
        recommendedWardType: input.recommendedWardType?.trim() ?? "",
        provisionalDiagnosis: input.provisionalDiagnosis.trim(),
        clinicalNotes: input.clinicalNotes?.trim() ?? "",
        urgency: input.urgency,
        status: patient.patientType === "hmo" ? "hmo_pending" : "pending_admission",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
      include: {
        patient: true,
        visit: true,
        recommendedWard: true,
        requestedBy: true,
      },
    });
    if (visit) {
      const documentation = input.encounterDocumentation;
      const diagnosis = documentation?.diagnosis.trim() || visit.diagnosis?.trim() || "";
      const physicalExamination = documentation?.physicalExamination.trim() || visit.physicalExamination?.trim() || "";
      const notes = documentation?.notes.trim() || visit.notes?.trim() || "";
      const treatmentPlan = documentation?.treatmentPlan.trim() || visit.treatmentPlan?.trim() || "";
      const hasDocumentation = Boolean(diagnosis || physicalExamination || notes || treatmentPlan);
      await tx.visit.update({
        where: { id: visit.id },
        data: {
          status: "admission_pending",
          doctorReviewRequired: false,
          completedAt: null,
          diagnosis,
          physicalExamination,
          notes,
          treatmentPlan,
        },
      });
      if (hasDocumentation) {
        const noteSignature = JSON.stringify({ diagnosis, physicalExamination, notes, treatmentPlan, admissionRequestId: request.id });
        await tx.visitClinicalNote.create({
          data: {
            visitId: visit.id,
            diagnosis,
            physicalExamination,
            notes,
            treatmentPlan,
            authoredById: actor.id,
            idempotencyKey: `admission-order:${input.idempotencyKey}`,
            requestSignature: noteSignature,
          },
        });
      }
      if (visit.appointmentId) {
        await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: "completed" } });
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.admission_request_created",
      entityType: "admission_request",
      entityId: request.id,
      metadata: { requestNumber: request.requestNumber, admissionRequestId: request.id, patientNumber: patient.patientNumber, visitId: visit?.id ?? null, visitNumber: visit?.visitNumber ?? null, urgency: input.urgency },
    }, tx);
    return admissionRequestDto(request);
  });
}

export async function recordAdmissionRequestHmoAuthorization(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    preAuthCode: string;
    approvedTier: string;
    approvedDays: number;
    reason?: string;
  },
) {
  if (!input.preAuthCode.trim() || !input.approvedTier.trim() || input.approvedDays < 1) {
    throw new ApiError(400, "HMO pre-authorization code, tier, and approved days are required.", "HMO_PREAUTH_REQUIRED");
  }
  return prisma.$transaction(async (tx) => {
    const selectedRequest = await tx.admissionRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      select: { patientId: true },
    });
    if (!selectedRequest) throw new ApiError(409, "This admission request can no longer be resolved.", "INVALID_ADMISSION_REQUEST_STATE");
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${selectedRequest.patientId} FOR UPDATE`;
    const request = await tx.admissionRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      include: {
        patient: true,
        visit: true,
        recommendedWard: true,
        requestedBy: true,
      },
    });
    if (!request || request.status !== "hmo_pending") {
      throw new ApiError(409, "Only pending HMO admission requests can be authorized.", "INVALID_ADMISSION_REQUEST_STATE");
    }
    const updated = await tx.admissionRequest.update({
      where: { id: request.id },
      data: {
        status: "pending_admission",
        hmoPreAuthCode: input.preAuthCode.trim(),
        hmoApprovedTier: input.approvedTier.trim(),
        hmoApprovedDays: input.approvedDays,
        hmoDecisionReason: input.reason?.trim() || "HMO pre-authorization recorded",
      },
      include: {
        patient: true,
        visit: true,
        recommendedWard: true,
        requestedBy: true,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.admission_request_hmo_authorized",
      entityType: "admission_request",
      entityId: request.id,
      metadata: { requestNumber: request.requestNumber, preAuthCode: input.preAuthCode.trim(), approvedTier: input.approvedTier.trim(), approvedDays: input.approvedDays },
    }, tx);
    return admissionRequestDto(updated);
  });
}

export async function resolveAdmissionRequest(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    resolution: "patient_pay" | "cancel";
    reason: string;
    patientConsent?: boolean;
  },
) {
  if (!input.reason.trim()) throw new ApiError(400, "A resolution reason is required.", "RESOLUTION_REASON_REQUIRED");
  if (input.resolution === "patient_pay" && !input.patientConsent) {
    throw new ApiError(400, "Patient consent is required for patient-pay conversion.", "PATIENT_PAY_CONSENT_REQUIRED");
  }
  return prisma.$transaction(async (tx) => {
    const selectedRequest = await tx.admissionRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      select: { patientId: true },
    });
    if (!selectedRequest) throw new ApiError(409, "This admission request can no longer be resolved.", "INVALID_ADMISSION_REQUEST_STATE");
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${selectedRequest.patientId} FOR UPDATE`;
    const request = await tx.admissionRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      include: {
        patient: true,
        visit: { include: { clinicalNotes: { select: { id: true } } } },
        recommendedWard: true,
        requestedBy: true,
      },
    });
    if (!request || (input.resolution === "patient_pay" && request.status !== "hmo_pending") || (input.resolution === "cancel" && !["hmo_pending", "pending_admission"].includes(request.status))) {
      throw new ApiError(409, "This admission request can no longer be resolved.", "INVALID_ADMISSION_REQUEST_STATE");
    }
    if (input.resolution === "patient_pay" && request.status !== "hmo_pending") {
      throw new ApiError(409, "Only pending HMO admission requests can be converted to patient-pay.", "INVALID_ADMISSION_REQUEST_STATE");
    }
    const updatedRequest = await tx.admissionRequest.updateMany({
      where: { id: request.id, status: request.status },
      data: input.resolution === "patient_pay"
        ? { status: "pending_admission", hmoDecisionReason: input.reason.trim() }
        : {
            status: "cancelled",
            cancellationReason: input.reason.trim(),
            cancelledAt: new Date(),
            cancelledById: actor.id,
          },
    });
    if (updatedRequest.count !== 1) throw new ApiError(409, "This admission request changed while being resolved. Refresh and retry.", "INVALID_ADMISSION_REQUEST_STATE");
    const updated = await tx.admissionRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: {
        patient: true,
        visit: true,
        recommendedWard: true,
        requestedBy: true,
      },
    });
    if (input.resolution === "cancel" && request.visit) {
      const visit = request.visit;
      const hasRenderedConsultation = Boolean(
        visit.clinicalNotes.length || visit.diagnosis?.trim() || visit.physicalExamination?.trim() || visit.notes?.trim() || visit.treatmentPlan?.trim(),
      );
      await tx.visit.update({
        where: { id: visit.id },
        data: {
          status: hasRenderedConsultation ? "completed" : "cancelled",
          doctorReviewRequired: false,
          completedAt: hasRenderedConsultation ? new Date() : null,
          cancellationReason: hasRenderedConsultation ? null : input.reason.trim(),
        },
      });
      if (visit.appointmentId) {
        await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: hasRenderedConsultation ? "completed" : "cancelled", cancelledAt: hasRenderedConsultation ? null : new Date(), cancellationReason: hasRenderedConsultation ? null : input.reason.trim() } });
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: input.resolution === "patient_pay"
        ? "inpatient.admission_request_converted_to_patient_pay"
        : "inpatient.admission_request_cancelled",
      entityType: "admission_request",
      entityId: request.id,
      metadata: { requestNumber: request.requestNumber, admissionRequestId: request.id, patientNumber: request.patient.patientNumber, visitId: request.visitId, visitNumber: request.visit?.visitNumber ?? null, reason: input.reason.trim(), patientConsent: input.patientConsent ?? false },
    }, tx);
    return admissionRequestDto(updated);
  });
}

export async function createWard(
  actor: AuthenticatedUser,
  input: { name: string; code: string; location?: string; tier?: string; depositAmount: number },
) {
  if (!input.name.trim() || !input.code.trim()) throw new ApiError(400, "Ward name and code are required.", "WARD_DETAILS_REQUIRED");
  const ward = await prisma.ward.create({
    data: {
      name: input.name.trim(),
      code: input.code.trim().toUpperCase(),
      location: input.location?.trim() ?? "",
      tier: input.tier?.trim() || "general",
      depositAmount: money(input.depositAmount),
    },
  });
  await writeAudit({ actorId: actor.id, action: "inpatient.ward_created", entityType: "ward", entityId: ward.id, metadata: { code: ward.code } });
  return ward;
}

export async function updateWard(
  actor: AuthenticatedUser,
  input: { wardId: string; name?: string; location?: string; tier?: string; depositAmount?: number; active?: boolean },
) {
  const ward = await prisma.ward.update({
    where: { id: input.wardId },
    data: {
      ...(input.name?.trim() ? { name: input.name.trim() } : {}),
      ...(input.location !== undefined ? { location: input.location.trim() } : {}),
      ...(input.tier?.trim() ? { tier: input.tier.trim() } : {}),
      ...(input.depositAmount !== undefined ? { depositAmount: money(input.depositAmount) } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  });
  await writeAudit({ actorId: actor.id, action: "inpatient.ward_updated", entityType: "ward", entityId: ward.id, metadata: { code: ward.code } });
  return ward;
}

export async function createInpatientBed(
  actor: AuthenticatedUser,
  input: { wardId: string; bedNumber: string; type?: string; dailyRate: number; status?: "available" | "maintenance" | "cleaning" },
) {
  if (!input.bedNumber.trim() || input.dailyRate < 0) throw new ApiError(400, "Bed number and a non-negative daily rate are required.", "BED_DETAILS_REQUIRED");
  const bed = await prisma.bed.create({
    data: {
      ward: { connect: { id: input.wardId } },
      bedNumber: input.bedNumber.trim(),
      type: input.type?.trim() || "Standard",
      dailyRate: money(input.dailyRate),
      status: input.status ?? "available",
    },
  });
  await writeAudit({ actorId: actor.id, action: "inpatient.bed_created", entityType: "bed", entityId: bed.id, metadata: { bedNumber: bed.bedNumber } });
  return bed;
}

export async function updateInpatientBed(
  actor: AuthenticatedUser,
  input: { bedId: string; bedNumber?: string; type?: string; dailyRate?: number; status?: "available" | "maintenance" | "cleaning"; reason?: string },
) {
  if (input.status === "maintenance" && (!input.reason || input.reason.trim().length < 3)) {
    throw new ApiError(400, "Enter a short reason when setting a bed to maintenance.", "BED_MAINTENANCE_REASON_REQUIRED");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${input.bedId} FOR UPDATE`;
    const bed = await tx.bed.findUnique({ where: { id: input.bedId } });
    if (!bed) throw new ApiError(404, "Bed not found.", "BED_NOT_FOUND");
    if (bed.status === "occupied" && input.status) {
      const activeAdmission = await tx.admission.findFirst({
        where: {
          bedId: bed.id,
          status: { in: ["admitted", "discharge_initiated"] },
        },
        select: { id: true },
      });
      if (activeAdmission) {
        throw new ApiError(
          409,
          "Transfer or discharge the current patient before changing this bed's status.",
          "BED_OCCUPIED",
        );
      }
      throw new ApiError(409, "Occupied status can only be cleared through the admission, transfer, or discharge workflow.", "BED_OCCUPIED");
    }
    const updated = await tx.bed.update({
      where: { id: input.bedId },
      data: {
        ...(input.bedNumber?.trim() ? { bedNumber: input.bedNumber.trim() } : {}),
        ...(input.type?.trim() ? { type: input.type.trim() } : {}),
        ...(input.dailyRate !== undefined ? { dailyRate: money(input.dailyRate) } : {}),
        ...(input.status ? { status: input.status } : {}),
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: input.status === "maintenance" ? "inpatient.bed_set_maintenance" : "inpatient.bed_updated",
      entityType: "bed",
      entityId: bed.id,
      metadata: {
        status: updated.status,
        ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      },
    }, tx);
    return updated;
  });
}

export async function recordWardNote(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    category: "DOCTOR_ROUND" | "NURSING_MORNING" | "NURSING_AFTERNOON" | "NURSING_NIGHT" | "INCIDENT_PROCEDURE";
    note: string;
  },
) {
  if (!input.note.trim()) throw new ApiError(400, "Ward note text is required.", "WARD_NOTE_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({ where: { admissionNumber: input.admissionNumber }, select: { id: true, status: true } });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Ward notes require an active admission.", "INVALID_ADMISSION_STATE");
    }
    await tx.wardNote.create({
      data: {
        admissionId: admission.id,
        category: input.category,
        note: input.note.trim(),
        authorId: actor.id,
        authorRole: actor.role,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.ward_note_recorded",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: input.admissionNumber, category: input.category },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

type BedSegment = {
  bedId: string;
  bedNumber: string;
  wardName: string;
  wardTier: string;
  dailyRate: Prisma.Decimal;
  start: Date;
  end: Date;
};

function bedSegments(admission: AdmissionRecord, dischargedAt: Date): BedSegment[] {
  const transfers = [...admission.transfers].sort(
    (left, right) => left.transferredAt.getTime() - right.transferredAt.getTime(),
  );
  let currentBed = transfers[0]?.fromBed ?? admission.bed;
  let currentRate = admission.bedDailyRateSnapshot ?? admission.bed.dailyRate;
  let cursor = admission.admittedAt;
  const segments: BedSegment[] = [];
  for (const transfer of transfers) {
    segments.push({
      bedId: currentBed.id,
      bedNumber: currentBed.bedNumber,
      wardName: currentBed.ward.name,
      wardTier: currentBed.ward.tier,
      dailyRate: transfer.fromDailyRateSnapshot ?? currentRate,
      start: cursor,
      end: transfer.transferredAt,
    });
    cursor = transfer.transferredAt;
    currentBed = transfer.toBed;
    currentRate = transfer.toDailyRateSnapshot ?? transfer.toBed.dailyRate;
  }
  segments.push({
    bedId: currentBed.id,
    bedNumber: currentBed.bedNumber,
    wardName: currentBed.ward.name,
    wardTier: currentBed.ward.tier,
    dailyRate: currentRate,
    start: cursor,
    end: dischargedAt,
  });
  return segments;
}

function allocateBedDays(segments: BedSegment[], dischargedAt: Date) {
  const elapsedDays = segments.reduce(
    (sum, segment) => sum + Math.max(0, segment.end.getTime() - segment.start.getTime()) / 86400000,
    0,
  );
  const billableDays = Math.max(1, Math.ceil(elapsedDays));
  if (elapsedDays <= 0) {
    return { billableDays, allocations: segments.map((_, index) => index === 0 ? billableDays : 0) };
  }
  const exact = segments.map((segment) =>
    billableDays * Math.max(0, segment.end.getTime() - segment.start.getTime()) / 86400000 / elapsedDays,
  );
  const allocations = exact.map(Math.floor);
  let remaining = billableDays - allocations.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (let index = 0; index < remaining; index += 1) {
    allocations[order[index % order.length].index] += 1;
  }
  return { billableDays, allocations };
}

async function reconcileInpatientBedCharges(
  tx: DbWriter,
  admission: AdmissionRecord,
  dischargedAt: Date,
  actorId: string,
  idempotencyKey: string,
  staffDiscountPercent?: Prisma.Decimal,
) {
  if (!admission.billId || !admission.bill) {
    throw new ApiError(409, "The admission does not have a linked inpatient bill.", "INPATIENT_BILL_NOT_FOUND");
  }
  const bill = await tx.bill.findUnique({
    where: { id: admission.billId },
    include: {
      items: true,
      payments: { select: { amount: true } },
      patient: { select: { isStaff: true } },
    },
  });
  if (!bill || bill.status === "cancelled") {
    throw new ApiError(409, "The inpatient bill is not available for reconciliation.", "INPATIENT_BILL_UNAVAILABLE");
  }
  const segments = bedSegments(admission, dischargedAt);
  const calculation = calculateInpatientBedCharges(segments, dischargedAt);
  const charges = calculation.charges;
  const roomCharge = charges.reduce(
    (sum, charge) => sum.add(charge.amount),
    new Prisma.Decimal(0),
  );
  const bedItems = bill.items.filter(
    (item) =>
      item.sourceDepartment === "inpatient" &&
      (item.sourceId === admission.id ||
        item.sourceId?.startsWith(`${admission.id}:bed:`)),
  );
  const reconciledSourceIds = new Set<string>();
  const bedCreates: Array<{
    bill: { connect: { id: string } };
    sourceDepartment: string;
    sourceId: string;
    description: string;
    quantity: number;
    unitPrice: Prisma.Decimal;
    lineTotal: Prisma.Decimal;
    status: "active";
    hmoCoveredAmount: Prisma.Decimal;
    patientShareAmount: Prisma.Decimal;
  }> = [];
  let coveredBedDaysRemaining =
    admission.paymentMode === "hmo" ? (admission.hmoApprovedDays ?? 0) : 0;
  for (const [index, charge] of charges.entries()) {
    const sourceId =
      index === 0
        ? admission.id
        : `${admission.id}:bed:${charge.segment.bedId}:${charge.segment.start.toISOString()}`;
    reconciledSourceIds.add(sourceId);
    const data = {
      description: `Inpatient bed ${charge.segment.wardName} ${charge.segment.bedNumber} - ${charge.days} day(s)`,
      quantity: charge.days,
      unitPrice: charge.segment.dailyRate,
      lineTotal: charge.amount,
      status: "active" as const,
      hmoCoveredAmount: admission.paymentMode === "hmo"
        ? money(charge.segment.dailyRate.mul(Math.min(Math.max(0, coveredBedDaysRemaining), charge.days)))
        : new Prisma.Decimal(0),
      patientShareAmount: admission.paymentMode === "hmo"
        ? money(charge.amount.sub(charge.segment.dailyRate.mul(Math.min(Math.max(0, coveredBedDaysRemaining), charge.days))))
        : charge.amount,
      cancelledAt: null,
      cancellationReason: null,
    };
    coveredBedDaysRemaining = Math.max(
      0,
      coveredBedDaysRemaining - charge.days,
    );
    const existing = bedItems.find((item) => item.sourceId === sourceId);
    if (existing) {
      if (
        existing.description !== data.description ||
        !existing.quantity.equals(data.quantity) ||
        !existing.unitPrice.equals(data.unitPrice) ||
        !existing.lineTotal.equals(data.lineTotal) ||
        existing.status !== data.status ||
        !existing.hmoCoveredAmount.equals(data.hmoCoveredAmount) ||
        !existing.patientShareAmount.equals(data.patientShareAmount)
      ) {
        await tx.billItem.update({ where: { id: existing.id }, data });
      }
    } else {
      bedCreates.push({
        bill: { connect: { id: admission.billId } },
        ...data,
        sourceDepartment: "inpatient",
        sourceId,
      });
    }
  }
  if (bedCreates.length > 0) {
    await tx.billItem.createMany({
      data: bedCreates.map((item) => ({
        billId: item.bill.connect.id,
        sourceDepartment: item.sourceDepartment,
        sourceId: item.sourceId,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        status: item.status,
        hmoCoveredAmount: item.hmoCoveredAmount,
        patientShareAmount: item.patientShareAmount,
      })),
    });
  }
  const staleIds = bedItems
    .filter((item) => item.sourceId && !reconciledSourceIds.has(item.sourceId) && item.status !== "cancelled")
    .map((item) => item.id);
  if (staleIds.length > 0) {
    await tx.billItem.updateMany({
      where: { id: { in: staleIds } },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        cancellationReason: "Superseded by final inpatient bed reconciliation",
      },
    });
  }
  const reconciledBill = await tx.bill.findUniqueOrThrow({
    where: { id: admission.billId },
    include: {
      items: { where: { status: "active" } },
      payments: { select: { amount: true } },
      patient: { select: { isStaff: true } },
    },
  });
  const subtotal = money(
    reconciledBill.items.reduce(
      (sum, item) => sum.add(item.lineTotal),
      new Prisma.Decimal(0),
    ),
  );
  const discountPercent =
    reconciledBill.payments.length === 0 &&
    reconciledBill.applyStaffDiscount &&
    reconciledBill.patient.isStaff
      ? money(staffDiscountPercent ?? reconciledBill.discountPercent)
      : reconciledBill.discountPercent;
  const discountAmount =
    reconciledBill.payments.length === 0 &&
    reconciledBill.applyStaffDiscount &&
    reconciledBill.patient.isStaff
      ? money(subtotal.mul(discountPercent).div(100))
      : reconciledBill.discountAmount;
  const total = money(subtotal.sub(discountAmount));
  const paid = money(
    reconciledBill.payments.reduce(
      (sum, payment) => sum.add(payment.amount),
      new Prisma.Decimal(0),
    ),
  );
  const refundRows = await tx.patientAccountTransaction.aggregate({
    where: {
      billId: admission.billId,
      type: "inpatient_discharge_refund",
    },
    _sum: { amount: true },
  });
  const refunded = money(refundRows._sum.amount ?? 0);
  const overpayment = money(paid.sub(refunded).sub(total));
  await tx.bill.update({
    where: { id: admission.billId },
    data: {
      subtotal,
      discountPercent,
      discountAmount,
      total,
      status:
        admission.paymentMode === "cash"
          ? paid.sub(refunded).lt(total)
            ? "pending"
            : "paid"
          : "hmo_pending",
    },
  });
  if (overpayment.gt(0)) {
    const cumulativeRefund = money(refunded.add(overpayment));
    const cumulativeRefundKobo = cumulativeRefund.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0);
    const account = await tx.patientAccount.upsert({
      where: { patientId: admission.patientId },
      create: {
        patient: { connect: { id: admission.patientId } },
        balance: overpayment,
      },
      update: { balance: { increment: overpayment } },
    });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: accountTransactionNumber(),
        patient: { connect: { id: admission.patientId } },
        account: { connect: { id: account.id } },
        type: "inpatient_discharge_refund",
        amount: overpayment,
        balanceAfter: account.balance,
        bill: { connect: { id: admission.billId } },
        actor: { connect: { id: actorId } },
        reason: `Inpatient discharge overpayment refund for ${admission.admissionNumber}`,
        idempotencyKey: `inpatient-discharge-refund:${admission.billId}:${cumulativeRefundKobo}`,
      },
    });
    await writeAudit(
      {
        actorId,
        action: "inpatient.discharge_overpayment_credited",
        entityType: "bill",
        entityId: admission.billId,
        metadata: {
          admissionNumber: admission.admissionNumber,
          amount: overpayment.toString(),
        },
      },
      tx,
    );
  }
  if (admission.paymentMode === "cash") {
    const account = await tx.patientAccount.findUnique({
      where: { patientId: admission.patientId },
      select: { balance: true },
    });
    if (account && account.balance.gt(0)) {
      const currentDue = money(total.sub(paid.sub(refunded)));
      const currentBill = await tx.bill.findUniqueOrThrow({
        where: { id: admission.billId },
        select: { status: true },
      });
      if (currentDue.gt(0) && currentBill.status === "pending") {
        await payBillInTransaction(tx, {
          billNumber: bill.billNumber,
          method: "balance",
          idempotencyKey: `${idempotencyKey}:account-balance`,
          actorId,
        });
      }
    }
  }
  const finalBill = await tx.bill.findUniqueOrThrow({
    where: { id: admission.billId },
    include: { payments: { select: { amount: true } } },
  });
  const finalRefundRows = await tx.patientAccountTransaction.aggregate({
    where: { billId: admission.billId, type: "inpatient_discharge_refund" },
    _sum: { amount: true },
  });
  const finalPaid = money(
    finalBill.payments.reduce(
      (sum, payment) => sum.add(payment.amount),
      new Prisma.Decimal(0),
    ),
  );
  const finalRefunded = money(finalRefundRows._sum.amount ?? 0);
  const paidAmount = money(finalPaid.sub(finalRefunded));
  const balanceDue = admission.paymentMode === "cash"
    ? money(Prisma.Decimal.max(finalBill.total.sub(paidAmount), 0))
    : new Prisma.Decimal(0);
  await tx.admission.update({
    where: { id: admission.id },
    data: {
      balancePaid: paidAmount,
      netBalanceDue: balanceDue,
      depositApplied: money(Prisma.Decimal.min(admission.depositAmount, paidAmount)),
    },
  });
  return {
    billableDays: calculation.billableDays,
    roomCharge,
    segments: charges,
    billNumber: finalBill.billNumber,
    billTotal: Number(finalBill.total),
    paidAmount: Number(paidAmount),
    balanceDue: Number(balanceDue),
    status: finalBill.status,
  };
}

export async function initiateClinicalDischarge(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    dischargeSummary: string;
    finalDiagnosis?: string;
    dischargeAuthorizedById?: string;
    dischargeAuthorizationNote?: string;
    takeHomeMedications?: Array<{
      productId: string;
      medication: string;
      quantity: number;
      dosage?: string;
      route?: string;
      frequency?: string;
      duration?: string;
      notes?: string;
    }>;
    idempotencyKey: string;
  },
) {
  if (!["doctor", "manager", "super_admin", "nurse"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to initiate discharge.", "FORBIDDEN");
  }
  const isNurse = actor.role === "nurse";
  const finalDiagnosis = input.finalDiagnosis?.trim() ?? "";
  if (!input.dischargeSummary.trim() || (!isNurse && !finalDiagnosis)) {
    throw new ApiError(400, "A discharge summary and (for doctor/admin initiation) final diagnosis are required.", "CLINICAL_DISCHARGE_DETAILS_REQUIRED");
  }
  if (isNurse && (input.takeHomeMedications?.length ?? 0) > 0) {
    throw new ApiError(403, "Nurses cannot order take-home medications.", "FORBIDDEN");
  }
  const authorizationNote = input.dischargeAuthorizationNote?.trim() ?? "";
  if (isNurse && (!input.dischargeAuthorizedById?.trim() || !authorizationNote)) {
    throw new ApiError(400, "Select an active doctor and enter the verbal-order confirmation note.", "VERBAL_DISCHARGE_AUTHORIZATION_REQUIRED");
  }
  const authorizedById = actor.role === "doctor" ? actor.id : input.dischargeAuthorizedById?.trim() || null;
  const orderSource = isNurse ? "verbal_order" : actor.role === "doctor" ? "direct_doctor" : "admin_override";
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    dischargeSummary: input.dischargeSummary.trim(),
    finalDiagnosis: isNurse ? "" : finalDiagnosis,
    authorizedById,
    authorizationNote,
    orderSource,
    takeHomeMedications: (input.takeHomeMedications ?? []).map((item) => ({
      productId: item.productId,
      medication: item.medication,
      quantity: item.quantity,
      dosage: item.dosage?.trim() ?? "",
      route: item.route?.trim() ?? "",
      frequency: item.frequency?.trim() ?? "",
      duration: item.duration?.trim() ?? "",
      notes: item.notes?.trim() ?? "",
    })),
  });
  const result = await prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, clinicalDischargeKey: true, clinicalDischargeSignature: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    if (initial.clinicalDischargeKey === input.idempotencyKey) {
      if (initial.clinicalDischargeSignature !== signature) {
        throw new ApiError(409, "This clinical discharge key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const repeated = await tx.admission.findUniqueOrThrow({ where: { id: initial.id }, include: admissionInclude });
      return { admission: repeated, prescriptionId: null as string | null };
    }
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Only active admissions can initiate clinical discharge.", "INVALID_ADMISSION_STATE");
    }
    if (authorizedById) {
      const authorizingDoctor = await tx.staffUser.findFirst({
        where: { id: authorizedById, role: "doctor", status: "active" },
        select: { id: true },
      });
      if (!authorizingDoctor) {
        throw new ApiError(400, "The authorizing doctor must be an active doctor account.", "INVALID_DISCHARGE_AUTHORIZER");
      }
    }
    if (!admission.visit) throw new ApiError(409, "The admission is not linked to a visit.", "ADMISSION_VISIT_NOT_FOUND");
    let prescriptionId: string | null = null;
    if ((input.takeHomeMedications ?? []).length > 0) {
      const prescription = await tx.visitPrescription.create({
        data: {
          visit: { connect: { id: admission.visit.id } },
          authoredBy: { connect: { id: actor.id } },
          status: "active",
          items: {
            create: input.takeHomeMedications!.map((item) => ({
              medication: item.medication.trim(),
              instructions: [
                item.dosage?.trim(),
                item.route?.trim(),
                item.frequency?.trim(),
                item.duration?.trim(),
                item.notes?.trim(),
              ].filter(Boolean).join(" · "),
            })),
          },
        },
      });
      prescriptionId = prescription.id;
    }
    const dischargeInitiatedAt = new Date();
    const updated = await tx.admission.update({
      where: { id: admission.id },
      data: {
        status: "discharge_initiated",
        dischargeSummary: input.dischargeSummary.trim(),
        finalDiagnosis: isNurse ? admission.finalDiagnosis : finalDiagnosis,
        dischargeInitiatedAt,
        dischargeInitiatedBy: { connect: { id: actor.id } },
        dischargeAuthorizedBy: authorizedById ? { connect: { id: authorizedById } } : { disconnect: true },
        dischargeAuthorizationNote: isNurse ? authorizationNote : null,
        dischargeOrderSource: orderSource,
        dischargeDoctorAcknowledgedAt: null,
        clinicalDischargeKey: input.idempotencyKey,
        clinicalDischargeSignature: signature,
      },
      include: admissionInclude,
    });
    const reconciliation = await reconcileInpatientBedCharges(
      tx,
      updated,
      dischargeInitiatedAt,
      actor.id,
      `${input.idempotencyKey}:reconcile`,
    );
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.clinical_discharge_initiated",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: admission.admissionNumber,
        finalDiagnosis: isNurse ? admission.finalDiagnosis : finalDiagnosis,
        dischargeOrderSource: orderSource,
        dischargeInitiatedById: actor.id,
        dischargeAuthorizedById: authorizedById,
        dischargeAuthorizationNote: isNurse ? authorizationNote : null,
        takeHomeMedicationCount: input.takeHomeMedications?.length ?? 0,
        finalBillNumber: reconciliation.billNumber,
        finalBillTotal: reconciliation.billTotal,
        balanceDue: reconciliation.balanceDue,
      },
    }, tx);
    return { admission: updated, prescriptionId };
  });
  await recalculateInpatientFinalBill(actor, {
    admissionNumber: input.admissionNumber,
    idempotencyKey: `${input.idempotencyKey}:post-discharge-medications`,
  });
  if (result.prescriptionId && input.takeHomeMedications?.length) {
    try {
      await createMedicationOrder(actor, {
        visitNumber: result.admission.visit!.visitNumber,
        visitPrescriptionId: result.prescriptionId,
        items: input.takeHomeMedications.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          dosage: item.dosage,
          route: item.route,
          frequency: item.frequency,
          duration: item.duration,
          notes: item.notes,
        })),
        idempotencyKey: `${input.idempotencyKey}:take-home`,
      });
    } catch (error) {
      console.error(
        "Take-home medication order failed after discharge initiation",
        error instanceof Error ? { name: error.name, message: error.message } : error,
      );
      throw new ApiError(
        502,
        "Discharge was initiated and the final bill was saved, but the take-home medication order could not be completed. Contact an administrator before proceeding.",
        "TAKE_HOME_ORDER_FAILED",
      );
    }
  }
  const current = await prisma.admission.findUniqueOrThrow({
    where: { admissionNumber: input.admissionNumber },
    include: admissionInclude,
  });
  return admissionDto(current);
}

export async function listActiveDischargeDoctors() {
  return prisma.staffUser.findMany({
    where: { role: "doctor", status: "active" },
    select: { id: true, name: true, staffCode: true },
    orderBy: { name: "asc" },
  });
}

export async function acknowledgeVerbalDischarge(
  actor: AuthenticatedUser,
  admissionNumber: string,
) {
  if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Only the authorizing doctor or an administrator can acknowledge this discharge.", "FORBIDDEN");
  }
  const updated = await prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUniqueOrThrow({
      where: { id: initial.id },
      select: {
        id: true,
        status: true,
        dischargeOrderSource: true,
        dischargeAuthorizedById: true,
        dischargeDoctorAcknowledgedAt: true,
      },
    });
    if (admission.status !== "discharge_initiated" || admission.dischargeOrderSource !== "verbal_order") {
      throw new ApiError(409, "This admission does not have a pending verbal discharge order.", "INVALID_DISCHARGE_STATE");
    }
    if (actor.role === "doctor" && admission.dischargeAuthorizedById !== actor.id) {
      throw new ApiError(403, "Only the authorizing doctor can acknowledge this discharge.", "FORBIDDEN");
    }
    if (!admission.dischargeDoctorAcknowledgedAt) {
      const acknowledgedAt = new Date();
      await tx.admission.update({
        where: { id: admission.id },
        data: { dischargeDoctorAcknowledgedAt: acknowledgedAt },
      });
      await writeAudit({
        actorId: actor.id,
        action: "inpatient.verbal_discharge_acknowledged",
        entityType: "admission",
        entityId: admission.id,
        metadata: { admissionNumber, dischargeAuthorizedById: admission.dischargeAuthorizedById },
      }, tx);
    }
    return tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
  });
  return admissionDto(updated);
}

export async function cancelClinicalDischarge(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; reason: string },
) {
  if (!["doctor", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to cancel discharge.", "FORBIDDEN");
  }
  const reason = input.reason.trim();
  if (!reason) throw new ApiError(400, "A reason is required to resume the admission.", "CANCELLATION_REASON_REQUIRED");
  const updated = await prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUniqueOrThrow({
      where: { id: initial.id },
      include: { bill: { select: { id: true } } },
    });
    if (admission.status !== "discharge_initiated") {
      throw new ApiError(409, "Only a discharge-pending admission can be resumed.", "INVALID_ADMISSION_STATE");
    }
    await tx.admission.update({
      where: { id: admission.id },
      data: {
        status: "admitted",
        dischargeInitiatedAt: null,
        dischargeInitiatedBy: { disconnect: true },
        dischargeAuthorizedBy: { disconnect: true },
        dischargeAuthorizationNote: null,
        dischargeOrderSource: null,
        dischargeDoctorAcknowledgedAt: null,
      },
    });
    if (admission.billId) {
      await tx.bill.update({
        where: { id: admission.billId },
        data: { status: admission.paymentMode === "hmo" ? "hmo_pending" : "pending" },
      });
    }
    if (admission.paymentMode === "hmo") {
      const claim = await tx.hmoClaim.findUnique({
        where: { sourceKey: `hmo:inpatient:${admission.admissionNumber}` },
        select: { id: true, status: true },
      });
      if (claim && claim.status !== "cancelled") {
        const now = new Date();
        await tx.hmoClaim.update({
          where: { id: claim.id },
          data: {
            status: "cancelled",
            processedBy: { connect: { id: actor.id } },
            processedAt: now,
            rejectionReason: `Discharge cancelled: ${reason}`,
          },
        });
        await tx.hmoClaimStatusHistory.create({
          data: {
            claim: { connect: { id: claim.id } },
            status: "cancelled",
            actor: { connect: { id: actor.id } },
            reason: `Discharge cancelled: ${reason}`,
          },
        });
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.clinical_discharge_cancelled",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: admission.admissionNumber,
        reason,
        finalBillRemainsOpen: Boolean(admission.bill),
      },
    }, tx);
    return tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
  }, { maxWait: 10000, timeout: 20000 });
  return admissionDto(updated);
}

export async function recalculateInpatientFinalBill(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; idempotencyKey: string },
) {
  if (!["nurse", "doctor", "cash_point", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to recalculate the final bill.", "FORBIDDEN");
  }
  const result = await prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, status: true, dischargeInitiatedAt: true, paymentMode: true },
    });
    if (!admission) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    if (admission.status !== "discharge_initiated" || !admission.dischargeInitiatedAt) {
      throw new ApiError(409, "The final bill can only be recalculated while discharge is pending.", "INVALID_ADMISSION_STATE");
    }
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${admission.id} FOR UPDATE`;
    const current = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    const reconciliation = await reconcileInpatientBedCharges(
      tx,
      current,
      current.dischargeInitiatedAt!,
      actor.id,
      input.idempotencyKey,
    );
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.final_bill_recalculated",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: input.admissionNumber,
        billNumber: reconciliation.billNumber,
        billTotal: reconciliation.billTotal,
        balanceDue: reconciliation.balanceDue,
      },
    }, tx);
    return { ...reconciliation, paymentMode: admission.paymentMode };
  }, { maxWait: 10000, timeout: 30000 });
  if (result.paymentMode === "hmo") {
    await createAndSubmitHmoClaim(actor, {
      sourceType: "inpatient",
      sourceId: input.admissionNumber,
      idempotencyKey: input.idempotencyKey,
    });
  }
  const { paymentMode: _paymentMode, ...response } = result;
  return response;
}

export async function finalizeInpatientDischarge(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    idempotencyKey: string;
    overrideReason?: string;
    disposition?: "normal" | "referred" | "dama" | "deceased";
    dispositionNotes?: string;
  },
) {
  if (!["nurse", "doctor", "manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to complete inpatient checkout.", "FORBIDDEN");
  }
  const overrideReason = input.overrideReason?.trim() ?? "";
  const canOverride = ["manager", "super_admin"].includes(actor.role) && Boolean(overrideReason);
  if (input.overrideReason?.trim() && !["manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Only a manager or super administrator can override checkout clearance.", "FORBIDDEN");
  }
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    overrideReason,
    disposition: input.disposition ?? "normal",
    dispositionNotes: input.dispositionNotes?.trim() ?? "",
  });
  const completedCheckout = await prisma.admission.findUnique({
    where: { admissionNumber: input.admissionNumber },
    select: { id: true, status: true, checkoutKey: true, checkoutSignature: true, bill: { select: { billNumber: true } } },
  });
  if (!completedCheckout) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
  if (completedCheckout.status === "discharged" && completedCheckout.checkoutKey === input.idempotencyKey) {
    if (completedCheckout.checkoutSignature !== signature) {
      throw new ApiError(409, "This checkout key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    const repeated = await prisma.admission.findUniqueOrThrow({
      where: { id: completedCheckout.id },
      include: admissionInclude,
    });
    return {
      dto: admissionDto(repeated),
      blocked: false as const,
      balanceDue: 0,
      billNumber: completedCheckout.bill?.billNumber ?? "",
    };
  }
  const refreshed = await recalculateInpatientFinalBill(actor, {
    admissionNumber: input.admissionNumber,
    idempotencyKey: `${input.idempotencyKey}:pre-checkout-reconcile`,
  });
  const initialAdmission = await prisma.admission.findUnique({
    where: { admissionNumber: input.admissionNumber },
    select: { paymentMode: true },
  });
  if (!initialAdmission) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
  if (initialAdmission.paymentMode === "hmo") {
    await createAndSubmitHmoClaim(actor, {
      sourceType: "inpatient",
      sourceId: input.admissionNumber,
      idempotencyKey: `${input.idempotencyKey}:hmo-final-discharge`,
    });
  }
  const result = await prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, checkoutKey: true, checkoutSignature: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    if (initial.checkoutKey === input.idempotencyKey) {
      if (initial.checkoutSignature !== signature) {
        throw new ApiError(409, "This checkout key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const repeated = await tx.admission.findUniqueOrThrow({ where: { id: initial.id }, include: admissionInclude });
      return {
        dto: admissionDto(repeated),
        blocked: false as const,
        balanceDue: 0,
        billNumber: refreshed.billNumber,
      };
    }
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || admission.status !== "discharge_initiated") {
      throw new ApiError(409, "Only discharge-pending admissions can be finalized.", "INVALID_ADMISSION_STATE");
    }
    const dischargedAt = new Date();
    const charge = await reconcileInpatientBedCharges(
      tx,
      admission,
      admission.dischargeInitiatedAt ?? dischargedAt,
      actor.id,
      `${input.idempotencyKey}:checkout-reconcile`,
    );
    let netBalanceDue = new Prisma.Decimal(0);
    let balancePaid = new Prisma.Decimal(0);
    let billNumber = charge.billNumber;
    if (admission.paymentMode === "cash") {
      const bill = await tx.bill.findUniqueOrThrow({
        where: { id: admission.billId! },
        include: { payments: true },
      });
      billNumber = bill.billNumber;
      const refundRows = await tx.patientAccountTransaction.aggregate({
        where: { billId: admission.billId!, type: "inpatient_discharge_refund" },
        _sum: { amount: true },
      });
      balancePaid = money(
        bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))
          .sub(refundRows._sum.amount ?? 0),
      );
      netBalanceDue = money(Prisma.Decimal.max(bill.total.sub(balancePaid), 0));
    } else {
      const [patientPayBills, canonicalBill, claim] = await Promise.all([
        tx.bill.findMany({
          where: {
            visitId: admission.visitId,
            status: "pending",
            patientPayConsentAt: { not: null },
            id: { not: admission.billId ?? undefined },
          },
          include: { payments: true },
        }),
        admission.billId
          ? tx.bill.findUnique({ where: { id: admission.billId }, include: { payments: true } })
          : Promise.resolve(null),
        tx.hmoClaim.findUnique({
          where: { sourceKey: `hmo:inpatient:${admission.admissionNumber}` },
          include: { items: { select: { status: true, resolution: true, decision: true, patientShareAmount: true, patientPayBillId: true } } },
        }),
      ]);
      netBalanceDue = patientPayBills.reduce(
        (sum, bill) => sum.add(bill.total.sub(
          bill.payments.reduce((paid, payment) => paid.add(payment.amount), new Prisma.Decimal(0)),
        )),
        new Prisma.Decimal(0),
      );
      if (canonicalBill?.hmoCoverageMode) {
        const canonicalPaid = canonicalBill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
        netBalanceDue = netBalanceDue.add(Prisma.Decimal.max(canonicalBill.patientShareAmount.sub(canonicalPaid), 0));
      }
      const claimCleared = Boolean(claim) &&
        ["approved", "rejected"].includes(claim!.status) &&
        claim!.items.every((item) =>
          item.decision !== null ||
          item.status === "approved" ||
          item.resolution === "cancelled" ||
          item.resolution === "converted_to_patient_pay",
        );
      if (!claimCleared && !canOverride) {
        return {
          dto: null,
          blocked: true as const,
          blockReason: "hmo_clearance",
          balanceDue: Number(netBalanceDue),
          billNumber,
        };
      }
      if (!claimCleared && canOverride) {
        await writeAudit({
          actorId: actor.id,
          action: "inpatient.hmo_discharge_clearance_override",
          entityType: "admission",
          entityId: admission.id,
          metadata: {
            admissionNumber: admission.admissionNumber,
            reason: overrideReason,
            claimNumber: claim?.claimNumber ?? null,
            patientCopayDue: netBalanceDue.toString(),
          },
        }, tx);
      }
    }
    if (netBalanceDue.gt(0)) {
      if (!canOverride) {
        await tx.admission.update({
          where: { id: admission.id },
          data: { netBalanceDue: money(netBalanceDue), balancePaid },
        });
        return {
          dto: null,
          blocked: true as const,
          blockReason: "balance_due",
          balanceDue: Number(netBalanceDue),
          billNumber,
        };
      }
      await writeAudit({
        actorId: actor.id,
        action: "inpatient.final_checkout_override",
        entityType: "admission",
        entityId: admission.id,
        metadata: { admissionNumber: admission.admissionNumber, netBalanceDue: netBalanceDue.toString(), reason: overrideReason },
      }, tx);
    }
    const hmoOverrunParts: string[] = [];
    if (admission.paymentMode === "hmo" && admission.hmoApprovedDays && charge.billableDays > admission.hmoApprovedDays) {
      hmoOverrunParts.push(`actual ${charge.billableDays} days exceeds approved ${admission.hmoApprovedDays} days`);
    }
    if (admission.paymentMode === "hmo" && admission.hmoApprovedTier) {
      const uncovered = charge.segments.filter(({ segment }) => segment.wardTier !== admission.hmoApprovedTier);
      if (uncovered.length > 0) {
        hmoOverrunParts.push(`bed tier ${uncovered.map(({ segment }) => segment.wardTier).join(", ")} exceeds approved tier ${admission.hmoApprovedTier}`);
      }
    }
    const hmoOverrunReason = hmoOverrunParts.length > 0 ? hmoOverrunParts.join("; ") : null;
    await tx.admission.update({
      where: { id: admission.id },
      data: {
        status: "discharged",
        dischargedBy: { connect: { id: actor.id } },
        dischargedAt,
        dischargeDisposition: input.disposition ?? "normal",
        dispositionNotes: input.dispositionNotes?.trim() ?? "",
        netBalanceDue: money(netBalanceDue),
        balancePaid,
        depositApplied: money(Prisma.Decimal.min(admission.depositAmount, balancePaid)),
        hmoOverrunFlag: Boolean(hmoOverrunReason),
        hmoOverrunReason,
        checkoutKey: input.idempotencyKey,
        checkoutSignature: signature,
      },
    });
    await tx.bed.update({ where: { id: admission.bedId }, data: { status: "cleaning" } });
    if (admission.visitId) {
      await tx.visit.update({ where: { id: admission.visitId }, data: { status: "completed", completedAt: dischargedAt } });
      await tx.appointment.updateMany({
        where: { visit: { id: admission.visitId } },
        data: { status: "completed" },
      });
    }
    for (const treatmentOrder of admission.treatmentOrders) {
      if (treatmentOrder.status === "ordered") {
        await tx.inpatientTreatmentOrder.update({
          where: { id: treatmentOrder.id },
          data: { status: "cancelled", cancelledAt: dischargedAt, cancellationReason: "Unadministered at final discharge" },
        });
        await releaseReservations(tx, { inpatientTreatmentOrderId: treatmentOrder.id });
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.final_checkout_completed",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: admission.admissionNumber,
        billableDays: charge.billableDays,
        roomCharge: charge.roomCharge.toString(),
        netBalanceDue: netBalanceDue.toString(),
        hmoOverrunReason,
        overrideReason: canOverride ? overrideReason : null,
      },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return {
      dto: admissionDto(updated),
      blocked: false as const,
      balanceDue: Number(netBalanceDue),
      billNumber,
    };
  });
  return result;
}

export async function cancelInpatientAdmission(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; reason: string; idempotencyKey: string },
) {
  if (!input.reason.trim()) throw new ApiError(400, "A cancellation reason is required.", "CANCELLATION_REASON_REQUIRED");
  if (!["manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Only manager or super-admin can cancel an active admission.", "ADMISSION_CANCELLATION_RESTRICTED");
  }
  const signature = JSON.stringify({ admissionNumber: input.admissionNumber, reason: input.reason.trim() });
  return prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, cancelKey: true, cancelSignature: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    if (initial.cancelKey === input.idempotencyKey) {
      if (initial.cancelSignature !== signature) {
        throw new ApiError(409, "This cancellation key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const repeated = await tx.admission.findUniqueOrThrow({ where: { id: initial.id }, include: admissionInclude });
      return admissionDto(repeated);
    }
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Only active admissions can be cancelled.", "INVALID_ADMISSION_STATE");
    }
    const [labCount, medicationCount] = await Promise.all([
      tx.labRequest.count({ where: { admissionId: admission.id } }),
      tx.medicationOrder.count({ where: { admissionId: admission.id } }),
    ]);
    const clinicalServicesRendered =
      admission.observations.length > 0 ||
      admission.treatmentOrders.some((order) => order.administrations.length > 0) ||
      labCount > 0 ||
      medicationCount > 0;
    for (const treatmentOrder of admission.treatmentOrders) {
      await releaseReservations(tx, { inpatientTreatmentOrderId: treatmentOrder.id });
      await tx.inpatientTreatmentOrder.update({
        where: { id: treatmentOrder.id },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
    }
    if (admission.billId && admission.bill) {
      const paidAmount = admission.bill.payments.reduce(
        (sum, payment) => sum.add(payment.amount),
        new Prisma.Decimal(0),
      );
      const openingItem = admission.bill.items.find((item) => item.sourceId === admission.id);
      if (paidAmount.gt(0) && openingItem) {
        const creditAmount = money(Prisma.Decimal.min(paidAmount, openingItem.lineTotal));
        const account = await tx.patientAccount.upsert({
          where: { patientId: admission.patientId },
          create: { patientId: admission.patientId, balance: creditAmount },
          update: { balance: { increment: creditAmount } },
        });
        await tx.patientAccountTransaction.create({
          data: {
            transactionNumber: accountTransactionNumber(),
            patientId: admission.patientId,
            accountId: account.id,
            type: "CREDIT_UNUSED_SERVICE",
            amount: creditAmount,
            balanceAfter: account.balance,
            billId: admission.billId,
            billItemId: openingItem.id,
            actorId: actor.id,
            reason: input.reason.trim(),
            idempotencyKey: `${input.idempotencyKey}:credit`,
          },
        });
        await tx.billItem.update({
          where: { id: openingItem.id },
          data: {
            status: "cancelled_credited",
            cancelledAt: new Date(),
            cancellationReason: input.reason.trim(),
          },
        });
      }
      await tx.bill.update({
        where: { id: admission.billId },
        data: { status: "cancelled", cancellationReason: input.reason.trim(), cancelledById: actor.id, cancelledAt: new Date() },
      });
    }
    await tx.bed.update({ where: { id: admission.bedId }, data: { status: "cleaning" } });
    await tx.admission.update({
      where: { id: admission.id },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledById: actor.id,
        cancellationReason: input.reason.trim(),
        cancelKey: input.idempotencyKey,
        cancelSignature: signature,
      },
    });
    if (!clinicalServicesRendered && admission.visitId) {
      await tx.visit.update({
        where: { id: admission.visitId },
        data: { status: "cancelled", cancellationReason: input.reason.trim() },
      });
      await tx.appointment.updateMany({
        where: { visit: { id: admission.visitId } },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.admission_cancelled",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: admission.admissionNumber, reason: input.reason.trim(), clinicalServicesRendered },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function updateAdmissionHmoAuthorization(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    preAuthCode: string;
    approvedTier: string;
    approvedDays: number;
    reason?: string;
  },
) {
  const settings = await prisma.hospitalSettings.findUnique({
    where: { id: "default" },
    select: { staffDiscount: true },
  });
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Only active admissions can have HMO authorization updated.", "INVALID_ADMISSION_STATE");
    }
    const updated = await tx.admission.update({
      where: { id: admission.id },
      data: {
        hmoPreAuthCode: input.preAuthCode.trim(),
        hmoApprovedTier: input.approvedTier.trim(),
        hmoApprovedDays: input.approvedDays,
        hmoAuthorizationReason: input.reason?.trim() || "Updated HMO authorization",
        hmoAuthorizedAt: new Date(),
        hmoAuthorizedById: actor.id,
        hmoOverrunFlag: false,
        hmoOverrunReason: null,
        hmoOverrunResolvedAt: new Date(),
        hmoOverrunResolvedById: actor.id,
        hmoOverrunResolutionReason: input.reason?.trim() || "Updated HMO authorization",
      },
      include: admissionInclude,
    });
    if (updated.paymentMode === "hmo" || admission.paymentMode === "hmo") {
      await reconcileInpatientBedCharges(
        tx,
        updated,
        updated.dischargeInitiatedAt ?? new Date(),
        actor.id,
        `hmo-auth:${input.admissionNumber}:${input.approvedDays}`,
        settings?.staffDiscount ? money(settings.staffDiscount) : undefined,
      );
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.hmo_authorization_updated",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: input.admissionNumber,
        preAuthCode: input.preAuthCode.trim(),
        approvedTier: input.approvedTier,
        approvedDays: input.approvedDays,
        reason: input.reason?.trim() || null,
      },
    }, tx);
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 30000 });
}

export async function convertCashAdmissionToHmo(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    payerMode: "hmo";
    preAuthCode: string;
    approvedTier: string;
    approvedDays: number;
    reason: string;
    idempotencyKey: string;
  },
) {
  if (!["manager", "super_admin"].includes(actor.role)) {
    throw new ApiError(403, "Only manager or super-admin can convert an active admission payer.", "PAYER_CONVERSION_RESTRICTED");
  }
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: { patient: { include: { hmoProvider: true } }, visit: true, bill: true },
    });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Only active admissions can be converted.", "INVALID_ADMISSION_STATE");
    }
    if (admission.paymentMode === "hmo") {
      throw new ApiError(409, "The admission is already on HMO payer mode.", "INVALID_PAYER_STATE");
    }
    if (!admission.patient.hmoProvider) {
      throw new ApiError(409, "The patient does not have an HMO provider.", "HMO_PROVIDER_REQUIRED");
    }
    if (
      !admission.hmoAuthorizedById ||
      admission.hmoPreAuthCode !== input.preAuthCode.trim() ||
      admission.hmoApprovedTier !== input.approvedTier.trim() ||
      admission.hmoApprovedDays !== input.approvedDays
    ) {
      throw new ApiError(409, "Approved HMO Desk pre-authorization is required before switching to HMO.", "HMO_PREAUTH_REQUIRED");
    }
    const updated = await tx.admission.update({
      where: { id: admission.id },
      data: {
        paymentMode: "hmo",
        isHmoConverted: false,
        hmoAuthorizationReason: input.reason.trim(),
        hmoAuthorizedAt: new Date(),
      },
      include: admissionInclude,
    });
    if (admission.visit) {
      await tx.visit.update({
        where: { id: admission.visit.id },
        data: { paymentMode: "hmo", isHmoConverted: false, patientPayConsentAt: null, patientPayConsentById: null, patientPayConsentReason: null },
      });
    }
    if (admission.bill) {
      await tx.bill.update({
        where: { id: admission.bill.id },
        data: { status: "hmo_pending", patientPayConsentAt: null, patientPayConsentById: null, patientPayConsentReason: null },
      });
    }
    const reconciled = await tx.admission.findUniqueOrThrow({
      where: { id: admission.id },
      include: admissionInclude,
    });
    if (reconciled.billId) {
      await reconcileInpatientBedCharges(
        tx,
        reconciled,
        reconciled.dischargeInitiatedAt ?? new Date(),
        actor.id,
        `${input.idempotencyKey}:payer-hmo-reconcile`,
      );
      const canonicalBill = await tx.bill.findUnique({
        where: { id: reconciled.billId },
        include: { items: { where: { status: "active" } }, payments: { select: { amount: true } } },
      });
      if (!canonicalBill) throw new ApiError(409, "The canonical inpatient bill could not be found.", "INPATIENT_BILL_NOT_FOUND");
      for (const line of canonicalBill.items) {
        const bedLine = line.sourceDepartment === "inpatient" &&
          (line.sourceId === reconciled.id || line.sourceId?.startsWith(`${reconciled.id}:bed:`));
        if (!bedLine) {
          await tx.billItem.update({
            where: { id: line.id },
            data: {
              hmoDecision: "rejected",
              hmoCoverageMode: "excluded",
              hmoCoveredAmount: 0,
              patientShareAmount: line.lineTotal,
              hmoDecisionNote: "Cash admission converted to HMO; service line remains patient responsibility.",
            },
          });
        }
      }
      const activeItems = await tx.billItem.findMany({
        where: { billId: reconciled.billId, status: "active" },
        select: { lineTotal: true, hmoCoveredAmount: true, patientShareAmount: true, sourceDepartment: true, sourceId: true, hmoCoverageMode: true },
      });
      let hmoCoveredAmount = new Prisma.Decimal(0);
      let patientShareAmount = new Prisma.Decimal(0);
      for (const line of activeItems) {
        const bedLine = line.sourceDepartment === "inpatient" &&
          (line.sourceId === reconciled.id || line.sourceId?.startsWith(`${reconciled.id}:bed:`));
        if (bedLine) {
          hmoCoveredAmount = hmoCoveredAmount.add(line.hmoCoveredAmount);
          patientShareAmount = patientShareAmount.add(line.patientShareAmount);
        } else if (line.hmoCoverageMode) {
          hmoCoveredAmount = hmoCoveredAmount.add(line.hmoCoveredAmount);
          patientShareAmount = patientShareAmount.add(line.patientShareAmount);
        } else {
          patientShareAmount = patientShareAmount.add(line.lineTotal);
        }
      }
      hmoCoveredAmount = money(hmoCoveredAmount);
      patientShareAmount = money(patientShareAmount);
      const paidAmount = money(canonicalBill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)));
      await tx.bill.update({
        where: { id: reconciled.billId },
        data: {
          hmoCoverageMode: "itemized",
          hmoCoveredAmount,
          patientShareAmount,
          hmoAuthorizationCode: input.preAuthCode.trim(),
          hmoDecisionNote: input.reason.trim(),
          status: patientShareAmount.gt(0) ? "hmo_pending" : "billed",
        },
      });
      const refundTarget = money(Prisma.Decimal.max(paidAmount.sub(patientShareAmount), 0));
      if (refundTarget.gt(0)) {
        const refundRows = await tx.patientAccountTransaction.aggregate({
          where: { billId: reconciled.billId, type: "hmo_coverage_refund" },
          _sum: { amount: true },
        });
        const alreadyRefunded = money(refundRows._sum.amount ?? 0);
        const refundDelta = money(Prisma.Decimal.max(refundTarget.sub(alreadyRefunded), 0));
        if (refundDelta.gt(0)) {
          const account = await tx.patientAccount.upsert({
            where: { patientId: reconciled.patientId },
            create: { patient: { connect: { id: reconciled.patientId } }, balance: 0 },
            update: {},
          });
          await tx.patientAccount.update({
            where: { id: account.id },
            data: { balance: { increment: refundDelta } },
          });
          const accountAfter = await tx.patientAccount.findUniqueOrThrow({
            where: { id: account.id },
            select: { balance: true },
          });
          await tx.patientAccountTransaction.create({
            data: {
              transactionNumber: accountTransactionNumber(),
              patient: { connect: { id: reconciled.patientId } },
              account: { connect: { id: account.id } },
              type: "hmo_coverage_refund",
              amount: refundDelta,
              balanceAfter: accountAfter.balance,
              bill: { connect: { id: reconciled.billId } },
              actor: { connect: { id: actor.id } },
              reason: `Cash-to-HMO conversion excess credit for ${reconciled.admissionNumber}`,
              idempotencyKey: `hmo-payer-conversion-refund:${reconciled.billId}:${refundTarget.mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0)}`,
            },
          });
          await writeAudit({
            actorId: actor.id,
            action: "inpatient.cash_to_hmo_payment_credit",
            entityType: "bill",
            entityId: reconciled.billId,
            metadata: {
              admissionNumber: reconciled.admissionNumber,
              paidAmount: paidAmount.toString(),
              patientShareAmount: patientShareAmount.toString(),
              refundAmount: refundDelta.toString(),
            },
          }, tx);
        }
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.payer_converted_to_hmo",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber: input.admissionNumber,
        reason: input.reason.trim(),
        preAuthCode: input.preAuthCode.trim(),
        approvedTier: input.approvedTier.trim(),
        approvedDays: input.approvedDays,
        idempotencyKey: input.idempotencyKey,
      },
    }, tx);
    return admissionDto(updated);
  });
}

export async function convertAdmissionHmoOverrunToPatientPay(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; reason: string; patientConsent: boolean },
) {
  if (!input.reason.trim() || !input.patientConsent) {
    throw new ApiError(400, "Consent and a reason are required for patient-pay conversion.", "PATIENT_PAY_CONSENT_REQUIRED");
  }
  const admission = await prisma.admission.findUnique({ where: { admissionNumber: input.admissionNumber } });
  if (!admission) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
  const updated = await prisma.admission.update({
    where: { id: admission.id },
    data: {
      paymentMode: "cash",
      isHmoConverted: true,
      patientPayConsentAt: new Date(),
      patientPayConsentById: actor.id,
      patientPayConsentReason: input.reason.trim(),
      hmoOverrunFlag: false,
      hmoOverrunResolvedAt: new Date(),
      hmoOverrunResolvedById: actor.id,
      hmoOverrunResolutionReason: input.reason.trim(),
    },
  });
  if (admission.visitId) {
    await prisma.visit.update({
      where: { id: admission.visitId },
      data: {
        paymentMode: "cash",
        isHmoConverted: true,
        patientPayConsentAt: new Date(),
        patientPayConsentById: actor.id,
        patientPayConsentReason: input.reason.trim(),
      },
    });
  }
  await writeAudit({
    actorId: actor.id,
    action: "inpatient.hmo_overrun_converted_to_patient_pay",
    entityType: "admission",
    entityId: admission.id,
    metadata: { admissionNumber: input.admissionNumber, reason: input.reason.trim() },
  });
  return updated;
}

export async function orderInpatientMedication(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    items: Array<{
      productId: string;
      quantity: number;
      dosage?: string;
      route?: string;
      frequency?: string;
      duration?: string;
      notes?: string;
    }>;
    idempotencyKey: string;
  },
) {
  if (input.items.length === 0) throw new ApiError(400, "Add at least one medication.", "EMPTY_MEDICATION_ORDER");
  const result = await prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: { visit: { select: { visitNumber: true } } },
    });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status) || !admission.visit) {
      throw new ApiError(409, "Medication orders require an active admission with a linked visit.", "INVALID_ADMISSION_STATE");
    }
    const prescription = await tx.visitPrescription.create({
      data: {
        visitId: admission.visitId!,
        authoredById: actor.id,
        status: "active",
        items: {
          create: input.items.map((item) => ({
            medication: item.productId,
            instructions: [
              item.dosage?.trim(),
              item.route?.trim(),
              item.frequency?.trim(),
              item.duration?.trim(),
              item.notes?.trim(),
            ].filter(Boolean).join(" · "),
          })),
        },
      },
    });
    return { visitNumber: admission.visit.visitNumber, prescriptionId: prescription.id };
  });
  return createMedicationOrder(actor, {
    visitNumber: result.visitNumber,
    admissionNumber: input.admissionNumber,
    visitPrescriptionId: result.prescriptionId,
    items: input.items,
    idempotencyKey: input.idempotencyKey,
  });
}
