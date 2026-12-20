import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { releaseReservations } from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";
import { appointmentInclude, toAppointmentDto } from "@/lib/server/appointments";
import { completeVisitAfterPharmacyClearance } from "@/lib/server/visit-workflow";
import { normalizeAppointmentTypes } from "@/lib/shared/hospital-config";

type DbWriter = PrismaTypes.TransactionClient;

export const billInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      patientType: true,
      isStaff: true,
      hmoProvider: { select: { name: true } },
    },
  },
  items: { orderBy: { createdAt: "asc" as const } },
  payments: {
    include: { cashier: { select: { name: true, staffCode: true } } },
    orderBy: { paidAt: "desc" as const },
  },
  labRequest: {
    select: {
      patientPayConsentAt: true,
      patientPayConsentReason: true,
    },
  },
  visit: {
    select: {
      visitNumber: true,
      status: true,
      paymentMode: true,
      patientPayConsentReason: true,
      patient: { select: { patientType: true } },
    },
  },
  originalHmoClaim: { select: { claimNumber: true } },
  patientPayConsentBy: { select: { name: true, staffCode: true } },
  medicationOrder: {
    select: {
      patientPayConsentAt: true,
      patientPayConsentReason: true,
      items: {
        select: {
          id: true,
          nameSnapshot: true,
          form: true,
          dosesOrdered: true,
          dosesPaid: true,
          dosesAuthorized: true,
          dosesAdministered: true,
          bundleForItemId: true,
          bundleRole: true,
        },
      },
    },
  },
  createdBy: { select: { name: true, staffCode: true } },
} satisfies PrismaTypes.BillInclude;

type BillWithDetails = PrismaTypes.BillGetPayload<{ include: typeof billInclude }>;

export function toBillDto(bill: BillWithDetails, configuredStaffDiscount?: Prisma.Decimal | number) {
  const payment = bill.payments[0];
  const subtotal = Number(bill.subtotal);
  const paidAmount = Number(money(bill.payments.reduce((sum, entry) => sum.add(entry.amount), new Prisma.Decimal(0))));
  const discount = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(configuredStaffDiscount)
    : Number(bill.discountPercent);
  const discountAmount = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(money(new Prisma.Decimal(subtotal).mul(discount).div(100)))
    : Number(bill.discountAmount);
  const total = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff && configuredStaffDiscount !== undefined
    ? Number(money(new Prisma.Decimal(subtotal).sub(discountAmount)))
    : Number(bill.total);
  const hmoCoveredAmount = bill.hmoCoverageMode
    ? Number(money(bill.hmoCoveredAmount))
    : 0;
  const patientShareAmount = bill.hmoCoverageMode
    ? Number(money(bill.patientShareAmount))
    : total;
  const doseItems = (bill.medicationOrder?.items ?? [])
    .filter((item) => item.form.toLowerCase() === "injection" && item.dosesOrdered > 0)
    .map((item) => {
      const accessories = (bill.medicationOrder?.items ?? []).filter((candidate) => candidate.bundleForItemId === item.id);
      const baseSourceIds = [item.id, ...accessories.filter((candidate) => candidate.bundleRole !== "cannula").map((candidate) => candidate.id)];
      const cannulaSourceIds = accessories.filter((candidate) => candidate.bundleRole === "cannula").map((candidate) => candidate.id);
      const baseLineTotal = bill.items.filter((line) => line.sourceId && baseSourceIds.includes(line.sourceId))
        .reduce((sum, line) => sum.add(bill.hmoCoverageMode ? line.patientShareAmount : line.lineTotal), new Prisma.Decimal(0));
      const cannulaLineTotal = bill.items.filter((line) => line.sourceId && cannulaSourceIds.includes(line.sourceId))
        .reduce((sum, line) => sum.add(bill.hmoCoverageMode ? line.patientShareAmount : line.lineTotal), new Prisma.Decimal(0));
      const totalRatioDecimal = bill.hmoCoverageMode
        ? new Prisma.Decimal(1)
        : bill.subtotal.isZero() ? new Prisma.Decimal(1) : new Prisma.Decimal(total).div(bill.subtotal);
      const additionalDoseAmount = baseLineTotal.mul(totalRatioDecimal).div(item.dosesOrdered).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
      const firstDoseAmount = additionalDoseAmount.add(
        item.dosesPaid === 0 ? cannulaLineTotal.mul(totalRatioDecimal) : 0,
      ).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
      return {
        id: item.id,
        name: item.nameSnapshot,
        dosesOrdered: item.dosesOrdered,
        dosesPaid: item.dosesPaid,
        dosesAuthorized: item.dosesAuthorized,
        dosesAdministered: item.dosesAdministered,
        amountPerDose: Number(additionalDoseAmount),
        firstDoseAmount: Number(firstDoseAmount),
        additionalDoseAmount: Number(additionalDoseAmount),
      };
    });
  return {
    id: bill.billNumber,
    patientId: bill.patient.patientNumber,
    patientName: `${bill.patient.firstName} ${bill.patient.lastName}`.trim(),
    patientType: bill.patient.patientType,
    hmoProviderName: bill.patient.hmoProvider?.name ?? undefined,
    isStaff: bill.patient.isStaff,
    visitId: bill.visitId ?? undefined,
    visitNumber: bill.visit?.visitNumber,
    visitStatus: bill.visit?.status,
    canUseAccountBalance: (bill.visit?.paymentMode ?? bill.visit?.patient.patientType ?? bill.patient.patientType) === "cash"
      || Boolean(bill.hmoCoverageMode && bill.patientShareAmount.gt(0))
      || Boolean(bill.patientPayConsentAt || bill.labRequest?.patientPayConsentAt || bill.medicationOrder?.patientPayConsentAt),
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
      hmoDecision: item.hmoDecision ?? undefined,
      hmoCoverageMode: item.hmoCoverageMode ?? undefined,
      hmoCoveragePercent: item.hmoCoveragePercent === null ? undefined : Number(item.hmoCoveragePercent),
      hmoCoveredAmount: bill.hmoCoverageMode ? Number(item.hmoCoveredAmount) : 0,
      patientShareAmount: bill.hmoCoverageMode ? Number(item.patientShareAmount) : Number(item.lineTotal),
      hmoDecisionNote: item.hmoDecisionNote ?? undefined,
      sourceDepartment: item.sourceDepartment ?? undefined,
      sourceId: item.sourceId ?? undefined,
    })),
    subtotal,
    discount,
    discountAmount,
    originalTotal: subtotal,
    total,
    hmoCoverageMode: bill.hmoCoverageMode ?? undefined,
    hmoCoveredAmount,
    patientShareAmount,
    hmoAuthorizationCode: bill.hmoAuthorizationCode ?? undefined,
    hmoDecisionNote: bill.hmoDecisionNote ?? undefined,
    paidAmount,
    balanceDue: Number(money(Math.max(0, patientShareAmount - paidAmount))),
    doseItems,
    paymentMethod: payment?.method,
    paymentReference: payment?.externalReference ?? payment?.paymentNumber,
    paymentDate: payment?.paidAt.toISOString().slice(0, 10),
    lastPaymentAmount: payment ? Number(payment.amount) : 0,
    processedBy: payment?.cashier.name,
    receiptNumber: payment?.paymentNumber,
    notes: bill.notes ?? undefined,
    patientPayConsent: bill.patientPayConsentAt
      ? {
          recordedAt: bill.patientPayConsentAt.toISOString(),
          recordedBy: bill.patientPayConsentBy?.name ?? "",
          reason: bill.patientPayConsentReason ?? "",
        }
      : bill.labRequest?.patientPayConsentReason
        ? { reason: bill.labRequest.patientPayConsentReason }
        : bill.medicationOrder?.patientPayConsentReason
          ? { reason: bill.medicationOrder.patientPayConsentReason }
        : bill.visit?.patientPayConsentReason
          ? { reason: bill.visit.patientPayConsentReason }
          : undefined,
    patientPayConsentReason: bill.patientPayConsentReason
      ?? bill.labRequest?.patientPayConsentReason
      ?? bill.medicationOrder?.patientPayConsentReason
      ?? bill.visit?.patientPayConsentReason
      ?? undefined,
    originalHmoClaimId: bill.originalHmoClaim?.claimNumber ?? undefined,
    cancellationReason: bill.cancellationReason ?? undefined,
    cancelledAt: bill.cancelledAt?.toISOString(),
    createdBy: bill.createdBy.name,
  };
}

