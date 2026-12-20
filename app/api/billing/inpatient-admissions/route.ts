import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { ApiError, handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";
import { calculateInpatientBedCharges } from "@/lib/server/inpatient-bed-charges";
import { createDepositInTransaction, payBillInTransaction } from "@/lib/server/billing";

const postSchema = z.object({
  admissionNumber: z.string().trim().min(1),
  action: z.enum(["deposit", "interim"]),
  amount: z.number().finite().positive(),
  method: z.enum(["cash", "card", "transfer"]),
  reference: z.string().trim().max(100).optional(),
  idempotencyKey: z.uuid(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    const admissions = await prisma.admission.findMany({
      where: { status: { in: ["admitted", "discharge_initiated"] }, paymentMode: "cash" },
      include: {
        patient: { select: { patientNumber: true, firstName: true, lastName: true, account: { select: { balance: true } } } },
        bed: { include: { ward: true } },
        transfers: {
          orderBy: { transferredAt: "asc" },
          include: { fromBed: { include: { ward: true } }, toBed: { include: { ward: true } } },
        },
        bill: {
          include: {
            items: { where: { status: "active" } },
            payments: { select: { amount: true } },
          },
        },
      },
      orderBy: { admittedAt: "desc" },
    });
    const now = new Date();
    const rows = admissions.map((admission) => {
      let currentBed = admission.transfers[0]?.fromBed ?? admission.bed;
      let currentRate = admission.bedDailyRateSnapshot ?? admission.bed.dailyRate;
      let cursor = admission.admittedAt;
      const segments: Array<{ bedId: string; bedNumber: string; wardName: string; wardTier: string; dailyRate: Prisma.Decimal; start: Date; end: Date }> = [];
      const end = admission.dischargeInitiatedAt ?? now;
      for (const transfer of admission.transfers) {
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
        end,
      });
      const charge = calculateInpatientBedCharges(segments, end);
      const liveBedCharge = charge.charges.reduce((sum, item) => sum.add(item.amount), new Prisma.Decimal(0));
      const activeItems = admission.bill?.items ?? [];
      const nonBedItems = activeItems
        .filter((item) =>
          !(item.sourceDepartment === "inpatient" &&
            (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`))),
        )
        .reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0));
      const liveBillTotal = liveBedCharge.add(nonBedItems);
      const paid = (admission.bill?.payments ?? []).reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
      const deposits = Number(admission.depositAmount);
      const walletBalance = Number(admission.patient.account?.balance ?? 0);
      const billPayments = Number(paid);
      const admissionDeposits = deposits;
      const walletCredit = walletBalance;
      const estimatedBalanceDue = Math.max(
        0,
        Number(liveBillTotal.sub(paid).sub(walletBalance)),
      );
      return {
        admissionNumber: admission.admissionNumber,
        patientId: admission.patient.patientNumber,
        patientName: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
        status: admission.status,
        admittedAt: admission.admittedAt.toISOString(),
        bedNumber: admission.bed.bedNumber,
        wardName: admission.bed.ward.name,
        billNumber: admission.bill?.billNumber,
        accruedSoFar: Number(charge.charges.reduce((sum, item) => sum.add(item.amount), new Prisma.Decimal(0))),
        billTotal: Number(liveBillTotal),
        deposits: admissionDeposits,
        totalPayments: billPayments + walletCredit,
        billPayments,
        admissionDeposits,
        walletBalance: walletCredit,
        estimatedBalanceDue,
        bedCharges: charge.charges.map((item) => ({
          bedNumber: item.segment.bedNumber,
          wardName: item.segment.wardName,
          days: item.days,
          dailyRate: Number(item.segment.dailyRate),
          amount: Number(item.amount),
        })),
      };
    });
    return NextResponse.json({ admissions: rows });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "billing");
    const input = await readJson(request, postSchema);
    const admission = await prisma.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: {
        patient: { include: { account: { select: { balance: true } } } },
        bed: { include: { ward: true } },
        transfers: {
          orderBy: { transferredAt: "asc" },
          include: {
            fromBed: { include: { ward: true } },
            toBed: { include: { ward: true } },
          },
        },
        bill: { include: { items: { where: { status: "active" } }, payments: { select: { amount: true } } } },
      },
    });
    if (!admission || !["admitted", "discharge_initiated"].includes(admission.status) || admission.paymentMode !== "cash") {
      return NextResponse.json({ error: "Only active cash admissions are eligible.", code: "INVALID_ADMISSION_STATE" }, { status: 409 });
    }
    if (input.action === "deposit") {
      const result = await prisma.$transaction(async (tx) => {
        const bill = await createDepositInTransaction(tx, {
          patientNumber: admission.patient.patientNumber,
          amount: input.amount,
          method: input.method,
          reference: input.reference,
          idempotencyKey: input.idempotencyKey,
          actorId: actor.id,
        });
        await tx.admission.update({
          where: { id: admission.id },
          data: {
            depositAmount: { increment: new Prisma.Decimal(input.amount) },
            depositApplied: { increment: new Prisma.Decimal(input.amount) },
          },
        });
        return bill;
      });
      return NextResponse.json({ billNumber: result.billNumber });
    }
    if (!admission.bill) {
      return NextResponse.json({ error: "The admission has no canonical bill.", code: "INPATIENT_BILL_NOT_FOUND" }, { status: 409 });
    }
    let segments: Array<{ bedId: string; bedNumber: string; wardName: string; wardTier: string; dailyRate: Prisma.Decimal; start: Date; end: Date }> = [];
    let liveBedCharge = new Prisma.Decimal(0);
    let liveBillTotal = new Prisma.Decimal(admission.bill.total);
    let remainingDue = new Prisma.Decimal(0);
    if (input.action === "interim") {
      const paidAmount = admission.bill.payments.reduce(
        (sum, payment) => sum.add(payment.amount),
        new Prisma.Decimal(0),
      );
      let currentBed = admission.transfers[0]?.fromBed ?? admission.bed;
      let currentRate = admission.bedDailyRateSnapshot ?? admission.bed.dailyRate;
      let cursor = admission.admittedAt;
      const end = admission.dischargeInitiatedAt ?? new Date();
      for (const transfer of admission.transfers) {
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
        end,
      });
      const charge = calculateInpatientBedCharges(segments, end);
      liveBedCharge = charge.charges.reduce((sum, item) => sum.add(item.amount), new Prisma.Decimal(0));
      const bedItemIds = admission.bill.items
        .filter((item) =>
          item.sourceDepartment === "inpatient" &&
          (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`)),
        )
        .map((item) => item.id);
      const nonBedItems = admission.bill.items
        .filter((item) => !bedItemIds.includes(item.id))
        .reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0));
      liveBillTotal = liveBedCharge.add(nonBedItems);
      remainingDue = liveBillTotal.sub(paidAmount).sub(admission.patient.account?.balance ?? new Prisma.Decimal(0));
      if (input.amount <= 0 || remainingDue.lte(0) || new Prisma.Decimal(input.amount).gt(remainingDue)) {
        throw new ApiError(400, "Interim payment must be positive and cannot exceed the remaining balance due.", "INVALID_INTERIM_PAYMENT_AMOUNT");
      }
    }
    const bill = await prisma.$transaction(async (tx) => {
      if (input.action === "interim") {
        const bedItems = admission.bill!.items.filter((item) =>
          item.sourceDepartment === "inpatient" &&
          (item.sourceId === admission.id || item.sourceId?.startsWith(`${admission.id}:bed:`)),
        );
        const primaryBedItem = bedItems.find((item) => item.sourceId === admission.id) ?? bedItems[0];
        if (primaryBedItem) {
          await tx.billItem.update({
            where: { id: primaryBedItem.id },
            data: {
              description: `Inpatient bed ${segments[0].wardName} ${segments[0].bedNumber} - live charges`,
              quantity: 1,
              unitPrice: liveBedCharge,
              lineTotal: liveBedCharge,
              status: "active",
              cancelledAt: null,
              cancellationReason: null,
              sourceDepartment: "inpatient",
              sourceId: admission.id,
            },
          });
        } else {
          await tx.billItem.create({
            data: {
              billId: admission.bill!.id,
              description: `Inpatient bed ${segments[0].wardName} ${segments[0].bedNumber} - live charges`,
              quantity: 1,
              unitPrice: liveBedCharge,
              lineTotal: liveBedCharge,
              status: "active",
              sourceDepartment: "inpatient",
              sourceId: admission.id,
            },
          });
        }
        const staleBedItemIds = bedItems.filter((item) => item.id !== primaryBedItem?.id).map((item) => item.id);
        if (staleBedItemIds.length) {
          await tx.billItem.updateMany({
            where: { id: { in: staleBedItemIds } },
            data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: "Superseded by live interim balance reconciliation" },
          });
        }
        await tx.bill.update({
          where: { id: admission.bill!.id },
          data: {
            subtotal: liveBillTotal,
            total: liveBillTotal,
            status: remainingDue.gt(0) ? "pending" : "paid",
          },
        });
      }
      return payBillInTransaction(tx, {
        billNumber: admission.bill!.billNumber,
        method: input.method,
        reference: input.reference,
        idempotencyKey: input.idempotencyKey,
        actorId: actor.id,
        amount: input.amount,
      });
    });
    return NextResponse.json({ billNumber: bill.billNumber });
  } catch (error) {
    return handleApiError(error);
  }
}
