import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { releaseReservations } from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";
import { effectiveVisitPaymentMode } from "@/lib/server/visit-payment";

type DbWriter = PrismaTypes.TransactionClient;

const patientExitInclude = {
  patient: { select: { id: true, patientNumber: true, patientType: true } },
  appointment: { select: { id: true, status: true } },
  clinicalNotes: { select: { id: true } },
  bills: {
    orderBy: { createdAt: "asc" as const },
    include: {
      items: { orderBy: { createdAt: "asc" as const } },
      payments: {
        select: {
          amount: true,
        },
      },
    },
  },
  labRequests: {
    select: {
      id: true,
      requestNumber: true,
      status: true,
      billId: true,
      patientPayConsentAt: true,
    },
  },
  medicationOrders: {
    include: {
      items: {
        include: {
          dosePaymentAllocations: {
            select: { doses: true, amount: true },
          },
        },
      },
      bill: {
        select: {
          id: true,
          status: true,
          subtotal: true,
          total: true,
          patientPayConsentAt: true,
        },
      },
    },
  },
  vaccinationOrders: {
    include: {
      administration: { select: { id: true } },
    },
  },
  prescriptions: { select: { id: true, status: true } },
} satisfies PrismaTypes.VisitInclude;

type PatientExitVisit = PrismaTypes.VisitGetPayload<{ include: typeof patientExitInclude }>;
type PatientExitBill = PatientExitVisit["bills"][number];
type PatientExitBillItem = PatientExitBill["items"][number];

function money(value: Prisma.Decimal | number) {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function paidAmount(bill: PatientExitBill) {
  return money(bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)));
}

function isFullyPaid(bill: PatientExitBill) {
  return bill.total.gt(0) && paidAmount(bill).gte(bill.total);
}

function adjustedLineTotal(bill: PatientExitBill, item: PatientExitBillItem) {
  if (bill.subtotal.lte(0)) return new Prisma.Decimal(0);
  return money(item.lineTotal.mul(bill.total).div(bill.subtotal));
}

function paidLineAmount(bill: PatientExitBill, item: PatientExitBillItem) {
  if (bill.total.lte(0)) return new Prisma.Decimal(0);
  const paid = paidAmount(bill).lt(bill.total) ? paidAmount(bill) : bill.total;
  return money(adjustedLineTotal(bill, item).mul(paid).div(bill.total));
}

function visitBillIsCash(
  visit: PatientExitVisit,
  bill: PatientExitBill,
  lab?: PatientExitVisit["labRequests"][number],
  medication?: PatientExitVisit["medicationOrders"][number],
) {
  return effectiveVisitPaymentMode({ paymentMode: visit.paymentMode, patient: visit.patient }) === "cash" ||
    Boolean(bill.patientPayConsentAt || lab?.patientPayConsentAt || medication?.patientPayConsentAt);
}

function addCredit(
  credits: Map<string, Prisma.Decimal>,
  item: PatientExitBillItem | undefined,
  amount: Prisma.Decimal,
) {
  if (!item || amount.lte(0)) return;
  const normalized = money(amount);
  if (normalized.lte(0)) return;
  credits.set(item.id, money((credits.get(item.id) ?? new Prisma.Decimal(0)).add(normalized)));
}