export function money(value: Prisma.Decimal | number | string) {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export type HmoCoverageMode = "full" | "percentage" | "fixed" | "itemized";
export type HmoLineCoverageMode = "full" | "percentage" | "fixed" | "excluded";

export type HmoCoverageLineInput = {
  id: string;
  amount: Prisma.Decimal | number | string;
  mode?: HmoLineCoverageMode;
  percentage?: number;
  fixedAmount?: Prisma.Decimal | number | string;
  note?: string;
};

export function calculateHmoCoverage(input: {
  mode: HmoCoverageMode;
  lines: HmoCoverageLineInput[];
  percentage?: number;
  fixedAmount?: Prisma.Decimal | number | string;
  note?: string;
}) {
  const amounts = input.lines.map((line) => money(line.amount));
  const total = money(amounts.reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0)));
  const normalizedPercentage = (percentage: number | undefined) => {
    if (percentage === undefined || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
      throw new ApiError(400, "Coverage percentage must be between 0 and 100.", "INVALID_HMO_PERCENTAGE");
    }
    return new Prisma.Decimal(percentage);
  };
  let coveredAmounts: Prisma.Decimal[];

  if (input.mode === "full") {
    coveredAmounts = amounts;
  } else if (input.mode === "percentage") {
    const ratio = normalizedPercentage(input.percentage).div(100);
    coveredAmounts = amounts.map((amount) => money(amount.mul(ratio)));
  } else if (input.mode === "fixed") {
    if (input.fixedAmount === undefined) {
      throw new ApiError(400, "A fixed coverage amount is required.", "FIXED_HMO_AMOUNT_REQUIRED");
    }
    const requested = money(input.fixedAmount);
    if (requested.lt(0)) throw new ApiError(400, "Fixed coverage cannot be negative.", "INVALID_FIXED_HMO_AMOUNT");
    const target = Prisma.Decimal.min(requested, total);
    coveredAmounts = allocateProportionally(amounts, target);
  } else {
    if (input.lines.some((line) => !line.mode)) {
      throw new ApiError(400, "Choose a coverage decision for every line item.", "ITEM_COVERAGE_REQUIRED");
    }
    coveredAmounts = input.lines.map((line, index) => {
      const amount = amounts[index];
      if (line.mode === "full") return amount;
      if (line.mode === "excluded") return new Prisma.Decimal(0);
      if (line.mode === "percentage") return money(amount.mul(normalizedPercentage(line.percentage).div(100)));
      if (line.mode === "fixed") {
        if (line.fixedAmount === undefined) {
          throw new ApiError(400, `A fixed coverage amount is required for ${line.id}.`, "FIXED_HMO_AMOUNT_REQUIRED");
        }
        const fixed = money(line.fixedAmount);
        if (fixed.lt(0)) throw new ApiError(400, `Coverage cannot be negative for ${line.id}.`, "INVALID_FIXED_HMO_AMOUNT");
        return Prisma.Decimal.min(fixed, amount);
      }
      throw new ApiError(400, `Invalid coverage mode for ${line.id}.`, "INVALID_ITEM_COVERAGE_MODE");
    });
  }

  const lines = input.lines.map((line, index) => {
    const amount = amounts[index];
    const covered = Prisma.Decimal.min(Prisma.Decimal.max(coveredAmounts[index] ?? 0, 0), amount);
    const patientShare = money(amount.sub(covered));
    const note = line.note?.trim() || input.note?.trim() || "";
    if (patientShare.gt(0) && !note) {
      throw new ApiError(400, `A decision note is required for reduced coverage on ${line.id}.`, "HMO_REDUCTION_NOTE_REQUIRED");
    }
    return {
      id: line.id,
      amount,
      hmoCoveredAmount: money(covered),
      patientShareAmount: patientShare,
      decision: covered.isZero() ? "rejected" : patientShare.isZero() ? "approved" : "partial",
      coverageMode: input.mode === "itemized" ? line.mode! : input.mode,
      coveragePercent: input.mode === "percentage"
        ? normalizedPercentage(input.percentage)
        : input.mode === "itemized" && line.mode === "percentage"
          ? normalizedPercentage(line.percentage)
          : null,
      decisionNote: note || null,
    };
  });
  const hmoCoveredAmount = money(lines.reduce((sum, line) => sum.add(line.hmoCoveredAmount), new Prisma.Decimal(0)));
  const patientShareAmount = money(total.sub(hmoCoveredAmount));
  if (!hmoCoveredAmount.add(patientShareAmount).equals(total)) {
    throw new ApiError(500, "HMO coverage allocation did not balance to the bill total.", "HMO_SPLIT_MISMATCH");
  }
  return {
    total,
    hmoCoveredAmount,
    patientShareAmount,
    lines,
  };
}

