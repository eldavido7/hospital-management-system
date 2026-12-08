import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { money, nextBillNumber } from "@/lib/server/billing";
import { prisma } from "@/lib/server/prisma";

type DbWriter = PrismaTypes.TransactionClient;

const claimInclude = {
  provider: true,
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      patientType: true,
      hmoPolicyNumber: true,
    },
  },
  items: {
    orderBy: { createdAt: "asc" as const },
    include: { patientPayBill: { select: { billNumber: true } } },
  },
  statusHistory: {
    orderBy: { createdAt: "asc" as const },
    include: { actor: { select: { name: true, staffCode: true } } },
  },
  submittedBy: { select: { name: true, staffCode: true } },
  processedBy: { select: { name: true, staffCode: true } },
} satisfies PrismaTypes.HmoClaimInclude;

type ClaimRecord = PrismaTypes.HmoClaimGetPayload<{ include: typeof claimInclude }>;

function claimDto(claim: ClaimRecord) {
  return {
    id: claim.claimNumber,
    providerId: claim.providerId,
    providerName: claim.provider.name,
    patientId: claim.patient.patientNumber,
    patientName: `${claim.patient.firstName} ${claim.patient.lastName}`.trim(),
    policyNumber: claim.patient.hmoPolicyNumber ?? undefined,
    sourceType: claim.sourceType,
    sourceId: claim.sourceId,
    status: claim.status,
    approvalCode: claim.approvalCode ?? undefined,
    approvalAmount: claim.approvalAmount ? Number(claim.approvalAmount) : undefined,
    rejectionReason: claim.rejectionReason ?? undefined,
    notes: claim.notes ?? undefined,
    submittedBy: claim.submittedBy?.name,
    submittedAt: claim.submittedAt?.toISOString(),
    processedBy: claim.processedBy?.name,
    processedAt: claim.processedAt?.toISOString(),
    items: claim.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      submittedAmount: Number(item.submittedAmount),
      approvedAmount: item.approvedAmount ? Number(item.approvedAmount) : undefined,
      status: item.status,
      rejectionReason: item.rejectionReason ?? undefined,
      sourceDepartment: item.sourceDepartment ?? undefined,
      sourceId: item.sourceId ?? undefined,
      resolution: item.resolution,
      resolutionReason: item.resolutionReason ?? undefined,
      patientPayBillId: item.patientPayBill?.billNumber,
    })),
    history: claim.statusHistory.map((entry) => ({
      status: entry.status,
      actor: entry.actor?.name,
      reason: entry.reason ?? undefined,
      createdAt: entry.createdAt.toISOString(),
    })),
    createdAt: claim.createdAt.toISOString(),
  };
}