function injectionCredits(
  bill: PatientExitBill,
  order: PatientExitVisit["medicationOrders"][number],
  fullyPaid: boolean,
) {
  const credits = new Map<string, Prisma.Decimal>();
  const lineBySourceId = new Map(bill.items.filter((item) => item.sourceId).map((item) => [item.sourceId!, item]));

  for (const medication of order.items.filter((item) =>
    item.form.toLowerCase() === "injection" && item.dosesOrdered > 0,
  )) {
    const rootLine = lineBySourceId.get(medication.id);
    if (!rootLine) continue;

    const paidDoseAllocations = medication.dosePaymentAllocations.reduce((sum, allocation) => sum + allocation.doses, 0);
    const paidDoses = Math.min(
      medication.dosesOrdered,
      medication.dosesPaid || paidDoseAllocations || (fullyPaid ? medication.dosesOrdered : 0),
    );
    const unusedPaidDoses = Math.max(0, paidDoses - medication.dosesAdministered);
    if (unusedPaidDoses === 0) continue;

    const rootAmount = adjustedLineTotal(bill, rootLine)
      .mul(unusedPaidDoses)
      .div(medication.dosesOrdered);
    const shares: Array<{ item: PatientExitBillItem; amount: Prisma.Decimal }> = [
      { item: rootLine, amount: rootAmount },
    ];

    for (const accessory of order.items.filter((item) => item.bundleForItemId === medication.id)) {
      const accessoryLine = lineBySourceId.get(accessory.id);
      if (!accessoryLine) continue;
      const fullLine = adjustedLineTotal(bill, accessoryLine);
      if (accessory.bundleRole === "cannula") {
        if (paidDoses > 0 && medication.dosesAdministered === 0 && accessory.dispensedQuantity.isZero()) {
          shares.push({ item: accessoryLine, amount: fullLine });
        }
        continue;
      }

      if (accessory.quantity.lte(0)) continue;
      const paidQuantity = accessory.quantity.mul(paidDoses).div(medication.dosesOrdered);
      const remainingPaidQuantity = paidQuantity.sub(accessory.dispensedQuantity);
      const remainingOrderQuantity = accessory.quantity.sub(accessory.dispensedQuantity);
      const unusedQuantity = remainingPaidQuantity.lte(0)
        ? new Prisma.Decimal(0)
        : remainingPaidQuantity.lt(remainingOrderQuantity)
          ? remainingPaidQuantity
          : remainingOrderQuantity;
      if (unusedQuantity.gt(0)) {
        shares.push({ item: accessoryLine, amount: fullLine.mul(unusedQuantity).div(accessory.quantity) });
      }
    }

    const exactTotal = money(shares.reduce((sum, share) => sum.add(share.amount), new Prisma.Decimal(0)));
    let roundedTotal = shares.reduce((sum, share) => sum.add(money(share.amount)), new Prisma.Decimal(0));
    const roundingDifference = exactTotal.sub(roundedTotal);
    if (!roundingDifference.isZero()) {
      const rootShare = shares[0];
      rootShare.amount = money(rootShare.amount.add(roundingDifference));
      roundedTotal = shares.reduce((sum, share) => sum.add(money(share.amount)), new Prisma.Decimal(0));
    }
    if (roundedTotal.gt(0)) {
      for (const share of shares) addCredit(credits, share.item, share.amount);
    }
  }
  return credits;
}

