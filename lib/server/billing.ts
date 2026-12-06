import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/prisma";
import { appointmentInclude, toAppointmentDto } from "@/lib/server/appointments";

type DbWriter = PrismaTypes.TransactionClient;

export const billInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      patientType: true,
      isStaff: true,
    },
  },
  items: { orderBy: { createdAt: "asc" as const } },
  payments: {
    include: { cashier: { select: { name: true, staffCode: true } } },
    orderBy: { paidAt: "desc" as const },
  },
  labRequest: {
    select: {
      patientPayConsentReason: true,
    },
  },
  createdBy: { select: { name: true, staffCode: true } },
} satisfies PrismaTypes.BillInclude;

type BillWithDetails = PrismaTypes.BillGetPayload<{ include: typeof billInclude }>;

export function toBillDto(bill: BillWithDetails, configuredStaffDiscount?: Prisma.Decimal | number) {
  const payment = bill.payments[0];
  const subtotal = Number(bill.subtotal);
  const discount = bill.status === "pending" && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(configuredStaffDiscount)
    : Number(bill.discountPercent);
  const discountAmount = bill.status === "pending" && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(money(new Prisma.Decimal(subtotal).mul(discount).div(100)))
    : Number(bill.discountAmount);
  const total = bill.status === "pending" && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(money(new Prisma.Decimal(subtotal).sub(discountAmount)))
    : Number(bill.total);
  return {
    id: bill.billNumber,
    patientId: bill.patient.patientNumber,
    patientName: `${bill.patient.firstName} ${bill.patient.lastName}`.trim(),
    patientType: bill.patient.patientType,
    isStaff: bill.patient.isStaff,
    visitId: bill.visitId ?? undefined,
    date: bill.createdAt.toISOString().slice(0, 10),
    status: bill.status,
    type: bill.type,
    destination: bill.destination ?? undefined,
    items: bill.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      lineTotal: Number(item.lineTotal),
      sourceDepartment: item.sourceDepartment ?? undefined,
      sourceId: item.sourceId ?? undefined,
    })),
    subtotal,
    discount,
    discountAmount,
    originalTotal: subtotal,
    total,
    paymentMethod: payment?.method,
    paymentReference: payment?.externalReference ?? payment?.paymentNumber,
    paymentDate: payment?.paidAt.toISOString().slice(0, 10),
    processedBy: payment?.cashier.name,
    receiptNumber: payment?.paymentNumber,
    notes: bill.notes ?? undefined,
    patientPayConsentReason: bill.labRequest?.patientPayConsentReason ?? undefined,
    cancellationReason: bill.cancellationReason ?? undefined,
    cancelledAt: bill.cancelledAt?.toISOString(),
    createdBy: bill.createdBy.name,
  };
}

