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
  admissions: { select: { status: true } },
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
    include: {
      items: {
        select: {
          id: true,
          authorizationStatus: true,
          result: { select: { id: true } },
        },
      },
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
      appointment: { select: { scheduledAt: true } },
      vaccine: { select: { totalRequiredDoses: true } },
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
  const payable = bill.hmoCoverageMode ? bill.patientShareAmount : bill.total;
  return payable.gt(0) && paidAmount(bill).gte(payable);
}

function adjustedLineTotal(bill: PatientExitBill, item: PatientExitBillItem) {
  if (bill.hmoCoverageMode) return money(item.patientShareAmount);
  if (bill.subtotal.lte(0)) return new Prisma.Decimal(0);
  return money(item.lineTotal.mul(bill.total).div(bill.subtotal));
}

function paidLineAmount(bill: PatientExitBill, item: PatientExitBillItem) {
  const payable = bill.hmoCoverageMode ? bill.patientShareAmount : bill.total;
  if (payable.lte(0)) return new Prisma.Decimal(0);
  const paid = paidAmount(bill).lt(payable) ? paidAmount(bill) : payable;
  return money(adjustedLineTotal(bill, item).mul(paid).div(payable));
}

function visitBillIsCash(
  visit: PatientExitVisit,
  bill: PatientExitBill,
  lab?: PatientExitVisit["labRequests"][number],
  medication?: PatientExitVisit["medicationOrders"][number],
) {
  return effectiveVisitPaymentMode({ paymentMode: visit.paymentMode, patient: visit.patient }) === "cash" ||
    Boolean(bill.hmoCoverageMode) ||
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
  preservedItemIds: Set<string>,
) {
  const credits = new Map<string, Prisma.Decimal>();
  const lineBySourceId = new Map(bill.items.filter((item) => item.sourceId).map((item) => [item.sourceId!, item]));

  for (const medication of order.items.filter((item) => item.form.toLowerCase() === "injection")) {
    if (preservedItemIds.has(medication.id)) continue;
    const rootLine = lineBySourceId.get(medication.id);
    if (!rootLine) continue;

    const totalDoses = medication.dosesOrdered || Math.max(1, Math.ceil(Number(medication.quantity)));
    const paidDoseAllocations = medication.dosePaymentAllocations.reduce((sum, allocation) => sum + allocation.doses, 0);
    const paidDoses = Math.min(
      totalDoses,
      medication.dosesPaid || paidDoseAllocations || (fullyPaid ? totalDoses : 0),
    );
    const unusedPaidDoses = Math.max(0, paidDoses - medication.dosesAdministered);
    if (unusedPaidDoses === 0) continue;

    const rootAmount = adjustedLineTotal(bill, rootLine)
      .mul(unusedPaidDoses)
      .div(totalDoses);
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
      const paidQuantity = accessory.quantity.mul(paidDoses).div(totalDoses);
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

function isMultiDayInjection(item: PatientExitVisit["medicationOrders"][number]["items"][number]) {
  if (item.dosesOrdered > 1 || Math.ceil(Number(item.quantity)) > 1) return true;
  const duration = item.duration.match(/(\d+(?:\.\d+)?)\s*(day|week|month)s?/i);
  if (duration) {
    const count = Number(duration[1]);
    const unit = duration[2].toLowerCase();
    return unit !== "day" || count > 1;
  }
  const numericDuration = Number.parseFloat(item.duration);
  return numericDuration > 1 && /\b(daily|every\s*day|per\s*day)\b/i.test(item.frequency);
}

function isActiveMultiDayInjection(
  order: PatientExitVisit["medicationOrders"][number],
  item: PatientExitVisit["medicationOrders"][number]["items"][number],
) {
  const totalDoses = item.dosesOrdered || Math.max(1, Math.ceil(Number(item.quantity)));
  return order.status !== "completed" &&
    order.status !== "cancelled" &&
    item.form.toLowerCase() === "injection" &&
    isMultiDayInjection(item) &&
    item.dosesAdministered < totalDoses;
}

function unfulfilledMedicationAmount(
  bill: PatientExitBill,
  billItem: PatientExitBillItem,
  medicationItem: PatientExitVisit["medicationOrders"][number]["items"][number],
) {
  if (medicationItem.quantity.lte(0)) return new Prisma.Decimal(0);
  const remaining = medicationItem.quantity.sub(medicationItem.dispensedQuantity);
  if (remaining.lte(0)) return new Prisma.Decimal(0);
  return money(paidLineAmount(bill, billItem).mul(remaining).div(medicationItem.quantity));
}

async function creditUnusedBillItem(
  tx: DbWriter,
  input: {
    visit: PatientExitVisit;
    bill: PatientExitBill;
    item: PatientExitBillItem;
    amount: Prisma.Decimal;
    actorId: string | null;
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
  actor: AuthenticatedUser | null,
  input: { visitNumber: string; reason: string; idempotencyKey: string; systemExpiry?: boolean; expiryCutoff?: Date },
) {
  if (!input.systemExpiry && (!actor || !["super_admin", "manager", "cash_point", "registration"].includes(actor.role))) {
    throw new ApiError(403, "You do not have permission to close a visit after patient exit.", "FORBIDDEN");
  }
  if (input.systemExpiry && actor) {
    throw new ApiError(400, "System expiry closeout must use a system actor.", "INVALID_EXPIRY_ACTOR");
  }
  const reason = input.reason.trim();
  if (!reason) throw new ApiError(400, "A patient-exit reason is required.", "EXIT_REASON_REQUIRED");
  const signature = input.systemExpiry
    ? JSON.stringify({
        visitNumber: input.visitNumber,
        reason,
        systemExpiry: true,
        expiryCutoff: input.expiryCutoff?.toISOString() ?? null,
      })
    : JSON.stringify({ visitNumber: input.visitNumber, reason });

  return prisma.$transaction(async (tx) => {
    const initial = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Visit not found.", "VISIT_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "visits" WHERE "id" = ${initial.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "bills" WHERE "visitId" = ${initial.id} ORDER BY "id" FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "visitId" = ${initial.id} ORDER BY "id" FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "medication_orders" WHERE "visitId" = ${initial.id} ORDER BY "id" FOR UPDATE`;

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
    if (visit.admissions.some((admission) => ["admitted", "discharge_initiated"].includes(admission.status))) {
      throw new ApiError(409, "An active inpatient visit cannot be closed by outpatient expiry.", "ACTIVE_INPATIENT_VISIT");
    }

    const exitAt = new Date();
    const labByBillId = new Map(visit.labRequests.filter((request) => request.billId).map((request) => [request.billId!, request]));
    const medicationByBillId = new Map(visit.medicationOrders.filter((order) => order.billId).map((order) => [order.billId!, order]));
    const preservedInjectionItems = new Set(
      visit.medicationOrders.flatMap((order) => {
        const preserved = order.items.filter((item) => isActiveMultiDayInjection(order, item));
        return preserved.flatMap((item) => [
          item.id,
          ...order.items.filter((candidate) => candidate.bundleForItemId === item.id).map((candidate) => candidate.id),
        ]);
      }),
    );
    const preservedPrescriptionIds = new Set(
      visit.medicationOrders
        .filter((order) => order.visitPrescriptionId && order.items.some((item) => preservedInjectionItems.has(item.id)))
        .map((order) => order.visitPrescriptionId!),
    );
    const preservedVaccinationOrderIds = new Set(
      input.systemExpiry
        ? visit.vaccinationOrders
            .filter((order) =>
              !order.administration &&
              order.vaccine.totalRequiredDoses !== null &&
              order.vaccine.totalRequiredDoses > 1 &&
              order.doseType !== "one_off" &&
              order.appointment.scheduledAt >= (input.expiryCutoff ?? exitAt),
            )
            .map((order) => order.id)
        : [],
    );
    const creditByBillItem = new Map<string, Prisma.Decimal>();
    const affectedBillItemIds: string[] = [];
    let renderedService = visit.clinicalNotes.length > 0;

    for (const lab of visit.labRequests) {
      const finalizedResults = lab.items.filter((item) => item.result);
      if (finalizedResults.length > 0 || lab.status === "completed") renderedService = true;
      if (lab.status !== "completed" && lab.status !== "cancelled") {
        await tx.labRequest.update({
          where: { id: lab.id },
          data: {
            status: finalizedResults.length === lab.items.length && lab.items.length > 0 ? "completed" : "cancelled",
            ...(finalizedResults.length === lab.items.length && lab.items.length > 0
              ? { completedAt: exitAt, completedById: actor?.id ?? null }
              : {}),
          },
        });
      }
    }

    for (const order of visit.medicationOrders) {
      const orderHasFulfillment = order.items.some((item) => item.dispensedQuantity.gt(0) || item.dosesAdministered > 0);
      if (orderHasFulfillment || order.status === "completed") renderedService = true;
      const preservedCourseItems = order.items.filter((item) => preservedInjectionItems.has(item.id));
      if (preservedCourseItems.length > 0) {
        const cancelledItems = order.items.filter((item) =>
          !preservedInjectionItems.has(item.id) &&
          (item.dispensedQuantity.lt(item.quantity) || item.dosesAdministered < item.dosesOrdered),
        );
        if (cancelledItems.length > 0) {
          const cancelledIds = cancelledItems.map((item) => item.id);
          await releaseReservations(tx, { medicationOrderItemIds: cancelledIds });
          await tx.medicationOrderItem.updateMany({
            where: { id: { in: cancelledIds } },
            data: {
              authorizationStatus: "rejected",
              rejectionResolution: "cancelled",
              resolutionReason: reason,
              resolvedAt: exitAt,
              resolvedById: actor?.id ?? null,
            },
          });
        }
      } else if (order.status !== "completed" && order.status !== "cancelled") {
        await releaseReservations(tx, { medicationOrderId: order.id });
        await tx.medicationOrder.update({
          where: { id: order.id },
          data: { status: "cancelled", cancelledAt: exitAt, cancellationReason: reason },
        });
      }
    }

    for (const order of visit.vaccinationOrders) {
      if (order.administration || order.status === "completed") renderedService = true;
      if (!order.administration && !preservedVaccinationOrderIds.has(order.id) && order.status !== "completed" && order.status !== "cancelled") {
        await releaseReservations(tx, { vaccinationOrderId: order.id });
        await tx.vaccinationOrder.update({
          where: { id: order.id },
          data: { status: "cancelled" },
        });
      }
    }

    for (const prescription of visit.prescriptions) {
      if (!preservedPrescriptionIds.has(prescription.id) && (prescription.status === "active" || prescription.status === "ongoing_treatment")) {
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
        ? injectionCredits(bill, medication, fullyPaid, preservedInjectionItems)
        : new Map<string, Prisma.Decimal>();
      let billHasPendingLines = false;

      for (const item of bill.items) {
        if (item.status !== "active") continue;
        const medicationItem = medication?.items.find((candidate) => candidate.id === item.sourceId);
        if (
          (bill.type === "pharmacy" && medicationItem && preservedInjectionItems.has(medicationItem.id)) ||
          (bill.type === "vaccination" && visit.vaccinationOrders.some((order) =>
            order.billId === bill.id && preservedVaccinationOrderIds.has(order.id),
          ))
        ) {
          continue;
        }
        const injectionRoot = medicationItem?.form.toLowerCase() === "injection";
        const injectionAccessory = medicationItem?.bundleForItemId
          ? medication?.items.find((candidate) => candidate.id === medicationItem.bundleForItemId && candidate.form.toLowerCase() === "injection")
          : undefined;
        let rendered = false;
        let canCreditDespiteRendered = false;
        let eligibleForCredit = false;

        if (bill.type === "consultation") {
          rendered = visit.status === "completed" || visit.clinicalNotes.length > 0;
          eligibleForCredit = !rendered;
        } else if (bill.type === "laboratory") {
          const labItem = lab?.items.find((candidate) => candidate.id === item.sourceId);
          rendered = Boolean(labItem?.result || lab?.status === "completed");
          eligibleForCredit = cash && !rendered;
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
            eligibleForCredit = cash && medicationItem.dispensedQuantity.lt(medicationItem.quantity);
            canCreditDespiteRendered = eligibleForCredit && rendered;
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
          ? lineCredits.get(item.id) ?? (bill.type === "pharmacy" && medicationItem && !injectionRoot && !injectionAccessory
            ? unfulfilledMedicationAmount(bill, item, medicationItem)
            : paidLineAmount(bill, item))
          : new Prisma.Decimal(0);
        if (cash && credit.gt(0)) {
          creditByBillItem.set(item.id, money(credit));
          affectedBillItemIds.push(item.id);
          await creditUnusedBillItem(tx, {
            visit,
            bill,
            item,
            amount: money(credit),
            actorId: actor?.id ?? null,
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
        select: {
          status: true,
          lineTotal: true,
          hmoCoveredAmount: true,
          patientShareAmount: true,
        },
      });
      billHasPendingLines = refreshedItems.some((item) => item.status === "active");
      if (bill.hmoCoverageMode && billHasPendingLines) {
        const activeLines = refreshedItems.filter((item) => item.status === "active");
        const activeTotal = money(activeLines.reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)));
        const activeHmoCovered = money(activeLines.reduce((sum, item) => sum.add(item.hmoCoveredAmount), new Prisma.Decimal(0)));
        const activePatientShare = money(activeLines.reduce((sum, item) => sum.add(item.patientShareAmount), new Prisma.Decimal(0)));
        const billPaid = paidAmount(bill);
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            subtotal: activeTotal,
            total: activeTotal,
            hmoCoveredAmount: activeHmoCovered,
            patientShareAmount: activePatientShare,
            status: activePatientShare.isZero()
              ? "billed"
              : billPaid.gte(activePatientShare) ? "paid" : "pending",
          },
        });
      }
      if (!billHasPendingLines && refreshedItems.length > 0) {
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            status: "cancelled",
            cancelledAt: exitAt,
            cancelledById: actor?.id ?? null,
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
        ...(input.systemExpiry ? {
          autoClosedReason: "prior-day outpatient auto-expiry",
          autoClosedCreditedAmount: money([...creditByBillItem.values()].reduce(
            (sum, amount) => sum.add(amount),
            new Prisma.Decimal(0),
          )),
        } : {}),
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
      actorId: actor?.id ?? null,
      action: input.systemExpiry ? "visit.auto_expired" : "clinical.patient_exit_closeout",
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
        autoExpiry: input.systemExpiry === true,
        expiryCutoff: input.expiryCutoff?.toISOString() ?? null,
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