async function creditUnusedBillItem(
  tx: DbWriter,
  input: {
    visit: PatientExitVisit;
    bill: PatientExitBill;
    item: PatientExitBillItem;
    amount: Prisma.Decimal;
    actorId: string;
    reason: string;
    exitedAt: Date;
    idempotencyKey: string;
  },
) {
  const existing = await tx.patientAccountTransaction.findFirst({
    where: { billItemId: input.item.id, type: "CREDIT_UNUSED_SERVICE" },
    select: { id: true },
  });
  if (!existing && input.amount.gt(0)) {
    const account = await tx.patientAccount.upsert({
      where: { patientId: input.visit.patientId },
      create: { patientId: input.visit.patientId, balance: input.amount },
      update: { balance: { increment: input.amount } },
    });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: `ACT-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
        patientId: input.visit.patientId,
        accountId: account.id,
        type: "CREDIT_UNUSED_SERVICE",
        amount: input.amount,
        balanceAfter: account.balance,
        billId: input.bill.id,
        billItemId: input.item.id,
        actorId: input.actorId,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }
  await tx.billItem.updateMany({
    where: { id: input.item.id, status: "active" },
    data: {
      status: "cancelled_credited",
      cancelledAt: input.exitedAt,
      cancellationReason: input.reason,
    },
  });
}

async function cancelUnusedBillItem(
  tx: DbWriter,
  item: PatientExitBillItem,
  reason: string,
  exitedAt: Date,
) {
  await tx.billItem.updateMany({
    where: { id: item.id, status: "active" },
    data: { status: "cancelled", cancelledAt: exitedAt, cancellationReason: reason },
  });
}

export async function closeVisitForPatientExit(
  actor: AuthenticatedUser,
  input: { visitNumber: string; reason: string; idempotencyKey: string },
) {
  if (!["super_admin", "manager", "cash_point", "registration"].includes(actor.role)) {
    throw new ApiError(403, "You do not have permission to close a visit after patient exit.", "FORBIDDEN");
  }
  const reason = input.reason.trim();
  if (!reason) throw new ApiError(400, "A patient-exit reason is required.", "EXIT_REASON_REQUIRED");
  const signature = JSON.stringify({ visitNumber: input.visitNumber, reason });

  return prisma.$transaction(async (tx) => {
    const initial = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Visit not found.", "VISIT_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "visits" WHERE "id" = ${initial.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "bills" WHERE "visit_id" = ${initial.id} ORDER BY "id" FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "visit_id" = ${initial.id} ORDER BY "id" FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "medication_orders" WHERE "visit_id" = ${initial.id} ORDER BY "id" FOR UPDATE`;

    const visit = await tx.visit.findUniqueOrThrow({
      where: { id: initial.id },
      include: patientExitInclude,
    });
    if (visit.patientExitKey === input.idempotencyKey) {
      if (visit.patientExitSignature !== signature) {
        throw new ApiError(409, "This patient-exit key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const credited = await tx.patientAccountTransaction.aggregate({
        where: { idempotencyKey: { startsWith: `patient-exit:${visit.id}:` } },
        _sum: { amount: true },
      });
      return {
        visitId: visit.id,
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        status: visit.status,
        creditedAmount: Number(credited._sum.amount ?? 0),
        alreadyClosed: true,
      };
    }
    if (visit.patientExitKey) {
      throw new ApiError(409, "This visit has already been closed after patient exit.", "VISIT_ALREADY_CLOSED");
    }
    if (["completed", "cancelled"].includes(visit.status)) {
      throw new ApiError(409, "Only an active visit can be closed after patient exit.", "INVALID_VISIT_STATE");
    }

    const exitAt = new Date();
    const labByBillId = new Map(visit.labRequests.filter((request) => request.billId).map((request) => [request.billId!, request]));
    const medicationByBillId = new Map(visit.medicationOrders.filter((order) => order.billId).map((order) => [order.billId!, order]));
    const creditByBillItem = new Map<string, Prisma.Decimal>();
    const affectedBillItemIds: string[] = [];
    let renderedService = visit.clinicalNotes.length > 0;

    for (const lab of visit.labRequests) {
      if (["in_progress", "completed"].includes(lab.status)) renderedService = true;
      if (!["in_progress", "completed", "cancelled"].includes(lab.status)) {
        await tx.labRequest.update({
          where: { id: lab.id },
          data: { status: "cancelled" },
        });
      }
    }

    for (const order of visit.medicationOrders) {
      const orderHasFulfillment = order.items.some((item) => item.dispensedQuantity.gt(0) || item.dosesAdministered > 0);
      if (orderHasFulfillment || order.status === "completed") renderedService = true;
      if (order.status !== "completed" && order.status !== "cancelled") {
        await releaseReservations(tx, { medicationOrderId: order.id });
        await tx.medicationOrder.update({
          where: { id: order.id },
          data: { status: "cancelled", cancelledAt: exitAt, cancellationReason: reason },
        });
      }
    }

    for (const order of visit.vaccinationOrders) {
      if (order.administration || order.status === "completed") renderedService = true;
      if (!order.administration && order.status !== "completed" && order.status !== "cancelled") {
        await releaseReservations(tx, { vaccinationOrderId: order.id });
        await tx.vaccinationOrder.update({
          where: { id: order.id },
          data: { status: "cancelled" },
        });
      }
    }

    for (const prescription of visit.prescriptions) {
      if (prescription.status === "active" || prescription.status === "ongoing_treatment") {
        await tx.visitPrescription.update({
          where: { id: prescription.id },
          data: { status: "cancelled" },
        });
      }
    }

    for (const bill of visit.bills) {
      if (bill.status === "cancelled" || bill.type === "deposit") continue;
      const lab = labByBillId.get(bill.id);
      const medication = medicationByBillId.get(bill.id);
      const cash = visitBillIsCash(visit, bill, lab, medication);
      const fullyPaid = isFullyPaid(bill);
      const lineCredits = bill.type === "pharmacy" && medication && cash
        ? injectionCredits(bill, medication, fullyPaid)
        : new Map<string, Prisma.Decimal>();
      let billHasPendingLines = false;

      for (const item of bill.items) {
        if (item.status !== "active") continue;
        const medicationItem = medication?.items.find((candidate) => candidate.id === item.sourceId);
        const injectionRoot = medicationItem?.form.toLowerCase() === "injection";
        const injectionAccessory = medicationItem?.bundleForItemId
          ? medication?.items.find((candidate) => candidate.id === medicationItem.bundleForItemId && candidate.form.toLowerCase() === "injection")
          : undefined;
        let rendered = false;
        let canCreditDespiteRendered = false;
        let eligibleForCredit = false;

        if (bill.type === "consultation") {
          rendered = visit.status === "completed";
          eligibleForCredit = !rendered;
        } else if (bill.type === "laboratory") {
          rendered = Boolean(lab && ["in_progress", "completed"].includes(lab.status));
          eligibleForCredit = Boolean(lab && lab.status === "authorized");
        } else if (bill.type === "pharmacy" && medication && medicationItem) {
          const itemFulfilled = medicationItem.dispensedQuantity.gt(0);
          rendered = itemFulfilled || medicationItem.dosesAdministered > 0;
          if (injectionRoot) {
            eligibleForCredit = cash && lineCredits.has(item.id);
            canCreditDespiteRendered = eligibleForCredit;
          } else if (injectionAccessory) {
            eligibleForCredit = cash && lineCredits.has(item.id);
            canCreditDespiteRendered = eligibleForCredit;
          } else {
            eligibleForCredit = cash &&
              medicationItem.dispensedQuantity.isZero() &&
              medication.status === "authorized";
          }
        } else if (bill.type === "vaccination") {
          const vaccination = visit.vaccinationOrders.find((order) => order.billId === bill.id);
          rendered = Boolean(vaccination?.administration || vaccination?.status === "completed");
          eligibleForCredit = Boolean(cash && vaccination && !rendered);
        }

        if (rendered) {
          renderedService = true;
          if (!canCreditDespiteRendered) {
            if (bill.status === "pending") {
              await cancelUnusedBillItem(tx, item, reason, exitAt);
              affectedBillItemIds.push(item.id);
            }
            continue;
          }
        }

        const credit = eligibleForCredit
          ? lineCredits.get(item.id) ?? paidLineAmount(bill, item)
          : new Prisma.Decimal(0);
        if (cash && credit.gt(0)) {
          creditByBillItem.set(item.id, money(credit));
          affectedBillItemIds.push(item.id);
          await creditUnusedBillItem(tx, {
            visit,
            bill,
            item,
            amount: money(credit),
            actorId: actor.id,
            reason,
            exitedAt: exitAt,
            idempotencyKey: `patient-exit:${visit.id}:${item.id}`,
          });
        } else {
          await cancelUnusedBillItem(tx, item, reason, exitAt);
          affectedBillItemIds.push(item.id);
        }
      }

      const refreshedItems = await tx.billItem.findMany({
        where: { billId: bill.id },
        select: { status: true },
      });
      billHasPendingLines = refreshedItems.some((item) => item.status === "active");
      if (!billHasPendingLines && refreshedItems.length > 0) {
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            status: "cancelled",
            cancelledAt: exitAt,
            cancelledById: actor.id,
            cancellationReason: reason,
            cancellationKey: `${input.idempotencyKey}:${bill.id}`,
          },
        });
      }
    }

    const visitStatus = renderedService ? "completed" : "cancelled";
    await tx.visit.update({
      where: { id: visit.id },
      data: {
        status: visitStatus,
        completedAt: renderedService ? exitAt : null,
        doctorReviewRequired: false,
        cancellationReason: renderedService ? null : reason,
        patientExitAt: exitAt,
        patientExitReason: reason,
        patientExitKey: input.idempotencyKey,
        patientExitSignature: signature,
      },
    });
    if (visit.appointment?.status === "checked_in") {
      await tx.appointment.update({
        where: { id: visit.appointment.id },
        data: { status: visitStatus },
      });
    }

    const creditedAmount = money([...creditByBillItem.values()].reduce(
      (sum, amount) => sum.add(amount),
      new Prisma.Decimal(0),
    ));
    await writeAudit({
      actorId: actor.id,
      action: "clinical.patient_exit_closeout",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        reason,
        status: visitStatus,
        creditedAmount: creditedAmount.toString(),
        creditedBillItemIds: [...creditByBillItem.keys()],
        itemsAffected: affectedBillItemIds,
      },
    }, tx);

    return {
      visitId: visit.id,
      visitNumber: visit.visitNumber,
      patientNumber: visit.patient.patientNumber,
      status: visitStatus,
      creditedAmount: Number(creditedAmount),
      alreadyClosed: false,
    };
  }, { maxWait: 10000, timeout: 30000 });
}
