import "server-only";

import { after } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/prisma";
import { writeAudit } from "@/lib/server/audit";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { closeVisitForPatientExit } from "@/lib/server/patient-exit";

function accountTransactionNumber() {
  return `ACT-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results: R[] = [];
  for (let index = 0; index < items.length; index += concurrency) {
    results.push(...await Promise.all(items.slice(index, index + concurrency).map(mapper)));
  }
  return results;
}

async function startOfToday() {
  const settings = await prisma.hospitalSettings.findUnique({
    where: { id: "default" },
    select: { timezone: true },
  });
  const timezone = settings?.timezone ?? "Africa/Lagos";
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = `${values.year}-${values.month}-${values.day}`;
  return parseHospitalDateTime(date, "12:00 AM", timezone);
}

async function performStaleAppointmentAndVisitSweep() {
  const now = new Date();
  const [pendingWork] = await prisma.$queryRaw<Array<{
    hasOverdueAppointments: boolean;
    hasStalePriorVisits: boolean;
  }>>`
    WITH hospital_clock AS (
      SELECT COALESCE(
        (SELECT "timezone" FROM "hospital_settings" WHERE "id" = 'default'),
        'Africa/Lagos'
      ) AS timezone
    ), cutoff AS (
      SELECT date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE timezone) AT TIME ZONE timezone AS starts_at
      FROM hospital_clock
    )
    SELECT
      EXISTS (
        SELECT 1 FROM "appointments", cutoff
        WHERE "appointments"."status" = 'scheduled'
          AND "appointments"."scheduledAt" < cutoff.starts_at
      ) AS "hasOverdueAppointments",
      EXISTS (
        SELECT 1 FROM "visits", cutoff
        WHERE "visits"."createdAt" < cutoff.starts_at
          AND "visits"."status" IN ('awaiting_payment', 'awaiting_hmo_authorization', 'awaiting_vitals', 'authorization_denied', 'in_progress')
      ) AS "hasStalePriorVisits"
  `;
  if (!pendingWork?.hasOverdueAppointments && !pendingWork?.hasStalePriorVisits) {
    return { noShows: 0, staleVisitsClosed: 0, creditedAmount: 0 };
  }
  const today = await startOfToday();

  const missedAppointments = await prisma.appointment.findMany({
    where: {
      status: "scheduled",
      scheduledAt: { lt: today },
    },
    include: {
      patient: { select: { patientNumber: true, patientType: true } },
      visit: {
        include: {
          bills: {
            include: {
              items: true,
              payments: true,
              labRequest: true,
              medicationOrder: { include: { items: true } },
              vaccinationOrder: true,
            },
          },
        },
      },
    },
    orderBy: { scheduledAt: "asc" },
    take: 250,
  });

  let noShows = 0;
  let staleVisitsClosed = 0;
  let creditedAmount = new Prisma.Decimal(0);

  const candidateBillItemIds = missedAppointments.flatMap((appointment) =>
    appointment.visit?.bills.filter((bill) => bill.status !== "cancelled").flatMap((bill) => bill.items.filter((item) => item.status === "active").map((item) => item.id)) ?? [],
  );
  const existingCreditRows = candidateBillItemIds.length
    ? await prisma.patientAccountTransaction.findMany({
        where: { billItemId: { in: candidateBillItemIds }, type: "CREDIT_UNUSED_SERVICE" },
        select: { billItemId: true },
      })
    : [];
  const existingCreditItemIds = new Set(existingCreditRows.map((row) => row.billItemId).filter((id): id is string => id !== null));

  const appointmentResults = await mapConcurrent(missedAppointments, 4, async (appointment) => prisma.$transaction(async (tx) => {
    const claimed = await tx.appointment.updateMany({
      where: { id: appointment.id, status: "scheduled" },
      data: { status: "no_show", noShowAt: now, cancelledAt: null, cancellationReason: "Missed appointment: prior scheduled date with no check-in." },
    });
    if (claimed.count !== 1) return { processed: false, credited: new Prisma.Decimal(0) };

    const visit = appointment.visit;
    const creditPlans: Array<{ billId: string; itemId: string; amount: Prisma.Decimal }> = [];
    const cancelledItemIds: string[] = [];
    const activeBillIds: string[] = [];
    const medicationOrderIds: string[] = [];
    const vaccinationOrderIds: string[] = [];
    if (visit) {
      for (const bill of visit.bills) {
        if (bill.status === "cancelled") continue;
        activeBillIds.push(bill.id);
        const paid = bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
        const paymentMode = visit.paymentMode ?? appointment.patient.patientType;
        const consented = bill.patientPayConsentAt !== null || bill.labRequest?.patientPayConsentAt !== null || bill.medicationOrder?.patientPayConsentAt !== null;
        const cashEligible = paymentMode === "cash" || consented;
        if (cashEligible && paid.gt(0)) {
          let remaining = bill.total.lt(paid) ? bill.total : paid;
          for (const item of bill.items) {
            if (item.status !== "active" || existingCreditItemIds.has(item.id)) continue;
            const amount = remaining.gt(item.lineTotal) ? item.lineTotal : remaining;
            if (amount.lte(0)) continue;
            creditPlans.push({ billId: bill.id, itemId: item.id, amount });
            remaining = remaining.sub(amount);
          }
        } else {
          cancelledItemIds.push(...bill.items.filter((item) => item.status === "active").map((item) => item.id));
        }
        if (bill.medicationOrder) medicationOrderIds.push(bill.medicationOrder.id);
        if (bill.vaccinationOrder) vaccinationOrderIds.push(bill.vaccinationOrder.id);
      }
      if (creditPlans.length) {
        const totalCredit = creditPlans.reduce((sum, plan) => sum.add(plan.amount), new Prisma.Decimal(0));
        const account = await tx.patientAccount.upsert({
          where: { patientId: visit.patientId },
          create: { patientId: visit.patientId, balance: totalCredit },
          update: { balance: { increment: totalCredit } },
        });
        let runningBalance = account.balance.sub(totalCredit);
        await tx.patientAccountTransaction.createMany({
          data: creditPlans.map((plan) => {
            runningBalance = runningBalance.add(plan.amount);
            return {
              transactionNumber: accountTransactionNumber(),
              patientId: visit.patientId,
              accountId: account.id,
              type: "CREDIT_UNUSED_SERVICE" as const,
              amount: plan.amount,
              balanceAfter: runningBalance,
              billId: plan.billId,
              billItemId: plan.itemId,
              actorId: null,
              reason: "Missed appointment auto-expiry unused paid service credit",
              idempotencyKey: `session-expiry:appointment:${appointment.id}:${plan.itemId}`,
            };
          }),
        });
        await tx.billItem.updateMany({
          where: { id: { in: creditPlans.map((plan) => plan.itemId) }, status: "active" },
          data: { status: "cancelled_credited", cancelledAt: now, cancellationReason: "Missed appointment auto-expiry" },
        });
      }
      if (cancelledItemIds.length) {
        await tx.billItem.updateMany({
          where: { id: { in: cancelledItemIds }, status: "active" },
          data: { status: "cancelled", cancelledAt: now, cancellationReason: "Missed appointment auto-expiry" },
        });
      }
      if (activeBillIds.length) {
        await tx.bill.updateMany({
          where: { id: { in: activeBillIds }, status: { not: "cancelled" } },
          data: { status: "cancelled", cancelledAt: now, cancellationReason: "Missed appointment auto-expiry" },
        });
      }
      if (medicationOrderIds.length) {
        await tx.inventoryReservation.updateMany({
          where: { status: "reserved", medicationOrderItem: { orderId: { in: medicationOrderIds } } },
          data: { status: "released" },
        });
        await tx.medicationOrder.updateMany({
          where: { id: { in: medicationOrderIds } },
          data: { status: "cancelled", cancelledAt: now, cancellationReason: "Missed appointment auto-expiry" },
        });
      }
      if (vaccinationOrderIds.length) {
        await tx.inventoryReservation.updateMany({
          where: { status: "reserved", vaccinationOrderId: { in: vaccinationOrderIds } },
          data: { status: "released" },
        });
        await tx.vaccinationOrder.updateMany({
          where: { id: { in: vaccinationOrderIds } },
          data: { status: "cancelled", rejectionReason: "Missed appointment auto-expiry" },
        });
      }
      await tx.visit.update({
        where: { id: visit.id },
        data: { status: "cancelled", autoClosedReason: "missed appointment auto-expiry", cancellationReason: "Missed appointment: no check-in before the end of the prior day.", completedAt: null, doctorReviewRequired: false },
      });
    }
    const appointmentCredited = creditPlans.reduce((sum, plan) => sum.add(plan.amount), new Prisma.Decimal(0));
    await writeAudit({
      actorId: null,
      action: "appointment.auto_no_show",
      entityType: "appointment",
      entityId: appointment.id,
      metadata: { appointmentNumber: appointment.appointmentNumber, patientNumber: appointment.patient.patientNumber, creditedAmount: appointmentCredited.toString() },
    }, tx);
    return { processed: true, credited: appointmentCredited };
  }));
  noShows += appointmentResults.filter((result) => result.processed).length;
  creditedAmount = creditedAmount.add(appointmentResults.reduce((sum, result) => sum.add(result.credited), new Prisma.Decimal(0)));

  const staleVisits = await prisma.visit.findMany({
    where: {
      createdAt: { lt: today },
      status: {
        in: [
          "awaiting_payment",
          "awaiting_hmo_authorization",
          "awaiting_vitals",
          "authorization_denied",
          "in_progress",
        ],
      },
    },
    include: {
      admissions: { select: { status: true } },
      medicationOrders: {
        include: { items: true },
      },
      patient: { select: { patientNumber: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 250,
  });

  const systemActor = staleVisits.length ? await prisma.staffUser.findFirst({
    where: { status: "active", role: { in: ["super_admin", "manager"] } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    include: { department: { select: { name: true } } },
  }) : null;

  if (systemActor) {
    const actor = {
      id: systemActor.id,
      staffCode: systemActor.staffCode,
      name: systemActor.name,
      username: systemActor.username,
      role: systemActor.role,
      email: systemActor.email,
      phone: systemActor.phone,
      address: systemActor.address,
      status: systemActor.status,
      department: systemActor.department?.name ?? null,
    };
    const closed = await mapConcurrent(staleVisits, 4, async (visit) => {
      if (visit.status === "ongoing_treatment") return false;
      if (visit.admissions.some((admission) => ["admitted", "discharge_initiated"].includes(admission.status))) return false;
      const activeInjection = visit.medicationOrders.some((order) =>
        order.status === "in_progress" && order.items.some((item) => item.form.toLowerCase() === "injection" && item.dosesAdministered < (item.dosesOrdered || 1)),
      );
      if (activeInjection) return false;

      const result = await closeVisitForPatientExit(actor, {
        visitNumber: visit.visitNumber,
        reason: "Prior-day outpatient session auto-expired",
        idempotencyKey: `session-expiry:${visit.id}`,
      });
      await prisma.$transaction([
        prisma.visit.updateMany({
          where: { id: visit.id, createdAt: { lt: today } },
          data: {
            autoClosedReason: "prior-day outpatient auto-expiry",
            patientExitReason: "Prior-day outpatient session auto-expired",
            autoClosedCreditedAmount: new Prisma.Decimal(result.creditedAmount),
          },
        }),
        prisma.auditEvent.create({
          data: {
            actorId: systemActor.id,
            action: "visit.auto_expired",
            entityType: "visit",
            entityId: visit.id,
            metadata: { visitNumber: visit.visitNumber, patientNumber: visit.patient.patientNumber, status: result.status, creditedAmount: result.creditedAmount },
          },
        }),
      ]);
      return true;
    });
    staleVisitsClosed = closed.filter(Boolean).length;
  }

  return {
    noShows,
    staleVisitsClosed,
    creditedAmount: Number(creditedAmount),
  };
}

type StaleSweepResult = Awaited<ReturnType<typeof performStaleAppointmentAndVisitSweep>>;
let staleSweepRequest: Promise<StaleSweepResult> | null = null;
let lastStaleSweepAt = 0;
let lastStaleSweepResult: StaleSweepResult | null = null;
const STALE_SWEEP_INTERVAL_MS = 60_000;
let staleSweepScheduled = false;

export function runStaleAppointmentAndVisitSweep() {
  if (staleSweepRequest) return staleSweepRequest;
  if (lastStaleSweepResult && Date.now() - lastStaleSweepAt < STALE_SWEEP_INTERVAL_MS) {
    return Promise.resolve(lastStaleSweepResult);
  }
  let request!: Promise<StaleSweepResult>;
  request = performStaleAppointmentAndVisitSweep()
    .then((result) => {
      lastStaleSweepResult = result;
      lastStaleSweepAt = Date.now();
      return result;
    })
    .finally(() => {
      if (staleSweepRequest === request) staleSweepRequest = null;
    });
  staleSweepRequest = request;
  return request;
}

export function scheduleStaleAppointmentAndVisitSweep() {
  if (staleSweepScheduled) return;
  staleSweepScheduled = true;
  after(async () => {
    try {
      await runStaleAppointmentAndVisitSweep();
    } catch (error) {
      console.error("Background appointment and visit expiry sweep failed.", error);
    } finally {
      staleSweepScheduled = false;
    }
  });
}