function allocateProportionally(amounts: Prisma.Decimal[], target: Prisma.Decimal) {
  const total = amounts.reduce((sum, amount) => sum.add(amount), new Prisma.Decimal(0));
  if (total.isZero() || target.isZero()) return amounts.map(() => new Prisma.Decimal(0));
  let allocated = new Prisma.Decimal(0);
  return amounts.map((amount, index) => {
    if (index === amounts.length - 1) return money(target.sub(allocated));
    const portion = money(target.mul(amount).div(total));
    allocated = allocated.add(portion);
    return portion;
  });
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
  feeOverride?: number,
) {
  const visit = await tx.visit.findUnique({
    where: { id: visitId },
    include: {
      patient: true,
      doctor: { include: { department: { select: { name: true } } } },
    },
  });
  if (!visit) throw new ApiError(404, "Visit not found.", "VISIT_NOT_FOUND");
  const paymentMode = visit.paymentMode ?? visit.patient.patientType;
  if (paymentMode !== "cash") return null;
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
  const amount = money(feeOverride === undefined ? fee : new Prisma.Decimal(feeOverride));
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
      patientPayConsentAt: visit.patientPayConsentAt,
      patientPayConsentById: visit.patientPayConsentById,
      patientPayConsentReason: visit.patientPayConsentReason,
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

async function consultationPrice(tx: DbWriter, staffCode: string, consultationType?: string) {
  const doctor = await tx.staffUser.findFirst({
    where: { staffCode, role: "doctor", status: "active" },
    include: { department: { select: { name: true } } },
  });
  if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
  const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" } });
  if (!settings) throw new ApiError(500, "Hospital pricing settings are unavailable.", "HOSPITAL_SETTINGS_MISSING");
  const configuredType = consultationType ? normalizeAppointmentTypes(settings.appointmentTypes).find((item) => item.value === consultationType && item.active) : undefined;
  if (consultationType && !configuredType) throw new ApiError(400, "Select an active appointment type.", "INVALID_APPOINTMENT_TYPE");
  if (configuredType && configuredType.routingTarget !== "doctor") throw new ApiError(400, "This appointment type is not routed to a doctor.", "INVALID_DOCTOR_APPOINTMENT_TYPE");
  if (configuredType?.defaultDepartmentCode) {
    const departmentCode = doctor.department?.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (departmentCode !== configuredType.defaultDepartmentCode) throw new ApiError(400, "Select a doctor in the appointment type's default department.", "APPOINTMENT_TYPE_DEPARTMENT_MISMATCH");
  }
  const department = doctor.department?.name.toLowerCase();
  const fee = configuredType ? new Prisma.Decimal(configuredType.defaultFee) : department === "pediatrics"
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
      visit: {
        include: {
          patient: { select: { patientType: true } },
          doctor: { select: { staffCode: true, name: true } },
          appointment: true,
        },
      },
    },
  });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (bill.type !== "consultation" || !bill.visit?.appointment) {
    throw new ApiError(409, "This bill is not linked to an editable consultation appointment.", "CONSULTATION_CONTEXT_UNAVAILABLE");
  }
  const [hospitalSettings, appointment, paidBills] = await Promise.all([
    prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true, timezone: true } }),
    prisma.appointment.findUnique({ where: { id: bill.visit.appointment.id }, include: appointmentInclude }),
    prisma.bill.findMany({
      where: { visitId: bill.visitId, type: "consultation", status: "paid" },
      select: { total: true },
    }),
  ]);
  if (!appointment) throw new ApiError(404, "Consultation appointment not found.", "APPOINTMENT_NOT_FOUND");
  const paidTotal = Number(money(paidBills.reduce((sum, paidBill) => sum.add(paidBill.total), new Prisma.Decimal(0))));
  return {
    bill: toBillDto(bill, hospitalSettings?.staffDiscount),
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
    include: {
      ...billInclude,
      visit: {
        include: {
          patient: { select: { patientType: true } },
          appointment: true,
          doctor: { include: { department: true } },
        },
      },
    },
  });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (
    bill.type !== "consultation" ||
    (bill.patient.patientType !== "cash" && bill.visit?.paymentMode !== "cash") ||
    !bill.visit?.appointment
  ) {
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
  const { doctor: newDoctor, settings, fee: newBaseFee } = await consultationPrice(tx, input.doctorCode, input.consultationType);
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
        transactionNumber: accountTransactionNumber(), patientId: bill.patientId, accountId: account.id,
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
    doseAllocations?: Array<{ itemId: string; doses: number }>;
    amount?: number;
  },
) {
  const prior = await tx.billPayment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { bill: true, medicationDoseAllocations: true } });
  if (prior) {
    if (prior.bill.billNumber !== input.billNumber) throw new ApiError(409, "This payment request key was already used for another bill.", "IDEMPOTENCY_KEY_REUSED");
    if (prior.method !== input.method || prior.externalReference !== (input.reference?.trim() || null)) {
      throw new ApiError(409, "This payment request key was already used with different payment details.", "IDEMPOTENCY_KEY_REUSED");
    }
    const requested = (input.doseAllocations ?? []).map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId));
    const recorded = prior.medicationDoseAllocations.map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId));
    if (JSON.stringify(requested) !== JSON.stringify(recorded)) {
      throw new ApiError(409, "This payment request key was already used with different dose allocations.", "IDEMPOTENCY_KEY_REUSED");
    }
    return tx.bill.findUniqueOrThrow({ where: { id: prior.billId }, include: billInclude });
  }

  const initialBill = await tx.bill.findUnique({ where: { billNumber: input.billNumber }, select: { id: true } });
  if (!initialBill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  await tx.$queryRaw`SELECT "id" FROM "bills" WHERE "id" = ${initialBill.id} FOR UPDATE`;
  const concurrentPrior = await tx.billPayment.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { bill: true, medicationDoseAllocations: true },
  });
  if (concurrentPrior) {
    const requested = (input.doseAllocations ?? []).map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId));
    const recorded = concurrentPrior.medicationDoseAllocations.map(({ itemId, doses }) => ({ itemId, doses })).sort((a, b) => a.itemId.localeCompare(b.itemId));
    if (
      concurrentPrior.bill.billNumber !== input.billNumber ||
      concurrentPrior.method !== input.method ||
      concurrentPrior.externalReference !== (input.reference?.trim() || null) ||
      JSON.stringify(requested) !== JSON.stringify(recorded)
    ) {
      throw new ApiError(409, "This payment request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return tx.bill.findUniqueOrThrow({ where: { id: concurrentPrior.billId }, include: billInclude });
  }
  const bill = await tx.bill.findUnique({ where: { id: initialBill.id }, include: billInclude });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  const labRequest = bill.type === "laboratory"
    ? await tx.labRequest.findUnique({
        where: { billId: bill.id },
        select: { id: true, status: true, patientPayConsentAt: true },
      })
    : null;
  if (bill.status !== "pending") throw new ApiError(409, "Only pending bills can be paid.", "INVALID_BILL_STATE");
  const visitPaymentMode = bill.visit
    ? bill.visit.paymentMode ?? bill.visit.patient.patientType
    : bill.patient.patientType;
  const isConsentedPatientPayBill =
    !!bill.patientPayConsentAt ||
    !!labRequest?.patientPayConsentAt ||
    !!bill.medicationOrder?.patientPayConsentAt;
  if (visitPaymentMode !== "cash" && !isConsentedPatientPayBill && !bill.hmoCoverageMode) {
    throw new ApiError(409, "HMO billing is handled through HMO authorization.", "HMO_BILLING_UNAVAILABLE");
  }
  if (visitPaymentMode !== "cash" && bill.hmoCoverageMode && !money(bill.hmoCoveredAmount.add(bill.patientShareAmount)).equals(money(bill.total))) {
    throw new ApiError(409, "The HMO coverage split is incomplete. Refresh the bill and contact HMO Desk.", "HMO_SPLIT_INCOMPLETE");
  }

  const settings = await tx.hospitalSettings.findUnique({ where: { id: "default" }, select: { staffDiscount: true } });
  const subtotal = money(bill.subtotal);
  const discountPercent = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff ? money(settings?.staffDiscount ?? 0) : money(bill.discountPercent);
  const discountAmount = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff ? money(subtotal.mul(discountPercent).div(100)) : money(bill.discountAmount);
  const total = !bill.hmoCoverageMode && bill.status === "pending" && bill.payments.length === 0 && bill.applyStaffDiscount && bill.patient.isStaff ? money(subtotal.sub(discountAmount)) : money(bill.total);
  const patientPayable = bill.hmoCoverageMode
    ? money(bill.patientShareAmount)
    : total;
  const totalRatio = subtotal.isZero() ? new Prisma.Decimal(1) : total.div(subtotal);
  const previousPaid = money(bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)));
  const availableBalance = input.method === "balance"
    ? (await tx.patientAccount.findUnique({ where: { patientId: bill.patientId }, select: { balance: true } }))?.balance ?? new Prisma.Decimal(0)
    : new Prisma.Decimal(0);
  let paymentAmount: Prisma.Decimal;
  let dosePaymentItems: Array<{ itemId: string; doses: number; amount: Prisma.Decimal }> = [];
  if (input.doseAllocations?.length) {
    if (bill.type !== "pharmacy" || (visitPaymentMode !== "cash" && !isConsentedPatientPayBill && !bill.hmoCoverageMode)) {
      throw new ApiError(400, "Per-dose payments are only available for cash pharmacy bills.", "DOSE_PAYMENT_UNAVAILABLE");
    }
    const order = await tx.medicationOrder.findUnique({
      where: { billId: bill.id },
      include: { items: { include: { dosePaymentAllocations: true } } },
    });
    if (!order) throw new ApiError(409, "The pharmacy order for this bill could not be found.", "PHARMACY_ORDER_NOT_FOUND");
    const uniqueIds = new Set(input.doseAllocations.map((allocation) => allocation.itemId));
    if (uniqueIds.size !== input.doseAllocations.length) {
      throw new ApiError(400, "A dose item can only appear once in a payment allocation.", "DUPLICATE_DOSE_ALLOCATION");
    }
    for (const allocation of input.doseAllocations) {
      const item = order.items.find((candidate) => candidate.id === allocation.itemId);
      if (!item || item.form.toLowerCase() !== "injection" || item.dosesOrdered < 1 || !Number.isInteger(allocation.doses) || allocation.doses < 1 || allocation.doses > item.dosesOrdered - item.dosesPaid - item.dosesAuthorized) {
        throw new ApiError(400, "Dose payment must cover an unpaid whole number of doses on an injection item.", "INVALID_DOSE_ALLOCATION");
      }
      const accessories = order.items.filter((candidate) => candidate.bundleForItemId === item.id);
      const baseLineTotal = bill.items
        .filter((line) => line.sourceId === item.id || accessories.some((accessory) => accessory.id === line.sourceId && accessory.bundleRole !== "cannula"))
        .reduce((sum, line) => sum.add(bill.hmoCoverageMode ? line.patientShareAmount : line.lineTotal), new Prisma.Decimal(0));
      const cannulaTotal = bill.items
        .filter((line) => accessories.some((accessory) => accessory.id === line.sourceId && accessory.bundleRole === "cannula"))
        .reduce((sum, line) => sum.add(bill.hmoCoverageMode ? line.patientShareAmount : line.lineTotal), new Prisma.Decimal(0));
      const includesCannula = item.dosesPaid === 0;
      const fullLineAmount = money(baseLineTotal.add(includesCannula ? cannulaTotal : 0).mul(bill.hmoCoverageMode ? 1 : totalRatio));
      const remainingDoseCount = item.dosesOrdered - item.dosesPaid;
      const previousAllocated = money(item.dosePaymentAllocations.reduce((sum, prior) => sum.add(prior.amount), new Prisma.Decimal(0)));
      const amount = allocation.doses === remainingDoseCount
        ? money(fullLineAmount.sub(previousAllocated))
        : money(baseLineTotal.mul(bill.hmoCoverageMode ? 1 : totalRatio).div(item.dosesOrdered).mul(allocation.doses).add(includesCannula ? cannulaTotal.mul(bill.hmoCoverageMode ? 1 : totalRatio) : 0));
      if (amount.lt(0)) throw new ApiError(400, "Dose payment amount must be non-negative.", "INVALID_DOSE_ALLOCATION");
      dosePaymentItems.push({ itemId: item.id, doses: allocation.doses, amount });
    }
    paymentAmount = money(dosePaymentItems.reduce((sum, allocation) => sum.add(allocation.amount), new Prisma.Decimal(0)));
  } else {
    const remaining = money(patientPayable.sub(previousPaid));
    if (input.amount !== undefined) {
      const requested = money(input.amount);
      if (requested.lte(0)) throw new ApiError(400, "Payment amount must be greater than zero.", "INVALID_PAYMENT_AMOUNT");
      if (requested.gt(remaining)) throw new ApiError(409, "The payment exceeds the patient balance due.", "PAYMENT_EXCEEDS_BALANCE");
      paymentAmount = requested;
    } else {
      paymentAmount = input.method === "balance" && availableBalance.lt(remaining)
        ? money(availableBalance)
        : remaining;
    }
  }
  if (paymentAmount.lte(0)) throw new ApiError(409, "There is no available patient balance to apply.", "INSUFFICIENT_ACCOUNT_BALANCE");
  const newPaidTotal = money(previousPaid.add(paymentAmount));
  if (newPaidTotal.gt(patientPayable)) throw new ApiError(409, "The payment exceeds the patient balance due.", "PAYMENT_EXCEEDS_BALANCE");
  const fullyPaid = newPaidTotal.gte(patientPayable);

  if (input.method === "balance") {
    const account = await tx.patientAccount.upsert({
      where: { patientId: bill.patientId },
      create: { patient: { connect: { id: bill.patientId } }, balance: 0 },
      update: {},
    });
    const debited = await tx.patientAccount.updateMany({
      where: { id: account.id, balance: { gte: paymentAmount } },
      data: { balance: { decrement: paymentAmount } },
    });
    if (debited.count !== 1) throw new ApiError(409, "Patient account balance is insufficient.", "INSUFFICIENT_ACCOUNT_BALANCE");
  }

  const settled = await tx.bill.updateMany({
    where: { id: bill.id, status: "pending" },
    data: { status: fullyPaid ? "paid" : "pending", discountPercent, discountAmount, total },
  });
  if (settled.count !== 1) throw new ApiError(409, "This bill was already updated. Refresh and try again.", "BILL_ALREADY_SETTLED");

  const payment = await tx.billPayment.create({
    data: {
      paymentNumber: await nextReceiptNumber(tx),
      bill: { connect: { id: bill.id } },
      amount: paymentAmount,
      method: input.method,
      externalReference: input.reference?.trim() || null,
      cashier: { connect: { id: input.actorId } },
      idempotencyKey: input.idempotencyKey,
    },
  });

  const inpatientAdmission = await tx.admission.findUnique({
    where: { billId: bill.id },
    select: { id: true, depositAmount: true },
  });
  if (inpatientAdmission) {
    const refundRows = await tx.patientAccountTransaction.aggregate({
      where: { billId: bill.id, type: "inpatient_discharge_refund" },
      _sum: { amount: true },
    });
    const paidAfterRefunds = money(newPaidTotal.sub(refundRows._sum.amount ?? 0));
    await tx.admission.update({
      where: { id: inpatientAdmission.id },
      data: {
        balancePaid: paidAfterRefunds,
        netBalanceDue: money(Prisma.Decimal.max(patientPayable.sub(paidAfterRefunds), 0)),
        depositApplied: money(Prisma.Decimal.min(inpatientAdmission.depositAmount, paidAfterRefunds)),
      },
    });
  }

  for (const allocation of dosePaymentItems) {
    await tx.medicationDosePaymentAllocation.create({
      data: {
        payment: { connect: { id: payment.id } },
        item: { connect: { id: allocation.itemId } },
        doses: allocation.doses,
        amount: allocation.amount,
      },
    });
    await tx.medicationOrderItem.update({
      where: { id: allocation.itemId },
      data: { dosesPaid: { increment: allocation.doses } },
    });
  }
  if (input.method === "balance") {
    const account = await tx.patientAccount.findUniqueOrThrow({ where: { patientId: bill.patientId } });
    await tx.patientAccountTransaction.create({
      data: {
        transactionNumber: accountTransactionNumber(),
        patientId: bill.patientId,
        accountId: account.id,
        type: "bill_debit",
        amount: paymentAmount,
        balanceAfter: account.balance,
        billId: bill.id,
        paymentId: payment.id,
        actorId: input.actorId,
        reason: `Payment for ${bill.billNumber}`,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  if (bill.visitId && bill.type === "consultation" && fullyPaid) {
    await tx.visit.updateMany({ where: { id: bill.visitId, status: "awaiting_payment" }, data: { status: "awaiting_vitals" } });
  }
  if (bill.type === "laboratory") {
    const splitHmoRequest = bill.hmoCoverageMode && labRequest && ["authorized", "in_progress"].includes(labRequest.status);
    if (!labRequest || (labRequest.status !== "awaiting_payment" && !splitHmoRequest)) {
      throw new ApiError(409, "The laboratory request is no longer awaiting payment.", "INVALID_LAB_PAYMENT_STATE");
    }
    if (fullyPaid && labRequest.status === "awaiting_payment") {
      const authorized = await tx.labRequest.updateMany({
        where: { id: labRequest.id, status: "awaiting_payment" },
        data: { status: "authorized" },
      });
      if (authorized.count !== 1) throw new ApiError(409, "The laboratory request state changed. Refresh and try again.", "INVALID_LAB_PAYMENT_STATE");
    }
  }
  if (bill.type === "pharmacy") {
    if (fullyPaid && (visitPaymentMode === "cash" || isConsentedPatientPayBill || bill.hmoCoverageMode)) {
      const pharmacyOrder = await tx.medicationOrder.findUnique({
        where: { billId: bill.id },
        include: { items: { include: { dosePaymentAllocations: true } } },
      });
      if (pharmacyOrder) {
        for (const item of pharmacyOrder.items.filter((candidate) => candidate.form.toLowerCase() === "injection")) {
          const dosesOrdered = item.dosesOrdered || Math.max(1, Math.ceil(Number(item.quantity)));
          const remainingDoses = dosesOrdered - item.dosesPaid;
          if (remainingDoses > 0) {
            const relatedIds = [
              item.id,
              ...pharmacyOrder.items.filter((candidate) => candidate.bundleForItemId === item.id).map((candidate) => candidate.id),
            ];
            const allocatedAmount = item.dosePaymentAllocations.reduce((sum, allocation) => sum.add(allocation.amount), new Prisma.Decimal(0));
            const doseAmount = money(bill.items
              .filter((line) => line.sourceId && relatedIds.includes(line.sourceId))
              .reduce((sum, line) => sum.add(bill.hmoCoverageMode ? line.patientShareAmount : line.lineTotal.mul(totalRatio)), new Prisma.Decimal(0))
              .sub(allocatedAmount));
            await tx.medicationDosePaymentAllocation.create({
              data: { paymentId: payment.id, itemId: item.id, doses: remainingDoses, amount: doseAmount },
            });
          }
          await tx.medicationOrderItem.update({
            where: { id: item.id },
            data: { dosesOrdered, dosesPaid: dosesOrdered },
          });
        }
      }
    }
    if (fullyPaid || dosePaymentItems.length > 0) {
      const authorized = await tx.medicationOrder.updateMany({
        where: { billId: bill.id, status: "awaiting_payment" },
        data: { status: "authorized" },
      });
      if (authorized.count !== 1) {
        const order = await tx.medicationOrder.findUnique({
          where: { billId: bill.id },
          select: { status: true },
        });
        if (!order || !["authorized", "in_progress", "partially_fulfilled"].includes(order.status)) {
          throw new ApiError(409, "The pharmacy order is no longer awaiting payment.", "INVALID_PHARMACY_PAYMENT_STATE");
        }
      }
    }
    if (bill.visitId && fullyPaid) await completeVisitAfterPharmacyClearance(tx, bill.visitId, input.actorId);
  }
  if (bill.type === "vaccination") {
    if (fullyPaid) {
      await tx.vaccinationOrder.updateMany({
        where: { billId: bill.id, status: "awaiting_payment" },
        data: { status: "authorized" },
      });
    }
  }

  await writeAudit({
    actorId: input.actorId,
    action: "billing.payment_recorded",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber: bill.billNumber, paymentNumber: payment.paymentNumber, method: payment.method, amount: paymentAmount.toString(), doseAllocations: dosePaymentItems.map(({ itemId, doses }) => ({ itemId, doses })) },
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
  const foundBill = await tx.bill.findUnique({ where: { billNumber: input.billNumber }, include: billInclude });
  if (!foundBill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (!input.reason.trim()) throw new ApiError(400, "A cancellation reason is required.", "CANCELLATION_REASON_REQUIRED");
  if (foundBill.visitId) {
    await tx.$queryRaw`SELECT "id" FROM "visits" WHERE "id" = ${foundBill.visitId} FOR UPDATE`;
  }
  await tx.$queryRaw`SELECT "id" FROM "bills" WHERE "id" = ${foundBill.id} FOR UPDATE`;
  if (foundBill.type === "laboratory") {
    await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "billId" = ${foundBill.id} FOR UPDATE`;
  } else if (foundBill.type === "pharmacy") {
    await tx.$queryRaw`SELECT "id" FROM "medication_orders" WHERE "billId" = ${foundBill.id} FOR UPDATE`;
  } else if (foundBill.type === "vaccination") {
    await tx.$queryRaw`SELECT "id" FROM "vaccination_orders" WHERE "billId" = ${foundBill.id} FOR UPDATE`;
  }
  const bill = await tx.bill.findUnique({ where: { id: foundBill.id }, include: billInclude });
  if (!bill) throw new ApiError(404, "Bill not found.", "BILL_NOT_FOUND");
  if (!(["pending", "paid"] as const).includes(bill.status as "pending" | "paid")) {
    throw new ApiError(409, "This bill cannot be cancelled in its current state.", "INVALID_BILL_STATE");
  }
  const labRequest = bill.type === "laboratory"
    ? await tx.labRequest.findUnique({
        where: { billId: bill.id },
        select: { id: true, status: true, patientPayConsentAt: true },
      })
    : null;
  const medicationOrder = bill.type === "pharmacy"
    ? await tx.medicationOrder.findUnique({
        where: { billId: bill.id },
        include: { items: { select: { id: true, dispensedQuantity: true, dosesAdministered: true } } },
      })
    : null;
  const vaccinationOrder = bill.type === "vaccination"
    ? await tx.vaccinationOrder.findUnique({
        where: { billId: bill.id },
        include: { administration: { select: { id: true } } },
      })
    : null;
  if (bill.status === "pending" && bill.payments.length > 0) {
    throw new ApiError(409, "A bill with recorded partial payments cannot be cancelled without a refund transaction.", "PARTIALLY_PAID_BILL_CANNOT_BE_CANCELLED");
  }
  if (labRequest && ["in_progress", "completed"].includes(labRequest.status)) {
    throw new ApiError(409, "Laboratory work has started or completed. Use Patient Left / Settle Visit to close the active visit safely.", "LAB_WORK_ALREADY_STARTED");
  }
  if (medicationOrder?.items.some((item) => item.dispensedQuantity.gt(0) || item.dosesAdministered > 0)) {
    throw new ApiError(409, "A partially or fully dispensed pharmacy order must be closed through patient-exit settlement.", "SERVICE_ALREADY_RENDERED");
  }
  if (vaccinationOrder?.administration) {
    throw new ApiError(409, "An administered vaccination cannot be cancelled. Use Patient Left / Settle Visit to close the active visit safely.", "SERVICE_ALREADY_RENDERED");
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
    const visitPaymentMode = bill.visit
      ? bill.visit.paymentMode ?? bill.visit.patient.patientType
      : bill.patient.patientType;
    const isConsentedPatientPayBill =
      !!bill.patientPayConsentAt ||
      !!labRequest?.patientPayConsentAt ||
      !!bill.medicationOrder?.patientPayConsentAt;
    if (visitPaymentMode !== "cash" && !isConsentedPatientPayBill) {
      throw new ApiError(409, "HMO bill reversal is handled through HMO claims.", "HMO_REVERSAL_UNAVAILABLE");
    }
    if (bill.type === "consultation" && bill.visit?.status === "completed") {
      throw new ApiError(409, "A completed consultation cannot be credited. Use Patient Left / Settle Visit to close an active visit.", "SERVICE_ALREADY_RENDERED");
    }
    if (medicationOrder && ["completed", "cancelled"].includes(medicationOrder.status)) {
      throw new ApiError(409, "This pharmacy order cannot be credited in its current state.", "INVALID_SERVICE_STATE");
    }

    const activeItems = bill.items.filter((item) => item.status === "active");
    if (activeItems.length === 0) {
      throw new ApiError(409, "This bill has no unused active items to credit.", "NO_CREDITABLE_ITEMS");
    }
    let remainingCredit = money(bill.total);
    for (const [index, item] of activeItems.entries()) {
      const amount = index === activeItems.length - 1
        ? remainingCredit
        : money(bill.subtotal.gt(0) ? item.lineTotal.mul(bill.total).div(bill.subtotal) : 0);
      remainingCredit = money(remainingCredit.sub(amount));
      if (amount.lte(0)) {
        await tx.billItem.update({
          where: { id: item.id },
          data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
        });
        continue;
      }
      const account = await tx.patientAccount.upsert({
        where: { patientId: bill.patientId },
        create: { patientId: bill.patientId, balance: amount },
        update: { balance: { increment: amount } },
      });
      await tx.patientAccountTransaction.create({
        data: {
          transactionNumber: accountTransactionNumber(),
          patientId: bill.patientId,
          accountId: account.id,
          type: "CREDIT_UNUSED_SERVICE",
          amount,
          balanceAfter: account.balance,
          billId: bill.id,
          billItemId: item.id,
          actorId: input.actorId,
          reason: input.reason.trim(),
          idempotencyKey: `${input.idempotencyKey}:${item.id}`,
        },
      });
      await tx.billItem.update({
        where: { id: item.id },
        data: { status: "cancelled_credited", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
    }

    if (medicationOrder) {
      await releaseReservations(tx, { medicationOrderId: medicationOrder.id });
      await tx.medicationOrder.update({
        where: { id: medicationOrder.id },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
      if (bill.visitId) {
        await tx.visitPrescription.updateMany({
          where: { medicationOrders: { some: { id: medicationOrder.id } }, status: { in: ["active", "ongoing_treatment"] } },
          data: { status: "cancelled" },
        });
      }
    }
    if (vaccinationOrder) {
      await releaseReservations(tx, { vaccinationOrderId: vaccinationOrder.id });
      await tx.vaccinationOrder.update({ where: { id: vaccinationOrder.id }, data: { status: "cancelled" } });
    }
  } else {
    await tx.billItem.updateMany({
      where: { billId: bill.id, status: "active" },
      data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
    });
    if (medicationOrder) {
      if (["completed", "cancelled"].includes(medicationOrder.status)) {
        throw new ApiError(409, "This pharmacy order cannot be cancelled in its current state.", "INVALID_SERVICE_STATE");
      }
      await releaseReservations(tx, { medicationOrderId: medicationOrder.id });
      await tx.medicationOrder.update({
        where: { id: medicationOrder.id },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
      if (bill.visitId) {
        await tx.visitPrescription.updateMany({
          where: { medicationOrders: { some: { id: medicationOrder.id } }, status: { in: ["active", "ongoing_treatment"] } },
          data: { status: "cancelled" },
        });
      }
    }
    if (vaccinationOrder) {
      await releaseReservations(tx, { vaccinationOrderId: vaccinationOrder.id });
      await tx.vaccinationOrder.update({ where: { id: vaccinationOrder.id }, data: { status: "cancelled" } });
    }
  }

  const updated = await tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
  if (bill.visitId && bill.type === "consultation") {
    const visit = await tx.visit.findUnique({
      where: { id: bill.visitId },
      select: {
        status: true,
        appointmentId: true,
        clinicalNotes: { select: { id: true } },
        labRequests: { select: { status: true } },
        medicationOrders: { select: { status: true } },
        vaccinationOrders: { select: { status: true } },
      },
    });
    const hasDownstreamWork = Boolean(visit && (
      visit.clinicalNotes.length > 0 ||
      visit.labRequests.some((request) => request.status !== "cancelled") ||
      visit.medicationOrders.some((order) => order.status !== "cancelled") ||
      visit.vaccinationOrders.some((order) => order.status !== "cancelled")
    ));
    if (hasDownstreamWork) {
      throw new ApiError(409, "This visit has clinical or downstream work. Use Patient Left / Settle Visit to close it safely.", "VISIT_REQUIRES_CLOSEOUT");
    }
    await tx.visit.updateMany({
      where: { id: bill.visitId, status: { notIn: ["completed", "cancelled"] } },
      data: { status: "cancelled", cancellationReason: input.reason.trim() },
    });
    if (visit?.appointmentId) {
      await tx.appointment.updateMany({
        where: { id: visit.appointmentId, status: "checked_in" },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
    }
  }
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
    admissionNumber?: string;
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
      priorPayment.externalReference !== (input.reference?.trim() || null) ||
      (input.admissionNumber ? prior.reason !== `Deposit to patient account (${prior.bill?.billNumber}) for admission ${input.admissionNumber}` : !(prior.reason ?? "").startsWith("Deposit to patient account"))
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
      patientId: patient.id,
      accountId: account.id,
      type: "deposit_credit",
      amount,
      balanceAfter: account.balance,
      billId: bill.id,
      paymentId: payment.id,
      actorId: input.actorId,
      reason: input.admissionNumber
        ? `Deposit to patient account (${billNumber}) for admission ${input.admissionNumber}`
        : `Deposit to patient account (${billNumber})`,
      idempotencyKey: input.idempotencyKey,
    },
  });
  await writeAudit({
    actorId: input.actorId,
    action: "billing.account_deposit_recorded",
    entityType: "bill",
    entityId: bill.id,
    metadata: { billNumber, patientNumber: patient.patientNumber, admissionNumber: input.admissionNumber ?? null, method: input.method, amount: amount.toString() },
  }, tx);
  return tx.bill.findUniqueOrThrow({ where: { id: bill.id }, include: billInclude });
}

export async function getPatientAccount(patientNumber: string) {
  const patient = await prisma.patient.findFirst({
    where: { OR: [{ id: patientNumber }, { patientNumber }] },
    select: { id: true, patientNumber: true, firstName: true, lastName: true },
  });
  if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
  const [account, bills] = await Promise.all([
    prisma.patientAccount.findUnique({
      where: { patientId: patient.id },
      select: { id: true, balance: true },
    }),
    prisma.bill.findMany({
      where: { patientId: patient.id },
      include: billInclude,
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);
  const transactions = account
    ? await prisma.patientAccountTransaction.findMany({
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
    })))
    : [];
  return {
    patientId: patient.id,
    patientNumber: patient.patientNumber,
    patientName: `${patient.firstName} ${patient.lastName}`.trim(),
    balance: Number(account?.balance ?? 0),
    transactions,
    bills: bills.map((bill) => toBillDto(bill)),
  };
}
