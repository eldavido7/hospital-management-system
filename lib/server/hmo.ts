import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { calculateHmoCoverage, money, nextBillNumber } from "@/lib/server/billing";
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
    include: {
      patientPayBill: {
        select: {
          billNumber: true,
          payments: { select: { amount: true } },
        },
      },
    },
  },
  statusHistory: {
    orderBy: { createdAt: "asc" as const },
    include: { actor: { select: { name: true, staffCode: true } } },
  },
  submittedBy: { select: { name: true, staffCode: true } },
  processedBy: { select: { name: true, staffCode: true } },
} satisfies PrismaTypes.HmoClaimInclude;

type ClaimRecord = PrismaTypes.HmoClaimGetPayload<{ include: typeof claimInclude }>;

function claimDto(claim: ClaimRecord, sourcePaidAmount = 0) {
  const linkedBills = new Map<string, number>();
  for (const item of claim.items) {
    if (!item.patientPayBill) continue;
    const paid = Number(money(item.patientPayBill.payments.reduce(
      (sum, payment) => sum.add(payment.amount),
      new Prisma.Decimal(0),
    )));
    linkedBills.set(item.patientPayBill.billNumber, paid);
  }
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
    coverageMode: claim.coverageMode ?? undefined,
    hmoCoveredAmount: Number(claim.hmoCoveredAmount),
    patientShareAmount: Number(claim.patientShareAmount),
    alreadyPaidAmount: linkedBills.size
      ? [...linkedBills.values()].reduce((sum, paid) => sum + paid, 0)
      : sourcePaidAmount,
    authorizationCode: claim.authorizationCode ?? undefined,
    decisionNote: claim.decisionNote ?? undefined,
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
      decision: item.decision ?? undefined,
      coverageMode: item.coverageMode ?? undefined,
      coveragePercent: item.coveragePercent === null ? undefined : Number(item.coveragePercent),
      hmoCoveredAmount: Number(item.hmoCoveredAmount),
      patientShareAmount: Number(item.patientShareAmount),
      patientPaidAmount: item.patientPayBill
        ? Number(money(item.patientPayBill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))))
        : 0,
      decisionNote: item.decisionNote ?? undefined,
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
        bills: {
          where: { type: "consultation" },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { items: { where: { status: "active" } } },
        },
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
    const visitBill = visit.bills[0];
    const subtotal = visitBill?.total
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
      items: [{
        description: visit.type ? `Consultation - ${visit.type}` : "Consultation",
        quantity: 1,
        unitPrice: visitBill?.hmoCoverageMode ? visitBill.hmoCoveredAmount : subtotal,
        lineTotal: visitBill?.hmoCoverageMode ? visitBill.hmoCoveredAmount : subtotal,
        sourceDepartment: "doctor",
        sourceId: visit.id,
      }],
    };
  }
  if (sourceType === "lab") {
    const request = await tx.labRequest.findUnique({
      where: { requestNumber: sourceId },
      include: {
        patient: { include: { hmoProvider: true } },
        visit: { select: { paymentMode: true, isHmoConverted: true } },
        items: true,
        bill: { select: { hmoCoverageMode: true, items: { where: { status: "active" }, select: { sourceId: true, hmoCoveredAmount: true } } } },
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
        .filter((item) => item.authorizationStatus === "approved" &&
          (!request.bill?.hmoCoverageMode || request.bill.items.find((line) => line.sourceId === item.id)?.hmoCoveredAmount.gt(0)))
        .map((item) => ({
          description: item.nameSnapshot,
          quantity: 1,
          unitPrice: item.priceSnapshot,
          lineTotal: request.bill?.hmoCoverageMode
            ? request.bill.items.find((line) => line.sourceId === item.id)?.hmoCoveredAmount ?? new Prisma.Decimal(0)
            : item.priceSnapshot,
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
        bill: { select: { hmoCoverageMode: true, items: { where: { status: "active" }, select: { sourceId: true, hmoCoveredAmount: true } } } },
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
        .filter((item) => item.authorizationStatus !== "rejected" && item.dispensedQuantity.gt(0) &&
          (!order.bill?.hmoCoverageMode || order.bill.items.find((line) => line.sourceId === item.id)?.hmoCoveredAmount.gt(0)))
        .map((item) => ({
        description: item.nameSnapshot,
        quantity: item.dispensedQuantity,
        unitPrice: item.unitPrice,
        lineTotal: order.bill?.hmoCoverageMode
          ? order.bill.items.find((line) => line.sourceId === item.id)?.hmoCoveredAmount ?? new Prisma.Decimal(0)
          : undefined,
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
        bill: { select: { hmoCoverageMode: true, hmoCoveredAmount: true } },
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
      items: [{
        description: `${order.vaccine.name} - ${order.doseType} dose`,
        quantity: 1,
        unitPrice: order.bill?.hmoCoverageMode ? order.bill.hmoCoveredAmount : order.vaccine.price,
        lineTotal: order.bill?.hmoCoverageMode ? order.bill.hmoCoveredAmount : undefined,
        sourceDepartment: "vaccination",
        sourceId: order.id,
      }],
    };
  }
  const admission = await tx.admission.findUnique({
    where: { admissionNumber: sourceId },
    include: {
      patient: { include: { hmoProvider: true } },
      bed: true,
      bill: { include: { items: { where: { status: "active" } } } },
    },
  });
  if (!admission) throw new ApiError(404, "Inpatient source not found.", "CLAIM_SOURCE_NOT_FOUND");
  if (admission.patient.patientType !== "hmo" || !admission.patient.hmoProvider) {
    throw new ApiError(409, "Only HMO admissions can create claims.", "CLAIM_SOURCE_NOT_HMO");
  }
  if (!["discharge_initiated", "discharged"].includes(admission.status)) {
    throw new ApiError(409, "The admission must have an initiated discharge before claim submission.", "CLAIM_SOURCE_NOT_COMPLETE");
  }
  if (!admission.bill) throw new ApiError(409, "The admission does not have a final bill.", "INPATIENT_BILL_NOT_FOUND");
  if (admission.bill.items.length === 0) throw new ApiError(409, "The final inpatient bill has no claimable items.", "EMPTY_INPATIENT_CLAIM");
  return {
    providerId: admission.patient.hmoProvider.id,
    patientId: admission.patientId,
    items: (() => {
      let coveredBedDaysRemaining = admission.hmoApprovedDays ?? 0;
      return admission.bill.items.flatMap((item) => {
        const isBedLine = item.sourceDepartment === "inpatient" &&
          (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`));
        if (!isBedLine) {
          return [{
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: admission.bill!.hmoCoverageMode ? item.hmoCoveredAmount : item.lineTotal,
            sourceDepartment: item.sourceDepartment,
            sourceId: item.sourceId,
          }];
        }
        const lineDays = Math.trunc(Number(item.quantity));
        const coveredDays = Math.min(Math.max(0, coveredBedDaysRemaining), lineDays);
        coveredBedDaysRemaining -= coveredDays;
        if (coveredDays <= 0) return [];
        return [{
          description: item.description,
          quantity: new Prisma.Decimal(coveredDays),
          unitPrice: item.unitPrice,
          lineTotal: money(item.unitPrice.mul(coveredDays)),
          sourceDepartment: item.sourceDepartment,
          sourceId: item.sourceId,
        }];
      });
    })(),
  };
}

async function findClaimBill(
  tx: DbWriter,
  sourceType: string,
  sourceId: string,
) {
  let billId: string | null = null;
  if (sourceType === "visit") {
    const visit = await tx.visit.findUnique({
      where: { visitNumber: sourceId },
      select: { bills: { where: { type: "consultation" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true } } },
    });
    billId = visit?.bills[0]?.id ?? null;
  } else if (sourceType === "lab") {
    billId = (await tx.labRequest.findUnique({ where: { requestNumber: sourceId }, select: { billId: true } }))?.billId ?? null;
  } else if (sourceType === "pharmacy") {
    billId = (await tx.medicationOrder.findUnique({ where: { orderNumber: sourceId }, select: { billId: true } }))?.billId ?? null;
  } else if (sourceType === "vaccination") {
    billId = (await tx.vaccinationOrder.findUnique({ where: { orderNumber: sourceId }, select: { billId: true } }))?.billId ?? null;
  } else if (sourceType === "inpatient") {
    billId = (await tx.admission.findUnique({ where: { admissionNumber: sourceId }, select: { billId: true } }))?.billId ?? null;
  } else {
    throw new ApiError(409, "This HMO claim source type has no canonical bill mapping.", "UNSUPPORTED_CLAIM_SOURCE");
  }
  if (!billId) return null;
  return tx.bill.findUnique({
    where: { id: billId },
    include: {
      items: { where: { status: "active" } },
      payments: { select: { amount: true } },
    },
  });
}

export async function listHmoClaims(status?: "draft" | "submitted" | "approved" | "rejected" | "cancelled") {
  const claims = await prisma.hmoClaim.findMany({
    where: status ? { status } : {},
    include: claimInclude,
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });
  return Promise.all(claims.map(async (claim) => {
    if (!["visit", "lab", "pharmacy", "vaccination", "inpatient"].includes(claim.sourceType)) return claimDto(claim);
    const bill = await findClaimBill(prisma, claim.sourceType, claim.sourceId);
    const paid = bill?.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)) ?? new Prisma.Decimal(0);
    return claimDto(claim, Number(money(paid)));
  }));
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
    if (previous && input.sourceType !== "inpatient") return claimDto(previous);

    const source = await claimSource(tx, input.sourceType, input.sourceId);
    if (input.sourceType === "visit") {
      const visit = await tx.visit.findUnique({
        where: { visitNumber: input.sourceId },
        select: { id: true, patientId: true },
      });
      if (!visit) throw new ApiError(404, "Visit source not found.", "CLAIM_SOURCE_NOT_FOUND");
      const existingBill = await tx.bill.findUnique({ where: { sourceKey: `consultation:${visit.id}` }, select: { id: true } });
      if (!existingBill) {
        const amount = money(source.items.reduce((sum, item) =>
          sum.add("lineTotal" in item && item.lineTotal !== undefined
            ? new Prisma.Decimal(item.lineTotal)
            : new Prisma.Decimal(item.unitPrice).mul(item.quantity)),
        new Prisma.Decimal(0)));
        const billNumber = await nextBillNumber(tx);
        await tx.bill.create({
          data: {
            billNumber,
            patient: { connect: { id: visit.patientId } },
            visit: { connect: { id: visit.id } },
            sourceKey: `consultation:${visit.id}`,
            type: "consultation",
            status: "hmo_pending",
            subtotal: amount,
            total: amount,
            createdBy: { connect: { id: actor.id } },
            items: {
              create: source.items.map((item) => ({
                description: item.description,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                lineTotal: "lineTotal" in item && item.lineTotal !== undefined
                  ? new Prisma.Decimal(item.lineTotal)
                  : new Prisma.Decimal(item.unitPrice).mul(item.quantity),
                sourceDepartment: item.sourceDepartment,
                sourceId: item.sourceId,
              })),
            },
          },
        });
      }
    }
    const itemRows = source.items.map((item) => ({
      description: item.description,
      quantity: new Prisma.Decimal(item.quantity),
      unitPrice: new Prisma.Decimal(item.unitPrice),
      submittedAmount: "lineTotal" in item && item.lineTotal !== undefined
        ? new Prisma.Decimal(item.lineTotal)
        : new Prisma.Decimal(item.unitPrice).mul(item.quantity),
      sourceDepartment: item.sourceDepartment,
      sourceId: item.sourceId,
    }));
    const submittedAmount = itemRows.reduce((total, item) => total.add(item.submittedAmount), new Prisma.Decimal(0));
    if (!itemRows.length) {
      throw new ApiError(409, "The HMO source has no HMO-covered amount to submit.", "EMPTY_HMO_COVERAGE");
    }
    if (previous) {
      const currentItems = [...previous.items];
      const matchedRows = new Map<number, string>();
      let changed = previous.status === "cancelled";
      const matchedItemIds = new Set<string>();
      for (const [rowIndex, row] of itemRows.entries()) {
        const existingItem = currentItems.find((item) =>
          !matchedItemIds.has(item.id) &&
          item.sourceId === row.sourceId &&
          item.sourceDepartment === row.sourceDepartment &&
          (row.sourceId != null || item.description === row.description),
        );
        if (!existingItem) {
          changed = true;
          continue;
        }
        matchedItemIds.add(existingItem.id);
        matchedRows.set(rowIndex, existingItem.id);
        if (
          existingItem.description !== row.description ||
          !existingItem.quantity.equals(row.quantity) ||
          !existingItem.unitPrice.equals(row.unitPrice) ||
          !existingItem.submittedAmount.equals(row.submittedAmount)
        ) changed = true;
      }
      if (currentItems.some((item) => !matchedItemIds.has(item.id) && item.resolution !== "converted_to_patient_pay")) changed = true;
      if (!changed) return claimDto(previous);
      if (previous.status !== "submitted") {
        throw new ApiError(409, "This HMO claim is already processed. Use a formal claim adjustment or admin reversal.", "LOCKED_HMO_CLAIM");
      }

      for (const [rowIndex, row] of itemRows.entries()) {
        const existingItem = currentItems.find((item) => item.id === matchedRows.get(rowIndex));
        if (existingItem) {
          if (existingItem.resolution === "converted_to_patient_pay") continue;
          await tx.hmoClaimItem.update({
            where: { id: existingItem.id },
            data: {
              ...row,
              status: "submitted",
              approvedAmount: null,
              rejectionReason: null,
              resolution: "unresolved",
              resolutionKey: null,
              resolutionReason: null,
              resolvedAt: null,
              resolvedBy: { disconnect: true },
            },
          });
        } else {
          await tx.hmoClaimItem.create({
            data: {
              claim: { connect: { id: previous.id } },
              ...row,
            },
          });
        }
      }
      for (const item of currentItems) {
        if (matchedItemIds.has(item.id) || item.resolution === "converted_to_patient_pay") continue;
        await tx.hmoClaimItem.update({
          where: { id: item.id },
          data: {
            status: "rejected",
            approvedAmount: null,
            rejectionReason: "Removed from the reconciled inpatient final bill.",
            resolution: "cancelled",
            resolutionReason: "Removed from the reconciled inpatient final bill.",
            resolvedAt: new Date(),
          },
        });
      }
      const reopened = await tx.hmoClaim.update({
        where: { id: previous.id },
        data: {
          status: "submitted",
          submittedBy: { connect: { id: actor.id } },
          submittedAt: new Date(),
          processedBy: { disconnect: true },
          processedAt: null,
          approvalCode: null,
          approvalAmount: null,
          rejectionReason: null,
          idempotencyKey: input.idempotencyKey,
          requestSignature,
          statusHistory: {
            create: {
              status: "submitted",
              actor: { connect: { id: actor.id } },
              reason: "Inpatient final bill changed; resubmitted for discharge clearance.",
              metadata: { submittedAmount: submittedAmount.toString(), sourceKey },
            },
          },
        },
        include: claimInclude,
      });
      await writeAudit({
        actorId: actor.id,
        action: "hmo.inpatient_discharge_claim_reconciled",
        entityType: "hmo_claim",
        entityId: reopened.id,
        metadata: { claimNumber: reopened.claimNumber, submittedAmount: submittedAmount.toString() },
      }, tx);
      return claimDto(reopened);
    }

    const claimNumber = `HMO-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const claim = await tx.hmoClaim.create({
      data: {
        claimNumber,
        provider: { connect: { id: source.providerId } },
        patient: { connect: { id: source.patientId } },
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceKey,
        status: "submitted",
        submittedBy: { connect: { id: actor.id } },
        submittedAt: new Date(),
        idempotencyKey: input.idempotencyKey,
        requestSignature,
        items: { create: itemRows },
        statusHistory: {
          create: {
            status: "submitted",
            actor: { connect: { id: actor.id } },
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
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    itemCoverage?: Array<{
      itemId: string;
      mode: "full" | "percentage" | "fixed" | "excluded";
      percentage?: number;
      fixedAmount?: number;
      note?: string;
    }>;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    claimNumber: input.claimNumber,
    decision: input.decision,
    approvalCode: input.approvalCode?.trim() ?? "",
    reason: input.reason?.trim() ?? "",
    itemIds: [...input.itemIds].sort(),
    coverageMode: input.coverageMode ?? "full",
    percentage: input.percentage ?? null,
    fixedAmount: input.fixedAmount ?? null,
    itemCoverage: input.itemCoverage ?? [],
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
    if (input.decision === "approve" && selectedItems.length !== claim.items.filter((item) => item.status === "submitted" && item.resolution === "unresolved").length) {
      throw new ApiError(400, "Decide coverage for every unresolved claim item together.", "INCOMPLETE_CLAIM_COVERAGE");
    }
    if (selectedItems.some((item) => item.status !== "submitted" || item.resolution !== "unresolved")) {
      throw new ApiError(409, "Only unresolved submitted claim items can be decided.", "INVALID_CLAIM_ITEMS_STATE");
    }

    let decidedCoveredAmount = new Prisma.Decimal(0);
    let decidedPatientAmount = new Prisma.Decimal(0);
    let decidedStatus: "approved" | "rejected" = "rejected";
    let decidedLineAudit: Array<{ itemId: string; hmoCoveredAmount: string; patientShareAmount: string; mode: string }> = [];
    if (input.decision === "reject") {
      await tx.hmoClaimItem.updateMany({
        where: { id: { in: [...selected] } },
        data: { status: "rejected", rejectionReason: input.reason!.trim(), approvedAmount: null },
      });
      await tx.hmoClaim.update({
        where: { id: claim.id },
        data: {
          status: "rejected",
          processedBy: { connect: { id: actor.id } },
          processedAt: new Date(),
          rejectionReason: input.reason!.trim(),
          notes: input.reason!.trim(),
          decisionKey: input.idempotencyKey,
          decisionSignature: signature,
        },
      });
    } else {
      const itemCoverageById = new Map((input.itemCoverage ?? []).map((item) => [item.itemId, item]));
      if (itemCoverageById.size !== (input.itemCoverage ?? []).length ||
        [...itemCoverageById.keys()].some((itemId) => !selected.has(itemId))) {
        throw new ApiError(400, "Item coverage must reference selected claim items exactly once.", "INVALID_ITEM_COVERAGE");
      }
      const allocation = calculateHmoCoverage({
        mode: input.coverageMode ?? "full",
        percentage: input.percentage,
        fixedAmount: input.fixedAmount,
        note: input.reason,
        lines: selectedItems.map((item) => {
          const itemCoverage = itemCoverageById.get(item.id);
          return {
            id: item.id,
            amount: item.submittedAmount,
            mode: itemCoverage?.mode,
            percentage: itemCoverage?.percentage,
            fixedAmount: itemCoverage?.fixedAmount,
            note: itemCoverage?.note,
          };
        }),
      });
      decidedLineAudit = allocation.lines.map((line) => ({
        itemId: line.id,
        hmoCoveredAmount: line.hmoCoveredAmount.toString(),
        patientShareAmount: line.patientShareAmount.toString(),
        mode: line.coverageMode,
      }));
      if (allocation.hmoCoveredAmount.gt(0) && !input.approvalCode?.trim()) {
        throw new ApiError(400, "An authorization code is required when HMO coverage is approved.", "APPROVAL_CODE_REQUIRED");
      }
      const bill = await findClaimBill(tx, claim.sourceType, claim.sourceId);
      if (!bill) throw new ApiError(409, "The canonical HMO bill could not be found.", "SOURCE_BILL_NOT_FOUND");
      const billItems = bill.items;
      if (billItems.length === 0) throw new ApiError(409, "The canonical HMO bill has no active line items.", "EMPTY_SOURCE_BILL");
      const sourceCoverage = new Map(allocation.lines.flatMap((line) => {
        const sourceId = selectedItems.find((item) => item.id === line.id)?.sourceId;
        return sourceId ? [[sourceId, line] as const] : [];
      }));
      const grossAmounts = billItems.map((item) =>
        bill.subtotal.isZero() ? new Prisma.Decimal(0) : money(item.lineTotal.mul(bill.total).div(bill.subtotal)),
      );
      if (grossAmounts.length > 0) {
        const remainder = money(bill.total.sub(grossAmounts.slice(0, -1).reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0))));
        grossAmounts[grossAmounts.length - 1] = remainder;
      }
      const billAllocation = calculateHmoCoverage({
        mode: "itemized",
        note: input.reason,
        lines: billItems.map((item, index) => {
          let sourceSplit = item.sourceId ? sourceCoverage.get(item.sourceId) : undefined;
          if (!sourceSplit && billItems.length === 1 && allocation.lines.length === 1) sourceSplit = allocation.lines[0];
          const amount = grossAmounts[index];
          const priorHmoCovered = bill.hmoCoverageMode ? item.hmoCoveredAmount : amount;
          const fixedAmount = sourceSplit && sourceSplit.amount.gt(0)
            ? money(priorHmoCovered.mul(sourceSplit.hmoCoveredAmount).div(sourceSplit.amount))
            : priorHmoCovered;
          return {
            id: item.id,
            amount,
            mode: "fixed" as const,
            fixedAmount,
            note: input.reason?.trim(),
          };
        }),
      });
      const paidAmount = money(bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)));
      const refundAmount = money(Prisma.Decimal.max(paidAmount.sub(billAllocation.patientShareAmount), 0));
      if (refundAmount.gt(0)) {
        const account = await tx.patientAccount.upsert({
          where: { patientId: claim.patientId },
          create: { patient: { connect: { id: claim.patientId } }, balance: 0 },
          update: {},
        });
        await tx.patientAccount.update({
          where: { id: account.id },
          data: { balance: { increment: refundAmount } },
        });
        const accountAfter = await tx.patientAccount.findUniqueOrThrow({
          where: { id: account.id },
          select: { balance: true },
        });
        await tx.patientAccountTransaction.create({
          data: {
            transactionNumber: `HMO-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
            patient: { connect: { id: claim.patientId } },
            account: { connect: { id: account.id } },
            type: "hmo_coverage_refund",
            amount: refundAmount,
            balanceAfter: accountAfter.balance,
            bill: { connect: { id: bill.id } },
            actor: { connect: { id: actor.id } },
            reason: `HMO coverage adjustment for ${claim.claimNumber}`,
            idempotencyKey: `hmo-coverage-refund:${claim.id}:${input.idempotencyKey}`,
          },
        });
        await writeAudit({
          actorId: actor.id,
          action: "hmo.coverage_patient_refund",
          entityType: "bill",
          entityId: bill.id,
          metadata: {
            claimNumber: claim.claimNumber,
            previousPaidAmount: paidAmount.toString(),
            newPatientShareAmount: billAllocation.patientShareAmount.toString(),
            refundAmount: refundAmount.toString(),
          },
        }, tx);
      }
      const patientPayBillId = bill.id;
      for (const line of billAllocation.lines) {
        await tx.billItem.update({
          where: { id: line.id },
          data: {
            hmoDecision: line.decision,
            hmoCoverageMode: line.coverageMode,
            hmoCoveragePercent: line.coveragePercent,
            hmoCoveredAmount: line.hmoCoveredAmount,
            patientShareAmount: line.patientShareAmount,
            hmoDecisionNote: line.decisionNote,
          },
        });
      }
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: billAllocation.patientShareAmount.isZero()
            ? "billed"
            : paidAmount.gte(billAllocation.patientShareAmount) ? "paid" : "pending",
          hmoCoverageMode: input.coverageMode ?? "full",
          hmoCoveredAmount: billAllocation.hmoCoveredAmount,
          patientShareAmount: billAllocation.patientShareAmount,
          hmoAuthorizationCode: input.approvalCode?.trim() || null,
          hmoDecisionNote: input.reason?.trim() || null,
          originalHmoClaim: { connect: { id: claim.id } },
        },
      });
      for (const line of allocation.lines) {
        const item = selectedItems.find((candidate) => candidate.id === line.id)!;
        await tx.hmoClaimItem.update({
          where: { id: item.id },
          data: {
            submittedAmount: line.hmoCoveredAmount,
            approvedAmount: line.hmoCoveredAmount,
            status: line.hmoCoveredAmount.isZero() ? "rejected" : "approved",
            decision: line.decision,
            coverageMode: line.coverageMode,
            coveragePercent: line.coveragePercent,
            hmoCoveredAmount: line.hmoCoveredAmount,
            patientShareAmount: line.patientShareAmount,
            decisionNote: line.decisionNote,
            rejectionReason: line.hmoCoveredAmount.isZero() ? line.decisionNote : null,
            patientPayBill: { connect: { id: patientPayBillId } },
          },
        });
      }
      const hmoCoveredAmount = money(allocation.hmoCoveredAmount.add(
        claim.items.filter((item) => !selected.has(item.id)).reduce((sum, item) => sum.add(item.hmoCoveredAmount), new Prisma.Decimal(0)),
      ));
      const patientShareAmount = money(allocation.patientShareAmount.add(
        claim.items.filter((item) => !selected.has(item.id)).reduce((sum, item) => sum.add(item.patientShareAmount), new Prisma.Decimal(0)),
      ));
      decidedCoveredAmount = hmoCoveredAmount;
      decidedPatientAmount = patientShareAmount;
      decidedStatus = hmoCoveredAmount.gt(0) ? "approved" : "rejected";
      await tx.hmoClaim.update({
        where: { id: claim.id },
        data: {
          status: decidedStatus,
          processedBy: { connect: { id: actor.id } },
          processedAt: new Date(),
          approvalCode: input.approvalCode?.trim() || null,
          approvalAmount: hmoCoveredAmount,
          coverageMode: input.coverageMode ?? "full",
          hmoCoveredAmount,
          patientShareAmount,
          authorizationCode: input.approvalCode?.trim() || null,
          decisionNote: input.reason?.trim() || null,
          notes: input.reason?.trim() || null,
          decisionKey: input.idempotencyKey,
          decisionSignature: signature,
        },
      });
    }

    await tx.hmoClaimStatusHistory.create({
      data: {
        claim: { connect: { id: claim.id } },
        status: input.decision === "approve" ? decidedStatus : "rejected",
        actor: { connect: { id: actor.id } },
        reason: input.decision === "approve" ? input.reason?.trim() || null : input.reason!.trim(),
        metadata: {
          approvalCode: input.approvalCode?.trim() ?? null,
          itemIds: [...selected],
          coverageMode: input.coverageMode ?? "full",
          hmoCoveredAmount: decidedCoveredAmount.toString(),
          patientShareAmount: decidedPatientAmount.toString(),
          previousHmoCoveredAmount: claim.hmoCoveredAmount.toString(),
          previousPatientShareAmount: claim.patientShareAmount.toString(),
          items: decidedLineAudit,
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
        coverageMode: input.coverageMode ?? "full",
        hmoCoveredAmount: decidedCoveredAmount.toString(),
        patientShareAmount: decidedPatientAmount.toString(),
        previousHmoCoveredAmount: claim.hmoCoveredAmount.toString(),
        previousPatientShareAmount: claim.patientShareAmount.toString(),
        items: decidedLineAudit,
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
