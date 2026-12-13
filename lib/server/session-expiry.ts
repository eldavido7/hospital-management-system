import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/prisma";
import { writeAudit } from "@/lib/server/audit";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { closeVisitForPatientExit } from "@/lib/server/patient-exit";
import { releaseReservations } from "@/lib/server/inventory";

function accountTransactionNumber() {
  return `ACT-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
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

export async function runStaleAppointmentAndVisitSweep() {
  const now = new Date();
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
  });

  let noShows = 0;
  let staleVisitsClosed = 0;
  let creditedAmount = new Prisma.Decimal(0);

  for (const appointment of missedAppointments) {
    await prisma.$transaction(async (tx) => {
      const current = await tx.appointment.findUnique({
        where: { id: appointment.id },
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
      });
      if (!current || current.status !== "scheduled") return;

      let appointmentCredited = new Prisma.Decimal(0);
      if (current.visit) {
        for (const bill of current.visit.bills) {
          if (bill.status === "cancelled") continue;
          const paid = bill.payments.reduce(
            (sum, payment) => sum.add(payment.amount),
            new Prisma.Decimal(0),
          );
          const visitPaymentMode =
            current.visit.paymentMode ?? current.patient.patientType;
          const consented =
            bill.patientPayConsentAt !== null ||
            bill.labRequest?.patientPayConsentAt !== null ||
            bill.medicationOrder?.patientPayConsentAt !== null;
          const cashEligible = visitPaymentMode === "cash" || consented;

          if (cashEligible && paid.gt(0)) {
            let remaining = bill.total.lt(paid) ? bill.total : paid;
            for (const item of bill.items) {
              if (item.status !== "active") continue;
              const existing = await tx.patientAccountTransaction.findFirst({
                where: { billItemId: item.id, type: "CREDIT_UNUSED_SERVICE" },
                select: { id: true },
              });
              if (existing) continue;
              const amount = remaining.gt(item.lineTotal)
                ? item.lineTotal
                : remaining;
              if (amount.lte(0)) continue;
              const account = await tx.patientAccount.upsert({
                where: { patientId: current.patientId },
                create: { patientId: current.patientId, balance: amount },
                update: { balance: { increment: amount } },
              });
              await tx.patientAccountTransaction.create({
                data: {
                  transactionNumber: accountTransactionNumber(),
                  patientId: current.patientId,
                  accountId: account.id,
                  type: "CREDIT_UNUSED_SERVICE",
                  amount,
                  balanceAfter: account.balance,
                  billId: bill.id,
                  billItemId: item.id,
                  actorId: null,
                  reason: "Missed appointment auto-expiry unused paid service credit",
                  idempotencyKey: `session-expiry:appointment:${current.id}:${item.id}`,
                },
              });
              await tx.billItem.update({
                where: { id: item.id },
                data: {
                  status: "cancelled_credited",
                  cancelledAt: now,
                  cancellationReason: "Missed appointment auto-expiry",
                },
              });
              remaining = remaining.sub(amount);
              appointmentCredited = appointmentCredited.add(amount);
            }
          } else {
            await tx.billItem.updateMany({
              where: { billId: bill.id, status: "active" },
              data: {
                status: "cancelled",
                cancelledAt: now,
                cancellationReason: "Missed appointment auto-expiry",
              },
            });
          }

          await tx.bill.update({
            where: { id: bill.id },
            data: {
              status: "cancelled",
              cancelledAt: now,
              cancellationReason: "Missed appointment auto-expiry",
            },
          });

          if (bill.medicationOrder) {
            await releaseReservations(tx, { medicationOrderId: bill.medicationOrder.id });
            await tx.medicationOrder.update({
              where: { id: bill.medicationOrder.id },
              data: { status: "cancelled", cancelledAt: now, cancellationReason: "Missed appointment auto-expiry" },
            });
          }
          if (bill.vaccinationOrder) {
            await releaseReservations(tx, { vaccinationOrderId: bill.vaccinationOrder.id });
            await tx.vaccinationOrder.update({
              where: { id: bill.vaccinationOrder.id },
              data: { status: "cancelled", rejectionReason: "Missed appointment auto-expiry" },
            });
          }
        }

        await tx.visit.update({
          where: { id: current.visit.id },
          data: {
            status: "cancelled",
            autoClosedReason: "missed appointment auto-expiry",
            cancellationReason: "Missed appointment: no check-in before the end of the prior day.",
            completedAt: null,
            doctorReviewRequired: false,
          },
        });
      }

      await tx.appointment.update({
        where: { id: current.id },
        data: {
          status: "no_show",
          noShowAt: now,
          cancelledAt: null,
          cancellationReason: "Missed appointment: prior scheduled date with no check-in.",
        },
      });

      await writeAudit({
        actorId: null,
        action: "appointment.auto_no_show",
        entityType: "appointment",
        entityId: current.id,
        metadata: {
          appointmentNumber: current.appointmentNumber,
          patientNumber: current.patient.patientNumber,
          creditedAmount: appointmentCredited.toString(),
        },
      }, tx);
      creditedAmount = creditedAmount.add(appointmentCredited);
      noShows += 1;
    });
  }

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
  });

  const systemActor = await prisma.staffUser.findFirst({
    where: { status: "active", role: { in: ["super_admin", "manager"] } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    include: { department: { select: { name: true } } },
  });

  for (const visit of staleVisits) {
    if (visit.status === "ongoing_treatment") continue;
    if (visit.admissions.some((admission) =>
      ["admitted", "discharge_initiated"].includes(admission.status),
    )) continue;
    const activeInjection = visit.medicationOrders.some((order) =>
      order.status === "in_progress" &&
      order.items.some((item) =>
        item.form.toLowerCase() === "injection" &&
        item.dosesAdministered < (item.dosesOrdered || 1),
      ),
    );
    if (activeInjection) continue;
    if (!systemActor) continue;

    const result = await closeVisitForPatientExit({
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
    }, {
      visitNumber: visit.visitNumber,
      reason: "Prior-day outpatient session auto-expired",
      idempotencyKey: `session-expiry:${visit.id}`,
    });

    await prisma.visit.update({
      where: { id: visit.id },
      data: {
        autoClosedReason: "prior-day outpatient auto-expiry",
        patientExitReason: "Prior-day outpatient session auto-expired",
        autoClosedCreditedAmount: new Prisma.Decimal(result.creditedAmount),
      },
    });
    await writeAudit({
      actorId: systemActor.id,
      action: "visit.auto_expired",
      entityType: "visit",
      entityId: visit.id,
      metadata: {
        visitNumber: visit.visitNumber,
        patientNumber: visit.patient.patientNumber,
        status: result.status,
        creditedAmount: result.creditedAmount,
      },
    });
    staleVisitsClosed += 1;
  }

  return {
    noShows,
    staleVisitsClosed,
    creditedAmount: Number(creditedAmount),
  };
}