export function money(value: Prisma.Decimal | number | string) {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export async function nextBillNumber(tx: DbWriter) {
  const counter = await tx.billCounter.upsert({
    where: { id: "bill" },
    create: { id: "bill", value: 1001 },
    update: { value: { increment: 1 } },
  });
  return `BILL-${counter.value}`;
}

async function nextReceiptNumber(tx: DbWriter) {
  const counter = await tx.receiptCounter.upsert({
    where: { id: "receipt" },
    create: { id: "receipt", value: 1001 },
    update: { value: { increment: 1 } },
  });
  return `R-${counter.value}`;
}

function accountTransactionNumber() {
  return `AT-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
}

export async function createConsultationBillForVisit(
  tx: DbWriter,
  visitId: string,
  actorId: string,
) {
  const visit = await tx.visit.findUnique({
    where: { id: visitId },
    include: {
      patient: true,
      doctor: { include: { department: { select: { name: true } } } },
    },
  });
  if (!visit) throw new ApiError(404, "Visit not found.", "VISIT_NOT_FOUND");
  if (visit.patient.patientType !== "cash") return null;
  if (visit.status !== "awaiting_payment") {
    throw new ApiError(409, "This visit is not awaiting consultation payment.", "INVALID_VISIT_BILLING_STATE");
  }

  const sourceKey = `consultation:${visit.id}`;
  const existing = await tx.bill.findUnique({ where: { sourceKey }, include: billInclude });
  if (existing) return existing;

  const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" } });
  if (!settings) throw new ApiError(500, "Hospital pricing settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");

  const department = visit.doctor?.department?.name.toLowerCase();
  const fee = department === "pediatrics"
    ? settings.pediatricsFee
    : ["cardiology", "orthopedics", "obstetrics & gynecology", "ophthalmology"].includes(department ?? "")
      ? settings.specialistFee
      : settings.generalMedicineFee;
  const amount = money(fee);
  const billNumber = await nextBillNumber(tx);
  const label = visit.doctor?.name ? `Consultation with ${visit.doctor.name}` : "Consultation Fee";

  const bill = await tx.bill.create({
    data: {
      billNumber,
      patientId: visit.patientId,
      visitId: visit.id,
      sourceKey,
      type: "consultation",
      status: "pending",
      subtotal: amount,
      total: amount,
      createdById: actorId,
      items: {
        create: { description: label, quantity: 1, unitPrice: amount, lineTotal: amount, sourceDepartment: "doctor", sourceId: visit.id },
      },
    },
    include: billInclude,
  });
  await writeAudit({
    actorId,
    action: "billing.consultation_bill_created",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber, patientNumber: visit.patient.patientNumber, visitNumber: visit.visitNumber, amount: amount.toString() },
  }, tx);
  return bill;
}

async function consultationPrice(tx: DbWriter, staffCode: string) {
  const doctor = await tx.staffUser.findFirst({
    where: { staffCode, role: "doctor", status: "active" },
    include: { department: { select: { name: true } } },
  });
  if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
  const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" } });
  if (!settings) throw new ApiError(500, "Hospital pricing settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
  const department = doctor.department?.name.toLowerCase();
  const fee = department === "pediatrics"
    ? settings.pediatricsFee
    : ["cardiology", "orthopedics", "obstetrics & gynecology", "ophthalmology"].includes(department ?? "")
      ? settings.specialistFee
      : settings.generalMedicineFee;
  return { doctor, settings, fee: money(fee) };
}

export async function getConsultationChangeContext(billNumber: string) {
  const bill = await prisma.bill.findUnique({
    where: { billNumber },
    include: {
      ...billInclude,
      visit: { include: { doctor: { select: { staffCode: true, name: true } }, appointment: true } },
    },
  });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (bill.type !== "consultation" || !bill.visit?.appointment) {
    throw new ApiError(409, "This bill is not linked to an editable consultation appointment.", "CONSULTATION_CONTEXT_UNAVAILABLE");
  }
  const [settings, hospitalSettings, appointment, paidBills] = await Promise.all([
    prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true } }),
    prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } }),
    prisma.appointment.findUnique({ where: { id: bill.visit.appointment.id }, include: appointmentInclude }),
    prisma.bill.findMany({
      where: { visitId: bill.visitId, type: "consultation", status: "paid" },
      select: { total: true },
    }),
  ]);
  if (!appointment) throw new ApiError(404, "Consultation appointment not found.", "APPOINTMENT_NOT_FOUND");
  const paidTotal = Number(money(paidBills.reduce((sum, paidBill) => sum.add(paidBill.total), new Prisma.Decimal(0))));
  return {
    bill: toBillDto(bill, settings?.staffDiscount),
    appointment: toAppointmentDto(appointment, hospitalSettings?.timezone ?? "Africa/Lagos"),
    paidTotal,
  };
}

export async function changeConsultationInTransaction(
  tx: DbWriter,
  input: { billNumber: string; doctorCode: string; consultationType: string; actorId: string; idempotencyKey: string },
) {
  const bill = await tx.bill.findUnique({
    where: { billNumber: input.billNumber },
    include: { ...billInclude, visit: { include: { appointment: true, doctor: { include: { department: true } } } } },
  });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (bill.type !== "consultation" || bill.patient.patientType !== "cash" || !bill.visit?.appointment) {
    throw new ApiError(409, "This bill is not an editable cash consultation.", "CONSULTATION_CONTEXT_UNAVAILABLE");
  }
  const visit = bill.visit;
  const appointment = visit.appointment;
  if (!appointment) throw new ApiError(409, "This consultation is not linked to an appointment.", "CONSULTATION_CONTEXT_UNAVAILABLE");
  if (appointment.consultationChangeKey === input.idempotencyKey) {
    if (visit.doctor?.staffCode !== input.doctorCode || appointment.consultationType !== input.consultationType) {
      throw new ApiError(409, "This request key was already used for a different consultation change.", "IDEMPOTENCY_KEY_REUSED");
    }
    const latest = await tx.bill.findFirst({ where: { visitId: visit.id, type: "consultation", status: { in: ["pending", "paid"] } }, include: billInclude, orderBy: { createdAt: "desc" } });
    return latest ?? bill;
  }
  if (!(bill.status === "pending" || bill.status === "paid")) throw new ApiError(409, "Only pending or paid consultation bills can be changed.", "INVALID_BILL_STATE");
  if (!(visit.status === "awaiting_payment" || visit.status === "awaiting_vitals")) {
    throw new ApiError(409, "This consultation has progressed beyond vitals and can no longer be changed.", "VISIT_ALREADY_STARTED");
  }
  const oldDoctor = visit.doctor;
  if (!oldDoctor) throw new ApiError(409, "The current consultation doctor is unavailable.", "DOCTOR_UNAVAILABLE");
  const { doctor: newDoctor, settings, fee: newBaseFee } = await consultationPrice(tx, input.doctorCode);
  const discountPercent = bill.patient.isStaff ? money(settings.staffDiscount) : money(0);
  const newNetFee = money(newBaseFee.sub(newBaseFee.mul(discountPercent).div(100)));
  const paidBills = await tx.bill.findMany({
    where: { visitId: visit.id, type: "consultation", status: "paid" },
    select: { id: true, total: true },
    orderBy: { createdAt: "desc" },
  });
  const oldPaymentAmount = money(paidBills.reduce((sum, paidBill) => sum.add(paidBill.total), new Prisma.Decimal(0)));

  const appointmentUpdate = await tx.appointment.updateMany({
    where: { id: appointment.id, consultationChangeKey: appointment.consultationChangeKey },
    data: { doctorId: newDoctor.id, consultationType: input.consultationType, consultationChangeKey: input.idempotencyKey },
  });
  if (appointmentUpdate.count !== 1) {
    const currentAppointment = await tx.appointment.findUnique({
      where: { id: appointment.id },
      include: { visit: true, doctor: { select: { staffCode: true } } },
    });
    if (
      currentAppointment?.consultationChangeKey === input.idempotencyKey &&
      currentAppointment.doctor?.staffCode === input.doctorCode &&
      currentAppointment.consultationType === input.consultationType
    ) {
      const currentBill = await tx.bill.findFirst({
        where: { visitId: visit.id, type: "consultation", status: { in: ["pending", "paid"] } },
        include: billInclude,
        orderBy: { createdAt: "desc" },
      });
      if (currentBill) return currentBill;
    }
    throw new ApiError(409, "This consultation was changed by another request. Refresh and try again.", "CONSULTATION_CHANGED_CONCURRENTLY");
  }
  await tx.visit.update({ where: { id: visit.id }, data: { doctorId: newDoctor.id, type: input.consultationType } });

  let resultBill: BillWithDetails = bill;
  const amountDifference = money(newNetFee.sub(oldPaymentAmount));
  if (bill.status === "pending") {
    await tx.bill.update({
      where: { id: bill.id },
      data: { status: "cancelled", cancelledById: input.actorId, cancelledAt: new Date(), cancellationReason: "Consultation changed before payment", cancellationKey: `consultation-edit:${input.idempotencyKey}` },
    });
  }
  if (oldPaymentAmount.eq(0)) {
    resultBill = await tx.bill.create({
      data: {
        billNumber: await nextBillNumber(tx), patientId: bill.patientId, visitId: visit.id,
        sourceKey: `consultation-revision:${input.idempotencyKey}`, type: "consultation", status: "pending",
        subtotal: newBaseFee, total: newBaseFee, createdById: input.actorId,
        items: { create: { description: `${input.consultationType} consultation with ${newDoctor.name}`, quantity: 1, unitPrice: newBaseFee, lineTotal: newBaseFee, sourceDepartment: "doctor", sourceId: visit.id } },
      }, include: billInclude,
    });
  } else if (amountDifference.gt(0)) {
    resultBill = await tx.bill.create({
      data: {
        billNumber: await nextBillNumber(tx), patientId: bill.patientId, visitId: visit.id,
        sourceKey: `consultation-upgrade:${input.idempotencyKey}`, type: "consultation", status: "pending",
        subtotal: amountDifference, total: amountDifference, applyStaffDiscount: false, createdById: input.actorId,
        items: { create: { description: `Consultation fee adjustment for ${newDoctor.name}`, quantity: 1, unitPrice: amountDifference, lineTotal: amountDifference, sourceDepartment: "doctor", sourceId: visit.id } },
      }, include: billInclude,
    });
    await tx.visit.update({ where: { id: visit.id }, data: { status: "awaiting_payment" } });
  } else {
    if (bill.status === "pending") {
      await tx.visit.update({ where: { id: visit.id }, data: { status: "awaiting_vitals" } });
      const alreadyPaidBill = paidBills[0];
      if (alreadyPaidBill) {
        resultBill = await tx.bill.findUniqueOrThrow({ where: { id: alreadyPaidBill.id }, include: billInclude });
      }
    }
  }
  if (amountDifference.lt(0)) {
    const credit = amountDifference.abs();
    const account = await tx.patientAccount.upsert({ where: { patientId: bill.patientId }, create: { patientId: bill.patientId, balance: credit }, update: { balance: { increment: credit } } });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: accountTransactionNumber(), accountId: account.id,
        type: "consultation_adjustment_credit", amount: credit, balanceAfter: account.balance,
        billId: paidBills[0]?.id ?? bill.id, actorId: input.actorId,
        reason: `Consultation downgrade adjustment for ${bill.billNumber}`,
        idempotencyKey: `consultation-credit:${input.idempotencyKey}`,
      },
    });
  }
  await writeAudit({
    actorId: input.actorId, action: "billing.consultation_changed", entityType: "bill", entityId: bill.id,
    metadata: { billNumber: input.billNumber, fromDoctor: oldDoctor.staffCode, toDoctor: newDoctor.staffCode, consultationType: input.consultationType, amountDifference: amountDifference.toString(), resultingBill: resultBill.billNumber },
  }, tx);
  return resultBill;
}

export async function payBillInTransaction(
  tx: DbWriter,
  input: {
    billNumber: string;
    method: "cash" | "card" | "transfer" | "balance";
    reference?: string;
    idempotencyKey: string;
    actorId: string;
  },
) {
  const prior = await tx.billPayment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { bill: true } });
  if (prior) {
    if (prior.bill.billNumber !== input.billNumber) throw new ApiError(409, "This payment request key was already used for another bill.", "IDEMPOTENCY_KEY_REUSED");
    if (prior.method !== input.method || prior.externalReference !== (input.reference?.trim() || null)) {
      throw new ApiError(409, "This payment request key was already used with different payment details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return tx.bill.findUniqueOrThrow({ where: { id: prior.billId }, include: billInclude });
  }

  const bill = await tx.bill.findUnique({ where: { billNumber: input.billNumber }, include: billInclude });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  const labRequest = bill.type === "laboratory"
    ? await tx.labRequest.findUnique({
        where: { billId: bill.id },
        select: { id: true, status: true, patientPayConsentAt: true },
      })
    : null;
  if (bill.status !== "pending") throw new ApiError(409, "Only pending bills can be paid.", "INVALID_BILL_STATE");
  const isConsentedPatientPayBill = bill.type === "laboratory" && !!labRequest?.patientPayConsentAt;
  if (bill.patient.patientType !== "cash" && !isConsentedPatientPayBill) {
    throw new ApiError(409, "HMO billing is handled through HMO authorization.", "HMO_BILLING_UNAVAILABLE");
  }
  if (input.method === "balance" && bill.patient.patientType !== "cash") {
    throw new ApiError(400, "Patient account balance can only be used for cash patients.", "INVALID_BALANCE_PAYMENT");
  }

  const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true } });
  const subtotal = money(bill.subtotal);
  const discountPercent = bill.applyStaffDiscount && bill.patient.isStaff ? money(settings?.staffDiscount ?? 0) : money(0);
  const discountAmount = money(subtotal.mul(discountPercent).div(100));
  const total = money(subtotal.sub(discountAmount));

  if (input.method === "balance") {
    const account = await tx.patientAccount.upsert({
      where: { patientId: bill.patientId },
      create: { patientId: bill.patientId, balance: 0 },
      update: {},
    });
    const debited = await tx.patientAccount.updateMany({
      where: { id: account.id, balance: { gte: total } },
      data: { balance: { decrement: total } },
    });
    if (debited.count !== 1) throw new ApiError(409, "Patient account balance is insufficient.", "INSUFFICIENT_ACCOUNT_BALANCE");
  }

  const settled = await tx.bill.updateMany({
    where: { id: bill.id, status: "pending" },
    data: { status: "paid", discountPercent, discountAmount, total },
  });
  if (settled.count !== 1) throw new ApiError(409, "This bill was already updated. Refresh and try again.", "BILL_ALREADY_SETTLED");

  const payment = await tx.billPayment.create({
    data: {
      paymentNumber: await nextReceiptNumber(tx),
      billId: bill.id,
      amount: total,
      method: input.method,
      externalReference: input.reference?.trim() || null,
      cashierId: input.actorId,
      idempotencyKey: input.idempotencyKey,
    },
  });

  if (input.method === "balance") {
    const account = await tx.patientAccount.findUniqueOrThrow({ where: { patientId: bill.patientId } });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: accountTransactionNumber(),
        accountId: account.id,
        type: "bill_debit",
        amount: total,
        balanceAfter: account.balance,
        billId: bill.id,
        paymentId: payment.id,
        actorId: input.actorId,
        reason: `Payment for ${bill.billNumber}`,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  if (bill.visitId && bill.type === "consultation") {
    await tx.visit.updateMany({ where: { id: bill.visitId, status: "awaiting_payment" }, data: { status: "awaiting_vitals" } });
  }
  if (bill.type === "laboratory") {
    if (!labRequest || labRequest.status !== "awaiting_payment") {
      throw new ApiError(409, "The laboratory request is no longer awaiting payment.", "INVALID_LAB_PAYMENT_STATE");
    }
    const authorized = await tx.labRequest.updateMany({
      where: { id: labRequest.id, status: "awaiting_payment" },
      data: { status: "authorized" },
    });
    if (authorized.count !== 1) throw new ApiError(409, "The laboratory request state changed. Refresh and try again.", "INVALID_LAB_PAYMENT_STATE");
  }
  if (bill.type === "pharmacy") {
    await tx.medicationOrder.updateMany({
      where: { billId: bill.id, status: "awaiting_payment" },
      data: { status: "authorized" },
    });
  }
  if (bill.type === "vaccination") {
    await tx.vaccinationOrder.updateMany({
      where: { billId: bill.id, status: "awaiting_payment" },
      data: { status: "authorized" },
    });
  }

  await writeAudit({
    actorId: input.actorId,
    action: "billing.payment_recorded",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber: bill.billNumber, paymentNumber: payment.paymentNumber, method: payment.method, amount: total.toString() },
  }, tx);
  return tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
}

export async function cancelBillInTransaction(
  tx: DbWriter,
  input: { billNumber: string; reason: string; actorId: string; idempotencyKey: string },
) {
  const prior = await tx.bill.findUnique({ where: { cancellationKey: input.idempotencyKey }, include: billInclude });
  if (prior) {
    if (prior.billNumber !== input.billNumber) throw new ApiError(409, "This cancellation request key was already used for another bill.", "IDEMPOTENCY_KEY_REUSED");
    if (prior.cancellationReason !== input.reason.trim()) throw new ApiError(409, "This cancellation request key was already used with a different reason.", "IDEMPOTENCY_KEY_REUSED");
    return prior;
  }
  const bill = await tx.bill.findUnique({ where: { billNumber: input.billNumber }, include: billInclude });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (!input.reason.trim()) throw new ApiError(400, "A cancellation reason is required.", "CANCELLATION_REASON_REQUIRED");
  if (!(["pending", "paid"] as const).includes(bill.status as "pending" | "paid")) {
    throw new ApiError(409, "This bill cannot be cancelled in its current state.", "INVALID_BILL_STATE");
  }
  const labRequest = bill.type === "laboratory"
    ? await tx.labRequest.findUnique({
        where: { billId: bill.id },
        select: { id: true, status: true, patientPayConsentAt: true },
      })
    : null;
  if (labRequest && ["in_progress", "completed"].includes(labRequest.status)) {
    throw new ApiError(409, "Laboratory work has started or completed and this bill cannot be cancelled.", "LAB_WORK_ALREADY_STARTED");
  }
  const cancelled = await tx.bill.updateMany({
    where: { id: bill.id, status: bill.status },
    data: {
      status: "cancelled",
      cancelledById: input.actorId,
      cancelledAt: new Date(),
      cancellationReason: input.reason.trim(),
      cancellationKey: input.idempotencyKey,
    },
  });
  if (cancelled.count !== 1) {
    const retry = await tx.bill.findUnique({ where: { cancellationKey: input.idempotencyKey }, include: billInclude });
    if (retry?.billNumber === input.billNumber && retry.cancellationReason === input.reason.trim()) return retry;
    throw new ApiError(409, "This bill was already updated. Refresh and try again.", "BILL_ALREADY_UPDATED");
  }
  if (bill.status === "paid") {
    if (bill.type === "deposit") throw new ApiError(409, "Deposits cannot be cancelled after crediting the patient account.", "DEPOSIT_ALREADY_CREDITED");
    const isConsentedPatientPayBill = bill.type === "laboratory" && !!labRequest?.patientPayConsentAt;
    if (bill.patient.patientType !== "cash" && !isConsentedPatientPayBill) {
      throw new ApiError(409, "HMO bill reversal is handled through HMO claims.", "HMO_REVERSAL_UNAVAILABLE");
    }

    const account = await tx.patientAccount.upsert({
      where: { patientId: bill.patientId },
      create: { patientId: bill.patientId, balance: 0 },
      update: {},
    });
    const updatedAccount = await tx.patientAccount.update({ where: { id: account.id }, data: { balance: { increment: bill.total } } });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: accountTransactionNumber(),
        accountId: account.id,
        type: "cancellation_credit",
        amount: bill.total,
        balanceAfter: updatedAccount.balance,
        billId: bill.id,
        actorId: input.actorId,
        reason: input.reason.trim(),
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  const updated = await tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
  if (bill.visitId) await tx.visit.updateMany({ where: { id: bill.visitId, status: "awaiting_payment" }, data: { status: "cancelled" } });
  if (labRequest) {
    const cancelledLabRequest = await tx.labRequest.updateMany({
      where: { id: labRequest.id, status: { in: ["awaiting_payment", "authorized"] } },
      data: { status: "cancelled" },
    });
    if (cancelledLabRequest.count !== 1) {
      throw new ApiError(409, "Laboratory work started while the bill was being cancelled. Refresh and review the request.", "LAB_WORK_ALREADY_STARTED");
    }
  }
  await writeAudit({
    actorId: input.actorId,
    action: bill.status === "paid" ? "billing.paid_bill_cancelled_and_credited" : "billing.pending_bill_cancelled",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber: bill.billNumber, reason: input.reason.trim(), credit: bill.status === "paid" ? bill.total.toString() : "0" },
  }, tx);
  return updated;
}

export async function createDepositInTransaction(
  tx: DbWriter,
  input: {
    patientNumber: string;
    amount: number;
    method: "cash" | "card" | "transfer";
    reference?: string;
    idempotencyKey: string;
    actorId: string;
  },
) {
  const prior = await tx.patientAccountTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: {
      bill: true,
      account: { include: { patient: { select: { patientNumber: true } } } },
      payment: true,
    },
  });
  if (prior) {
    if (prior.type !== "deposit_credit") throw new ApiError(409, "This request key was already used for another operation.", "IDEMPOTENCY_KEY_REUSED");
    const requestedAmount = money(input.amount);
    const priorPayment = prior.payment;
    if (
      prior.account.patient.patientNumber !== input.patientNumber ||
      !prior.bill ||
      !prior.bill.subtotal.equals(requestedAmount) ||
      !priorPayment ||
      priorPayment.method !== input.method ||
      priorPayment.externalReference !== (input.reference?.trim() || null)
    ) {
      throw new ApiError(409, "This request key was already used with different deposit details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return tx.bill.findUniqueOrThrow({ where: { id: prior.bill.id }, include: billInclude });
  }
  const patient = await tx.patient.findFirst({ where: { patientNumber: input.patientNumber, archivedAt: null } });
  if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
  if (patient.patientType !== "cash") throw new ApiError(409, "Deposits are only available for cash patients.", "HMO_DEPOSIT_UNAVAILABLE");
  const amount = money(input.amount);
  if (amount.lte(0)) throw new ApiError(400, "Deposit amount must be greater than zero.", "INVALID_DEPOSIT_AMOUNT");

  const billNumber = await nextBillNumber(tx);
  const bill = await tx.bill.create({
    data: {
      billNumber,
      patientId: patient.id,
      sourceKey: `deposit:${input.idempotencyKey}`,
      type: "deposit",
      status: "paid",
      subtotal: amount,
      total: amount,
      createdById: input.actorId,
      items: { create: { description: "Account Deposit", quantity: 1, unitPrice: amount, lineTotal: amount, sourceDepartment: "cash_point" } },
    },
  });
  const payment = await tx.billPayment.create({
    data: {
      paymentNumber: await nextReceiptNumber(tx),
      billId: bill.id,
      amount,
      method: input.method,
      externalReference: input.reference?.trim() || null,
      cashierId: input.actorId,
      idempotencyKey: input.idempotencyKey,
    },
  });
  const account = await tx.patientAccount.upsert({
    where: { patientId: patient.id },
    create: { patientId: patient.id, balance: amount },
    update: { balance: { increment: amount } },
  });
  await tx.patientAccountTransaction.create({
    data: {
      transactionNumber: accountTransactionNumber(),
      accountId: account.id,
      type: "deposit_credit",
      amount,
      balanceAfter: account.balance,
      billId: bill.id,
      paymentId: payment.id,
      actorId: input.actorId,
      reason: `Deposit to patient account (${billNumber})`,
      idempotencyKey: input.idempotencyKey,
    },
  });
  await writeAudit({
    actorId: input.actorId,
    action: "billing.account_deposit_recorded",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber, patientNumber: patient.patientNumber, method: input.method, amount: amount.toString() },
  }, tx);
  return tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
}

export async function getPatientAccount(patientNumber: string) {
  const account = await prisma.patientAccount.findFirst({
    where: { patient: { patientNumber, archivedAt: null } },
    include: { patient: { select: { patientNumber: true, firstName: true, lastName: true } } },
  });
  return account ? {
    patientNumber: account.patient.patientNumber,
    patientName: `${account.patient.firstName} ${account.patient.lastName}`.trim(),
    balance: Number(account.balance),
    transactions: await prisma.patientAccountTransaction.findMany({
      where: { accountId: account.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { actor: { select: { name: true } }, bill: { select: { billNumber: true } } },
    }).then((rows) => rows.map((row) => ({
      id: row.transactionNumber,
      type: row.type,
      amount: Number(row.amount),
      balanceAfter: Number(row.balanceAfter),
      billId: row.bill?.billNumber,
      reason: row.reason,
      actor: row.actor?.name,
      createdAt: row.createdAt.toISOString(),
    }))),
  } : { patientNumber, patientName: "", balance: 0, transactions: [] };
}