async function claimSource(
  tx: DbWriter,
  sourceType: "visit" | "lab" | "pharmacy" | "vaccination" | "inpatient",
  sourceId: string,
) {
  if (sourceType === "visit") {
    const visit = await tx.visit.findUnique({
      where: { visitNumber: sourceId },
      include: {
        patient: { include: { hmoProvider: true } },
        doctor: { include: { department: true } },
        bills: { where: { type: "consultation" }, orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!visit) throw new ApiError(404, "Visit source not found.", "CLAIM_SOURCE_NOT_FOUND");
    if (visit.patient.patientType !== "hmo" || !visit.patient.hmoProvider) {
      throw new ApiError(409, "Only completed HMO visits can create claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (visit.paymentMode === "cash" || visit.isHmoConverted) {
      throw new ApiError(409, "Patient-pay converted visits cannot create HMO claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (visit.status !== "completed") {
      throw new ApiError(409, "The visit must be completed before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
    }
    const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" } });
    const department = visit.doctor?.department?.name.toLowerCase();
    const subtotal = visit.bills[0]?.total
      ?? (settings
        ? department === "pediatrics"
          ? settings.pediatricsFee
          : ["cardiology", "orthopedics", "obstetrics & gynecology", "ophthalmology"].includes(department ?? "")
            ? settings.specialistFee
            : settings.generalMedicineFee
        : new Prisma.Decimal(0));
    return {
      providerId: visit.patient.hmoProvider.id,
      patientId: visit.patientId,
      items: [{ description: visit.type ? `Consultation - ${visit.type}` : "Consultation", quantity: 1, unitPrice: subtotal, sourceDepartment: "doctor", sourceId: visit.id }],
    };
  }
  if (sourceType === "lab") {
    const request = await tx.labRequest.findUnique({
      where: { requestNumber: sourceId },
      include: {
        patient: { include: { hmoProvider: true } },
        visit: { select: { paymentMode: true, isHmoConverted: true } },
        items: true,
      },
    });
    if (!request) throw new ApiError(404, "Laboratory source not found.", "CLAIM_SOURCE_NOT_FOUND");
    if (request.patient.patientType !== "hmo" || !request.patient.hmoProvider) {
      throw new ApiError(409, "Only HMO laboratory work can create claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (request.patientPayConsentAt || request.visit?.paymentMode === "cash" || request.visit?.isHmoConverted) {
      throw new ApiError(409, "Patient-pay converted laboratory work cannot create HMO claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (request.status !== "completed") {
      throw new ApiError(409, "The laboratory request must be completed before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
    }
    return {
      providerId: request.patient.hmoProvider.id,
      patientId: request.patientId,
      items: request.items
        .filter((item) => item.authorizationStatus === "approved")
        .map((item) => ({
          description: item.nameSnapshot,
          quantity: 1,
          unitPrice: item.priceSnapshot,
          sourceDepartment: "laboratory",
          sourceId: item.id,
        })),
    };
  }
  if (sourceType === "pharmacy") {
    const order = await tx.medicationOrder.findUnique({
      where: { orderNumber: sourceId },
      include: {
        patient: { include: { hmoProvider: true } },
        visit: { select: { paymentMode: true, isHmoConverted: true } },
        items: true,
      },
    });
    if (!order) throw new ApiError(404, "Pharmacy source not found.", "CLAIM_SOURCE_NOT_FOUND");
    if (order.patient.patientType !== "hmo" || !order.patient.hmoProvider) {
      throw new ApiError(409, "Only HMO pharmacy orders can create claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (order.patientPayConsentAt || order.visit.paymentMode === "cash" || order.visit.isHmoConverted) {
      throw new ApiError(409, "Patient-pay converted pharmacy orders cannot create HMO claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (order.status !== "completed") {
      throw new ApiError(409, "The pharmacy order must be completed before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
    }
    return {
      providerId: order.patient.hmoProvider.id,
      patientId: order.patientId,
      items: order.items
        .filter((item) => item.authorizationStatus !== "rejected" && item.dispensedQuantity.gt(0))
        .map((item) => ({
        description: item.nameSnapshot,
        quantity: item.dispensedQuantity,
        unitPrice: item.unitPrice,
        sourceDepartment: "pharmacy",
        sourceId: item.id,
        })),
    };
  }
  if (sourceType === "vaccination") {
    const order = await tx.vaccinationOrder.findUnique({
      where: { orderNumber: sourceId },
      include: {
        patient: { include: { hmoProvider: true } },
        vaccine: true,
      },
    });
    if (!order) throw new ApiError(404, "Vaccination source not found.", "CLAIM_SOURCE_NOT_FOUND");
    if (order.patient.patientType !== "hmo" || !order.patient.hmoProvider) {
      throw new ApiError(409, "Only HMO vaccinations can create claims.", "CLAIM_SOURCE_NOT_HMO");
    }
    if (order.status !== "completed") {
      throw new ApiError(409, "The vaccination must be completed before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
    }
    return {
      providerId: order.patient.hmoProvider.id,
      patientId: order.patientId,
      items: [{ description: `${order.vaccine.name} - ${order.doseType} dose`, quantity: 1, unitPrice: order.vaccine.price, sourceDepartment: "vaccination", sourceId: order.id }],
    };
  }
  const admission = await tx.admission.findUnique({
    where: { admissionNumber: sourceId },
    include: {
      patient: { include: { hmoProvider: true } },
      treatmentOrders: true,
      bed: true,
    },
  });
  if (!admission) throw new ApiError(404, "Inpatient source not found.", "CLAIM_SOURCE_NOT_FOUND");
  if (admission.patient.patientType !== "hmo" || !admission.patient.hmoProvider) {
    throw new ApiError(409, "Only HMO admissions can create claims.", "CLAIM_SOURCE_NOT_HMO");
  }
  if (admission.status !== "discharged") {
    throw new ApiError(409, "The admission must be discharged before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
  }
  const days = admission.dischargedAt
    ? Math.max(1, Math.ceil((admission.dischargedAt.getTime() - admission.admittedAt.getTime()) / 86400000))
    : 1;
  return {
    providerId: admission.patient.hmoProvider.id,
    patientId: admission.patientId,
    items: [
      {
        description: `Inpatient room - ${days} day(s)`,
        quantity: days,
        unitPrice: admission.bed.dailyRate,
        sourceDepartment: "inpatient",
        sourceId: admission.id,
      },
      ...admission.treatmentOrders.map((order) => ({
        description: order.description,
        quantity: order.quantity,
        unitPrice: order.unitPrice,
        sourceDepartment: "inpatient",
        sourceId: order.id,
      })),
    ],
  };
}

export async function listHmoClaims(status?: "draft" | "submitted" | "approved" | "rejected" | "cancelled") {
  const claims = await prisma.hmoClaim.findMany({
    where: status ? { status } : {},
    include: claimInclude,
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  return claims.map(claimDto);
}

export async function createAndSubmitHmoClaim(
  actor: AuthenticatedUser,
  input: {
    sourceType: "visit" | "lab" | "pharmacy" | "vaccination" | "inpatient";
    sourceId: string;
    idempotencyKey: string;
  },
) {
  const requestSignature = JSON.stringify({
    sourceType: input.sourceType,
    sourceId: input.sourceId,
  });
  return prisma.$transaction(async (tx) => {
    const existing = await tx.hmoClaim.findFirst({
      where: { idempotencyKey: input.idempotencyKey },
      include: claimInclude,
    }).catch(() => null);
    if (existing) {
      if (existing.requestSignature !== requestSignature) {
        throw new ApiError(409, "This claim request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return claimDto(existing);
    }

    const sourceKey = `hmo:${input.sourceType}:${input.sourceId}`;
    const previous = await tx.hmoClaim.findUnique({ where: { sourceKey }, include: claimInclude });
    if (previous) return claimDto(previous);

    const source = await claimSource(tx, input.sourceType, input.sourceId);
    const claimNumber = `HMO-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const itemRows = source.items.map((item) => ({
      description: item.description,
      quantity: new Prisma.Decimal(item.quantity),
      unitPrice: new Prisma.Decimal(item.unitPrice),
      submittedAmount: new Prisma.Decimal(item.unitPrice).mul(item.quantity),
      sourceDepartment: item.sourceDepartment,
      sourceId: item.sourceId,
    }));
    const submittedAmount = itemRows.reduce((total, item) => total.add(item.submittedAmount), new Prisma.Decimal(0));
    const claim = await tx.hmoClaim.create({
      data: {
        claimNumber,
        providerId: source.providerId,
        patientId: source.patientId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceKey,
        status: "submitted",
        submittedById: actor.id,
        submittedAt: new Date(),
        idempotencyKey: input.idempotencyKey,
        requestSignature,
        items: { create: itemRows },
        statusHistory: {
          create: {
            status: "submitted",
            actorId: actor.id,
            reason: "Post-service claim submitted",
            metadata: { submittedAmount: submittedAmount.toString(), sourceKey },
          },
        },
      },
      include: claimInclude,
    });
    await writeAudit({
      actorId: actor.id,
      action: "hmo.claim_submitted",
      entityType: "hmo_claim",
      entityId: claim.id,
      metadata: { claimNumber, sourceType: input.sourceType, sourceId: input.sourceId, submittedAmount: submittedAmount.toString() },
    }, tx);
    return claimDto(claim);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function decideHmoClaim(
  actor: AuthenticatedUser,
  input: {
    claimNumber: string;
    decision: "approve" | "reject";
    approvalCode?: string;
    reason?: string;
    itemIds: string[];
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    claimNumber: input.claimNumber,
    decision: input.decision,
    approvalCode: input.approvalCode?.trim() ?? "",
    reason: input.reason?.trim() ?? "",
    itemIds: [...input.itemIds].sort(),
  });
  return prisma.$transaction(async (tx) => {
    const initial = await tx.hmoClaim.findUnique({
      where: { claimNumber: input.claimNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "HMO claim not found.", "HMO_CLAIM_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "hmo_claims" WHERE "id" = ${initial.id} FOR UPDATE`;
    const claim = await tx.hmoClaim.findUnique({
      where: { claimNumber: input.claimNumber },
      include: claimInclude,
    });
    if (!claim) throw new ApiError(404, "HMO claim not found.", "HMO_CLAIM_NOT_FOUND");
    if (claim.decisionKey === input.idempotencyKey) {
      if (claim.decisionSignature !== signature) {
        throw new ApiError(409, "This claim decision key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return claimDto(claim);
    }
    if (claim.status !== "submitted") {
      throw new ApiError(409, "Only submitted claims can be decided.", "INVALID_CLAIM_STATE");
    }
    if (input.decision === "approve" && !input.approvalCode?.trim()) {
      throw new ApiError(400, "An approval code is required.", "APPROVAL_CODE_REQUIRED");
    }
    if (input.decision === "reject" && !input.reason?.trim()) {
      throw new ApiError(400, "A rejection reason is required.", "REJECTION_REASON_REQUIRED");
    }
    const selected = new Set(input.itemIds);
    if (selected.size === 0) {
      throw new ApiError(400, "Select at least one claim item.", "CLAIM_ITEMS_REQUIRED");
    }
    const selectedItems = claim.items.filter((item) => selected.has(item.id));
    if (selectedItems.length !== selected.size) {
      throw new ApiError(400, "One or more claim items are not part of this claim.", "INVALID_CLAIM_ITEMS");
    }

    if (input.decision === "reject") {
      await tx.hmoClaimItem.updateMany({
        where: { id: { in: [...selected] } },
        data: { status: "rejected", rejectionReason: input.reason!.trim(), approvedAmount: null },
      });
      await tx.hmoClaim.update({
        where: { id: claim.id },
        data: {
          status: "rejected",
          processedById: actor.id,
          processedAt: new Date(),
          rejectionReason: input.reason!.trim(),
          notes: input.reason!.trim(),
          decisionKey: input.idempotencyKey,
          decisionSignature: signature,
        },
      });
    } else {
      let approvalAmount = new Prisma.Decimal(0);
      for (const item of selectedItems) {
        await tx.hmoClaimItem.update({
          where: { id: item.id },
          data: { status: "approved", approvedAmount: item.submittedAmount },
        });
        approvalAmount = approvalAmount.add(item.submittedAmount);
      }
      await tx.hmoClaim.update({
        where: { id: claim.id },
        data: {
          status: "approved",
          processedById: actor.id,
          processedAt: new Date(),
          approvalCode: input.approvalCode!.trim(),
          approvalAmount,
          notes: input.reason?.trim() || null,
          decisionKey: input.idempotencyKey,
          decisionSignature: signature,
        },
      });
    }

    await tx.hmoClaimStatusHistory.create({
      data: {
        claimId: claim.id,
        status: input.decision === "approve" ? "approved" : "rejected",
        actorId: actor.id,
        reason: input.decision === "approve" ? input.reason?.trim() || null : input.reason!.trim(),
        metadata: {
          approvalCode: input.approvalCode?.trim() ?? null,
          itemIds: [...selected],
        },
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: input.decision === "approve" ? "hmo.claim_approved" : "hmo.claim_rejected",
      entityType: "hmo_claim",
      entityId: claim.id,
      metadata: {
        claimNumber: claim.claimNumber,
        approvalCode: input.approvalCode?.trim() ?? null,
        reason: input.reason?.trim() ?? null,
        itemIds: [...selected],
      },
    }, tx);
    const updated = await tx.hmoClaim.findUniqueOrThrow({ where: { id: claim.id }, include: claimInclude });
    return claimDto(updated);
  });
}

export async function resolveRejectedHmoClaimItems(
      actor: AuthenticatedUser,
      input: {
        claimNumber: string;
        itemIds: string[];
        resolution: "cancel" | "patient_pay";
        reason: string;
        patientConsent: boolean;
        idempotencyKey: string;
      },
    ) {
      if (!input.itemIds.length) throw new ApiError(400, "Select at least one rejected claim item.", "CLAIM_ITEMS_REQUIRED");
      const reason = input.reason.trim();
      const signature = JSON.stringify({
        claimNumber: input.claimNumber,
        itemIds: [...input.itemIds].sort(),
        resolution: input.resolution,
        reason,
        patientConsent: input.patientConsent,
      });
      return prisma.$transaction(async (tx) => {
          const initial = await tx.hmoClaim.findUnique({
            where: { claimNumber: input.claimNumber },
            select: { id: true },
          });
          if (!initial) throw new ApiError(404, "HMO claim not found.", "HMO_CLAIM_NOT_FOUND");
          await tx.$queryRaw`SELECT "id" FROM "hmo_claims" WHERE "id" = ${initial.id} FOR UPDATE`;
        const claim = await tx.hmoClaim.findUnique({
          where: { claimNumber: input.claimNumber },
          include: claimInclude,
        });
        if (!claim) throw new ApiError(404, "HMO claim not found.", "HMO_CLAIM_NOT_FOUND");
        if (!reason) throw new ApiError(400, "A resolution reason is required.", "RESOLUTION_REASON_REQUIRED");
        if (input.resolution === "patient_pay" && (!input.patientConsent || claim.patient.patientType !== "hmo")) {
          throw new ApiError(400, "Patient-pay conversion requires documented consent from an HMO patient.", "HMO_PATIENT_PAY_CONSENT_REQUIRED");
        }
        const selected = claim.items.filter((item) => input.itemIds.includes(item.id));
        if (selected.length !== new Set(input.itemIds).size) {
          throw new ApiError(400, "A selected item does not belong to this HMO claim.", "INVALID_CLAIM_ITEMS");
        }
        const expectedResolution = input.resolution === "patient_pay" ? "converted_to_patient_pay" : "cancelled";
        const retried = selected.every((item) =>
          item.status === "rejected" &&
          item.resolution === expectedResolution &&
          item.resolutionKey === input.idempotencyKey &&
          item.resolutionReason === reason,
        );
        if (retried) {
          if (input.resolution === "patient_pay") {
            const billIds = new Set(selected.map((item) => item.patientPayBillId));
            if (billIds.size !== 1 || billIds.has(null)) {
              throw new ApiError(409, "This HMO claim conversion key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
            }
          }
          return claimDto(claim);
        }
        if (claim.status !== "rejected" || selected.some((item) => item.status !== "rejected" || item.resolution !== "unresolved")) {
          throw new ApiError(409, "Only unresolved rejected HMO claim items can be resolved.", "CLAIM_ITEMS_ALREADY_RESOLVED");
        }

        let visitId: string | null = null;
        const patientPayAt = input.resolution === "patient_pay" ? new Date() : null;
        if (claim.sourceType === "visit") {
          const visit = await tx.visit.findUnique({
            where: { visitNumber: claim.sourceId },
            select: { id: true, patientId: true },
          });
          if (!visit || visit.patientId !== claim.patientId) {
            throw new ApiError(409, "The rejected claim no longer matches its visit source.", "CLAIM_SOURCE_MISMATCH");
          }
          visitId = visit.id;
          if (input.resolution === "patient_pay") {
            await tx.visit.update({
              where: { id: visit.id },
              data: {
                paymentMode: "cash",
                isHmoConverted: true,
                patientPayConsentAt: patientPayAt,
                patientPayConsentById: actor.id,
                patientPayConsentReason: reason,
              },
            });
          }
        } else if (claim.sourceType === "lab") {
          const request = await tx.labRequest.findUnique({
            where: { requestNumber: claim.sourceId },
            select: { id: true, patientId: true, visitId: true },
          });
          if (!request || request.patientId !== claim.patientId) {
            throw new ApiError(409, "The rejected claim no longer matches its laboratory source.", "CLAIM_SOURCE_MISMATCH");
          }
          visitId = request.visitId;
          const sourceIds = selected.map((item) => item.sourceId);
          if (sourceIds.some((sourceId) => !sourceId)) {
            throw new ApiError(409, "A rejected laboratory claim item has no source item link.", "CLAIM_SOURCE_ITEM_MISSING");
          }
          const updated = await tx.labRequestItem.updateMany({
            where: { id: { in: sourceIds as string[] }, labRequestId: request.id },
            data: input.resolution === "patient_pay"
              ? {
                  rejectionResolution: "converted_to_patient_pay",
                  resolvedById: actor.id,
                  resolvedAt: patientPayAt,
                  resolutionKey: input.idempotencyKey,
                  resolutionReason: reason,
                  patientPayConsentAt: patientPayAt,
                  patientPayConsentById: actor.id,
                  patientPayConsentReason: reason,
                }
              : {
                  rejectionResolution: "cancelled_by_doctor",
                  resolvedById: actor.id,
                  resolvedAt: new Date(),
                  resolutionKey: input.idempotencyKey,
                  resolutionReason: reason,
                },
          });
          if (updated.count !== selected.length) {
            throw new ApiError(409, "A laboratory claim source item could not be resolved.", "CLAIM_SOURCE_ITEM_MISMATCH");
          }
        } else if (claim.sourceType === "pharmacy") {
          const order = await tx.medicationOrder.findUnique({
            where: { orderNumber: claim.sourceId },
            select: { id: true, patientId: true, visitId: true },
          });
          if (!order || order.patientId !== claim.patientId) {
            throw new ApiError(409, "The rejected claim no longer matches its pharmacy source.", "CLAIM_SOURCE_MISMATCH");
          }
          visitId = order.visitId;
          const sourceIds = selected.map((item) => item.sourceId);
          if (sourceIds.some((sourceId) => !sourceId)) {
            throw new ApiError(409, "A rejected pharmacy claim item has no source item link.", "CLAIM_SOURCE_ITEM_MISSING");
          }
          const updated = await tx.medicationOrderItem.updateMany({
            where: { id: { in: sourceIds as string[] }, orderId: order.id },
            data: input.resolution === "patient_pay"
              ? {
                  rejectionResolution: "converted_to_patient_pay",
                  resolvedById: actor.id,
                  resolvedAt: patientPayAt,
                  resolutionKey: input.idempotencyKey,
                  resolutionReason: reason,
                  patientPayConsentAt: patientPayAt,
                  patientPayConsentById: actor.id,
                  patientPayConsentReason: reason,
                }
              : {
                  rejectionResolution: "cancelled",
                  resolvedById: actor.id,
                  resolvedAt: new Date(),
                  resolutionKey: input.idempotencyKey,
                  resolutionReason: reason,
                },
          });
          if (updated.count !== selected.length) {
            throw new ApiError(409, "A pharmacy claim source item could not be resolved.", "CLAIM_SOURCE_ITEM_MISMATCH");
          }
        } else if (claim.sourceType === "vaccination") {
          const order = await tx.vaccinationOrder.findUnique({
            where: { orderNumber: claim.sourceId },
            select: { patientId: true, visitId: true },
          });
          if (!order || order.patientId !== claim.patientId) {
            throw new ApiError(409, "The rejected claim no longer matches its vaccination source.", "CLAIM_SOURCE_MISMATCH");
          }
          visitId = order.visitId;
        } else if (claim.sourceType === "inpatient") {
          const admission = await tx.admission.findUnique({
            where: { admissionNumber: claim.sourceId },
            select: { patientId: true, visitId: true },
          });
          if (!admission || admission.patientId !== claim.patientId) {
            throw new ApiError(409, "The rejected claim no longer matches its inpatient source.", "CLAIM_SOURCE_MISMATCH");
          }
          visitId = admission.visitId;
        } else {
          throw new ApiError(409, "This HMO claim source does not support patient-pay resolution.", "UNSUPPORTED_CLAIM_SOURCE");
        }

        let billId: string | null = null;
        if (input.resolution === "patient_pay") {
          const billType = claim.sourceType === "visit"
            ? "consultation"
            : claim.sourceType === "lab"
              ? "laboratory"
              : claim.sourceType === "pharmacy"
                ? "pharmacy"
                : claim.sourceType === "vaccination"
                  ? "vaccination"
                  : "inpatient";
          const total = money(selected.reduce((sum, item) => sum.add(item.submittedAmount), new Prisma.Decimal(0)));
          const bill = await tx.bill.create({
            data: {
              billNumber: await nextBillNumber(tx),
              patientId: claim.patientId,
              visitId,
              sourceKey: `hmo-claim-patient-pay:${claim.id}:${input.idempotencyKey}`,
              originalHmoClaimId: claim.id,
              type: billType,
              status: "pending",
              patientPayConsentAt: patientPayAt,
              patientPayConsentById: actor.id,
              patientPayConsentReason: reason,
              subtotal: total,
              total,
              createdById: actor.id,
              items: {
                create: selected.map((item) => ({
                  description: item.description,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  lineTotal: item.submittedAmount,
                  sourceDepartment: item.sourceDepartment,
                  sourceId: item.sourceId,
                })),
              },
            },
            select: { id: true },
          });
          billId = bill.id;
        }

        const updatedItems = await tx.hmoClaimItem.updateMany({
          where: { id: { in: selected.map((item) => item.id) }, status: "rejected", resolution: "unresolved" },
          data: {
            resolution: expectedResolution,
            resolutionKey: input.idempotencyKey,
            resolutionReason: reason,
            resolvedAt: new Date(),
            resolvedById: actor.id,
            patientPayBillId: billId,
          },
        });
        if (updatedItems.count !== selected.length) {
          throw new ApiError(409, "One or more rejected claim items were resolved by another user.", "CLAIM_ITEMS_ALREADY_RESOLVED");
        }
        await tx.hmoClaimStatusHistory.create({
          data: {
            claimId: claim.id,
            status: "rejected",
            actorId: actor.id,
            reason,
            metadata: {
              resolution: input.resolution,
              itemIds: selected.map((item) => item.id),
              patientPayBillId: billId,
              patientConsent: input.resolution === "patient_pay",
            },
          },
        });
        await writeAudit({
          actorId: actor.id,
          action: input.resolution === "patient_pay"
            ? "hmo.claim_items_converted_to_patient_pay"
            : "hmo.claim_items_cancelled",
          entityType: "hmo_claim",
          entityId: claim.id,
          metadata: {
            claimNumber: claim.claimNumber,
            itemIds: selected.map((item) => item.id),
            billId,
            reason,
            patientConsent: input.resolution === "patient_pay",
          },
        }, tx);
        const updated = await tx.hmoClaim.findUniqueOrThrow({ where: { id: claim.id }, include: claimInclude });
        return claimDto(updated);
      }, { maxWait: 10000, timeout: 20000 });
    }
