import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { calculateHmoCoverage, cancelBillInTransaction, money, nextBillNumber } from "@/lib/server/billing";
import { writeAudit } from "@/lib/server/audit";
import { parseHospitalDateTime } from "@/lib/server/appointments";
import { consumeVaccinationReservation, releaseReservations, reserveVaccinationStock } from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";

type DbWriter = PrismaTypes.TransactionClient;

const vaccinationInclude = {
  appointment: { select: { appointmentNumber: true, scheduledAt: true, status: true } },
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      patientType: true,
      hmoProvider: { select: { name: true } },
      hmoProviderLabel: true,
    },
  },
  vaccine: true,
  bill: { select: { billNumber: true, status: true, total: true, hmoCoveredAmount: true, patientShareAmount: true, payments: { select: { amount: true } }, items: { where: { status: "active" }, select: { id: true, description: true, lineTotal: true } } } },
  createdBy: { select: { name: true, staffCode: true } },
  reviewedBy: { select: { name: true, staffCode: true } },
  administration: {
    include: { administeredBy: { select: { name: true, staffCode: true } } },
  },
} satisfies PrismaTypes.VaccinationOrderInclude;

type VaccinationRecord = PrismaTypes.VaccinationOrderGetPayload<{ include: typeof vaccinationInclude }>;

function vaccinationDto(order: VaccinationRecord) {
  const ageInYears = order.patient.dateOfBirth
    ? ageAt(order.patient.dateOfBirth, order.appointment.scheduledAt)
    : undefined;
  return {
    id: order.orderNumber,
    appointmentId: order.appointment.appointmentNumber,
    patientId: order.patient.patientNumber,
    patientName: `${order.patient.firstName} ${order.patient.lastName}`.trim(),
    patientType: order.patient.patientType,
    hmoProvider: order.patient.hmoProvider?.name ?? order.patient.hmoProviderLabel ?? undefined,
    ageInYears,
    vaccineId: order.vaccine.code,
    vaccineName: order.vaccine.name,
    vaccineType: order.vaccine.category,
    doseType: order.doseType,
    date: order.appointment.scheduledAt.toISOString().slice(0, 10),
    scheduledAt: order.appointment.scheduledAt.toISOString(),
    appointmentStatus: order.appointment.status,
    status: order.status,
    price: Number(order.vaccine.price),
    governmentProvided: order.vaccine.governmentProvided,
    eligibilityIssue: order.eligibilityIssue ?? undefined,
    eligibilityOverrideReason: order.eligibilityOverrideReason ?? undefined,
    reviewReason: order.reviewReason ?? undefined,
    authorizationReason: order.authorizationReason ?? undefined,
    rejectionReason: order.rejectionReason ?? undefined,
    billNumber: order.bill?.billNumber,
    billStatus: order.bill?.status,
    hmoCoveredAmount: order.bill ? Number(order.bill.hmoCoveredAmount) : undefined,
    patientShareAmount: order.bill ? Number(order.bill.patientShareAmount) : undefined,
    alreadyPaidAmount: order.bill
      ? Number(money(order.bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))))
      : 0,
    billItems: order.bill?.items.map((item) => ({
      id: item.id,
      description: item.description,
      amount: Number(item.lineTotal),
    })) ?? [],
    createdBy: order.createdBy.name,
    reviewedBy: order.reviewedBy?.name,
    administeredAt: order.administration?.administeredAt.toISOString(),
    administeredBy: order.administration?.administeredBy.name,
    dose: order.administration?.dose,
    route: order.administration?.route,
    site: order.administration?.site,
    notes: order.administration?.notes,
    nextDueDate: order.administration && order.vaccine.intervalDays && order.doseType !== "one_off"
      ? new Date(order.administration.administeredAt.getTime() + order.vaccine.intervalDays * 86400000).toISOString().slice(0, 10)
      : undefined,
  };
}

function ageAt(dateOfBirth: Date, at: Date) {
  let age = at.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDifference = at.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDifference < 0 || (monthDifference === 0 && at.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

function assessEligibility(
  product: { totalRequiredDoses: number | null; intervalDays: number | null; minimumAgeYears: number | null; maximumAgeYears: number | null },
  history: Array<{ doseType: "initial" | "review" | "subsequent" | "one_off"; administeredAt: Date }>,
  age: number | undefined,
  doseType: "initial" | "review" | "subsequent" | "one_off",
  asOf: Date,
) {
  if (age !== undefined && product.minimumAgeYears !== null && age < product.minimumAgeYears) {
    return { eligible: false, issue: `Patient is below the minimum age of ${product.minimumAgeYears}.` };
  }
  if (age !== undefined && product.maximumAgeYears !== null && age > product.maximumAgeYears) {
    return { eligible: false, issue: `Patient is above the maximum age of ${product.maximumAgeYears}.` };
  }
  const totalDoses = product.totalRequiredDoses ?? 1;
  if (history.length >= totalDoses) return { eligible: false, issue: "The patient has already completed the required dose series." };
  if (totalDoses === 1) {
    return doseType === "one_off" && history.length === 0
      ? { eligible: true, issue: undefined }
      : { eligible: false, issue: history.length ? "This one-off vaccine has already been administered." : "This vaccine requires a one-off dose." };
  }
  const hasInitial = history.some((record) => record.doseType === "initial");
  const hasReview = history.some((record) => record.doseType === "review");
  if (doseType === "one_off") return { eligible: false, issue: "This vaccine requires a multi-dose series." };
  if (doseType === "initial" && history.length > 0) return { eligible: false, issue: "The initial dose has already been recorded." };
  if (doseType === "initial") return { eligible: true, issue: undefined };
  if (!hasInitial) return { eligible: false, issue: "The initial dose must be administered first." };
  if (doseType === "review" && hasReview) return { eligible: false, issue: "The review dose has already been recorded." };
  if (doseType === "subsequent" && !hasReview) {
    return { eligible: false, issue: "The review dose must be recorded before subsequent doses." };
  }
  if (!product.intervalDays || !history.length) return { eligible: true, issue: undefined };
  const last = [...history].sort((a, b) => b.administeredAt.getTime() - a.administeredAt.getTime())[0];
  const daysSince = Math.floor((asOf.getTime() - last.administeredAt.getTime()) / 86400000);
  if (daysSince < product.intervalDays) {
    return { eligible: false, issue: `The next dose is due after ${product.intervalDays} days.` };
  }
  return { eligible: true, issue: undefined };
}

async function lockVaccinationOrder(tx: DbWriter, orderNumber: string) {
  const initial = await tx.vaccinationOrder.findUnique({ where: { orderNumber }, select: { id: true } });
  if (!initial) throw new ApiError(404, "Vaccination order not found.", "VACCINATION_ORDER_NOT_FOUND");
  await tx.$queryRaw`SELECT "id" FROM "vaccination_orders" WHERE "id" = ${initial.id} FOR UPDATE`;
  return tx.vaccinationOrder.findUniqueOrThrow({ where: { id: initial.id }, include: vaccinationInclude });
}

export async function listVaccinationOrders(
  actor: AuthenticatedUser,
  status?: "scheduled" | "awaiting_review" | "awaiting_payment" | "awaiting_authorization" | "authorized" | "in_progress" | "deferred" | "completed",
) {
  const where: PrismaTypes.VaccinationOrderWhereInput = {
    ...(status ? { status } : {}),
    ...(actor.role === "hmo_desk" ? { status: "awaiting_authorization" } : {}),
  };
  const orders = await prisma.vaccinationOrder.findMany({
    where,
    include: vaccinationInclude,
    orderBy: [{ appointment: { scheduledAt: "asc" } }, { createdAt: "asc" }],
    take: 200,
  });
  return orders.map(vaccinationDto);
}

export async function vaccinationEligibility(patientNumber: string, vaccineCode: string, doseType: "initial" | "review" | "subsequent" | "one_off") {
  const [patient, vaccine] = await Promise.all([
    prisma.patient.findFirst({ where: { patientNumber, archivedAt: null }, select: { id: true, dateOfBirth: true } }),
    prisma.inventoryProduct.findUnique({ where: { code: vaccineCode } }),
  ]);
  if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
  if (!vaccine || vaccine.type !== "vaccine" || !vaccine.active) throw new ApiError(404, "Vaccine not found.", "VACCINE_NOT_FOUND");
  const activeOrder = await prisma.vaccinationOrder.findFirst({
    where: {
      patientId: patient.id,
      vaccineId: vaccine.id,
      status: { notIn: ["denied", "cancelled", "completed"] },
    },
    select: { orderNumber: true },
  });
  if (activeOrder) {
    return { eligible: false, issue: `Vaccination ${activeOrder.orderNumber} is already active.`, doseType };
  }
  const history = await prisma.vaccinationAdministration.findMany({
    where: { patientId: patient.id, order: { vaccineId: vaccine.id } },
    include: { order: { select: { doseType: true } } },
    orderBy: { administeredAt: "asc" },
  });
  const assessment = assessEligibility(
    vaccine,
    history.map((record) => ({ doseType: record.order.doseType, administeredAt: record.administeredAt })),
    patient.dateOfBirth ? ageAt(patient.dateOfBirth, new Date()) : undefined,
    doseType,
    new Date(),
  );
  return { ...assessment, doseType };
}

export async function scheduleVaccination(
  actor: AuthenticatedUser,
  input: {
    patientNumber: string;
    vaccineCode: string;
    doseType: "initial" | "review" | "subsequent" | "one_off";
    date: string;
    time: string;
    notes?: string;
    idempotencyKey: string;
  },
) {
  const timezone = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  const scheduledAt = parseHospitalDateTime(input.date, input.time, timezone?.timezone ?? "Africa/Lagos");
  const signature = JSON.stringify({ ...input, notes: input.notes?.trim() ?? "" });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.vaccinationOrder.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: vaccinationInclude,
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This vaccination request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return vaccinationDto(previous);
    }
    const [patient, vaccine] = await Promise.all([
      tx.patient.findFirst({ where: { patientNumber: input.patientNumber, archivedAt: null } }),
      tx.inventoryProduct.findUnique({ where: { code: input.vaccineCode } }),
    ]);
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    if (!vaccine || vaccine.type !== "vaccine" || !vaccine.active) throw new ApiError(404, "Vaccine not found.", "VACCINE_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${patient.id} FOR UPDATE`;
    const activeOrder = await tx.vaccinationOrder.findFirst({
      where: {
        patientId: patient.id,
        vaccineId: vaccine.id,
        status: { notIn: ["denied", "cancelled", "completed"] },
      },
      select: { orderNumber: true },
    });
    if (activeOrder) {
      throw new ApiError(409, `Vaccination ${activeOrder.orderNumber} is already active for this patient.`, "ACTIVE_VACCINATION_EXISTS");
    }
    const history = await tx.vaccinationAdministration.findMany({
      where: { patientId: patient.id, order: { vaccineId: vaccine.id } },
      include: { order: { select: { doseType: true } } },
      orderBy: { administeredAt: "asc" },
    });
    const eligibility = assessEligibility(
      vaccine,
      history.map((record) => ({ doseType: record.order.doseType, administeredAt: record.administeredAt })),
      patient.dateOfBirth ? ageAt(patient.dateOfBirth, scheduledAt) : undefined,
      input.doseType,
      scheduledAt,
    );
    const counter = await tx.appointmentCounter.upsert({
      where: { id: "appointment" },
      create: { id: "appointment", value: 1001 },
      update: { value: { increment: 1 } },
    });
    const immediate = scheduledAt.getTime() <= Date.now() + 60_000;
    const appointment = await tx.appointment.create({
      data: {
        appointmentNumber: `A-${counter.value}`,
        patientId: patient.id,
        scheduledAt,
        type: "Vaccination",
        consultationType: "vaccination",
        status: immediate ? "checked_in" : "scheduled",
        notes: input.notes?.trim() || null,
        createdById: actor.id,
        checkedInAt: immediate ? new Date() : null,
        vaccinationDetails: {
          vaccineCode: vaccine.code,
          vaccineName: vaccine.name,
          doseType: input.doseType,
        },
      },
    });
    const orderNumber = `VAC-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const order = await tx.vaccinationOrder.create({
      data: {
        orderNumber,
        appointmentId: appointment.id,
        patientId: patient.id,
        vaccineId: vaccine.id,
        doseType: input.doseType,
        status: immediate ? "awaiting_review" : "scheduled",
        createdById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
        eligibilityIssue: eligibility.eligible ? null : eligibility.issue,
      },
    });
    await reserveVaccinationStock(tx, { orderId: order.id, productId: vaccine.id });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.appointment_scheduled",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: {
        orderNumber,
        appointmentNumber: appointment.appointmentNumber,
        patientNumber: patient.patientNumber,
        vaccineCode: vaccine.code,
        doseType: input.doseType,
        eligibilityIssue: eligibility.issue ?? null,
      },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: vaccinationInclude,
    }));
  }, { maxWait: 10000, timeout: 20000 });
}

export async function checkInVaccination(actor: AuthenticatedUser, orderNumber: string) {
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, orderNumber);
    if (["awaiting_review", "awaiting_payment", "awaiting_authorization", "authorized"].includes(order.status)) {
      return vaccinationDto(order);
    }
    if (order.status !== "scheduled") throw new ApiError(409, "Only scheduled vaccinations can be checked in.", "INVALID_VACCINATION_STATE");
    const appointment = await tx.appointment.updateMany({
      where: { id: order.appointmentId, status: "scheduled" },
      data: { status: "checked_in", checkedInAt: new Date() },
    });
    if (appointment.count !== 1) throw new ApiError(409, "The vaccination appointment is no longer scheduled.", "INVALID_APPOINTMENT_STATE");
    const status = order.reviewedAt
      ? order.bill?.status === "pending"
        ? "awaiting_payment"
        : order.bill?.status === "hmo_pending"
          ? "awaiting_authorization"
          : "authorized"
      : "awaiting_review";
    await tx.vaccinationOrder.update({ where: { id: order.id }, data: { status } });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.appointment_checked_in",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: { orderNumber },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({ where: { id: order.id }, include: vaccinationInclude }));
  });
}

export async function reviewVaccination(
  actor: AuthenticatedUser,
  input: { orderNumber: string; decision: "approve" | "deny"; reason: string; eligibilityOverrideReason?: string },
) {
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    if (
      input.decision === "approve" &&
      ["authorized", "awaiting_payment", "awaiting_authorization"].includes(order.status) &&
      order.reviewReason === (input.reason.trim() || null) &&
      order.eligibilityOverrideReason === (order.eligibilityIssue ? input.eligibilityOverrideReason?.trim() ?? null : null)
    ) {
      return vaccinationDto(order);
    }
    if (input.decision === "deny" && order.status === "denied" && order.reviewReason === input.reason.trim()) {
      return vaccinationDto(order);
    }
    if (order.status !== "awaiting_review") {
      throw new ApiError(409, "This vaccination is no longer awaiting clinical review.", "INVALID_VACCINATION_STATE");
    }
    if (input.decision === "deny" && !input.reason.trim()) {
      throw new ApiError(400, "A reason is required to deny a vaccination.", "REVIEW_REASON_REQUIRED");
    }
    if (input.decision === "approve" && order.eligibilityIssue && !input.eligibilityOverrideReason?.trim()) {
      throw new ApiError(400, "An eligibility override requires a clinical reason.", "ELIGIBILITY_OVERRIDE_REASON_REQUIRED");
    }
    if (input.decision === "deny") {
      await tx.vaccinationOrder.update({
        where: { id: order.id },
        data: { status: "denied", reviewedById: actor.id, reviewedAt: new Date(), reviewReason: input.reason.trim() },
      });
      await releaseReservations(tx, { vaccinationOrderId: order.id });
      await tx.appointment.update({
        where: { id: order.appointmentId },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
      });
    } else {
      const needsBill = !order.vaccine.governmentProvided && order.vaccine.price.gt(0);
      let billId: string | null = null;
      let status: "authorized" | "awaiting_payment" | "awaiting_authorization" = "authorized";
      if (needsBill) {
        const billNumber = await nextBillNumber(tx);
        const bill = await tx.bill.create({
          data: {
            billNumber,
            patientId: order.patientId,
            sourceKey: `vaccination:${order.id}`,
            type: "vaccination",
            status: order.patient.patientType === "cash" ? "pending" : "hmo_pending",
            subtotal: money(order.vaccine.price),
            total: money(order.vaccine.price),
            createdById: actor.id,
            items: {
              create: {
                description: `${order.vaccine.code} - ${order.vaccine.name} (${order.doseType} dose)`,
                quantity: 1,
                unitPrice: money(order.vaccine.price),
                lineTotal: money(order.vaccine.price),
                sourceDepartment: "vaccination",
                sourceId: order.id,
              },
            },
          },
        });
        billId = bill.id;
        status = order.patient.patientType === "cash" ? "awaiting_payment" : "awaiting_authorization";
      }
      await tx.vaccinationOrder.update({
        where: { id: order.id },
        data: {
          status,
          billId,
          reviewedById: actor.id,
          reviewedAt: new Date(),
          reviewReason: input.reason.trim() || null,
          eligibilityOverrideReason: order.eligibilityIssue ? input.eligibilityOverrideReason!.trim() : null,
        },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: input.decision === "approve" ? "vaccination.clinically_approved" : "vaccination.denied",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        reason: input.reason.trim(),
        eligibilityOverrideReason: input.eligibilityOverrideReason?.trim() ?? null,
      },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: vaccinationInclude,
    }));
  });
}

export async function authorizeVaccination(
  actor: AuthenticatedUser,
  input: {
    orderNumber: string;
    decision: "approve" | "reject";
    reason: string;
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    authorizationCode?: string;
    itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
  },
) {
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    if (order.status === "authorized" && input.decision === "approve" && order.authorizationReason === input.reason.trim()) {
      return vaccinationDto(order);
    }
    if (order.status === "denied" && input.decision === "reject" && order.rejectionReason === input.reason.trim()) {
      return vaccinationDto(order);
    }
    if (order.status !== "awaiting_authorization") {
      throw new ApiError(409, "This vaccination is no longer awaiting HMO authorization.", "INVALID_VACCINATION_STATE");
    }
    let coverageAmounts = { hmoCoveredAmount: "0", patientShareAmount: "0" };
    let previousCoverageAmounts = { hmoCoveredAmount: "0", patientShareAmount: "0" };
    if (input.decision === "approve") {
      let nextStatus: "authorized" | "awaiting_payment" = "authorized";
      if (order.billId) {
        const bill = await tx.bill.findUnique({
          where: { id: order.billId },
          include: { items: { where: { status: "active" } } },
        });
        if (!bill || bill.items.length === 0) throw new ApiError(409, "The vaccination bill could not be found.", "VACCINATION_BILL_NOT_FOUND");
        const itemCoverageById = new Map((input.itemCoverage ?? []).map((item) => [item.itemId, item]));
        if (itemCoverageById.size !== (input.itemCoverage ?? []).length ||
          [...itemCoverageById.keys()].some((itemId) => !bill.items.some((item) => item.id === itemId)) ||
          (input.coverageMode === "itemized" && bill.items.some((item) => !itemCoverageById.has(item.id)))) {
          throw new ApiError(400, "Provide one coverage decision for each vaccination bill line.", "ITEM_COVERAGE_REQUIRED");
        }
        const split = calculateHmoCoverage({
          mode: input.coverageMode ?? "full",
          percentage: input.percentage,
          fixedAmount: input.fixedAmount,
          note: input.reason,
          lines: bill.items.map((item) => {
            const itemCoverage = itemCoverageById.get(item.id);
            return {
              id: item.id,
              amount: item.lineTotal,
              mode: itemCoverage?.mode,
              percentage: itemCoverage?.percentage,
              fixedAmount: itemCoverage?.fixedAmount,
              note: itemCoverage?.note ?? input.reason,
            };
          }),
        });
        previousCoverageAmounts = {
          hmoCoveredAmount: bill.items.reduce((sum, item) => sum.add(item.hmoCoveredAmount), new Prisma.Decimal(0)).toString(),
          patientShareAmount: bill.items.reduce((sum, item) => sum.add(item.patientShareAmount), new Prisma.Decimal(0)).toString(),
        };
        coverageAmounts = {
          hmoCoveredAmount: split.hmoCoveredAmount.toString(),
          patientShareAmount: split.patientShareAmount.toString(),
        };
        if (split.hmoCoveredAmount.gt(0) && !input.authorizationCode?.trim()) {
          throw new ApiError(400, "An HMO authorization code is required for covered vaccinations.", "APPROVAL_CODE_REQUIRED");
        }
        for (const line of split.lines) {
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
        nextStatus = split.patientShareAmount.gt(0) ? "awaiting_payment" : "authorized";
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            hmoCoverageMode: input.coverageMode ?? "full",
            hmoCoveredAmount: split.hmoCoveredAmount,
            patientShareAmount: split.patientShareAmount,
            hmoAuthorizationCode: input.authorizationCode?.trim() || null,
            hmoDecisionNote: input.reason.trim(),
            status: split.patientShareAmount.gt(0) ? "pending" : "billed",
          },
        });
      }
      await tx.vaccinationOrder.update({
        where: { id: order.id },
        data: { status: nextStatus, authorizationReason: input.reason.trim() },
      });
    } else {
      await tx.vaccinationOrder.update({
        where: { id: order.id },
        data: { status: "denied", rejectionReason: input.reason.trim() },
      });
      await releaseReservations(tx, { vaccinationOrderId: order.id });
      if (order.billId) {
        const bill = await tx.bill.findUnique({ where: { id: order.billId } });
        if (bill?.status === "hmo_pending") {
          await tx.bill.update({
            where: { id: bill.id },
            data: {
              status: "cancelled",
              cancelledById: actor.id,
              cancelledAt: new Date(),
              cancellationReason: `HMO authorization denied: ${input.reason.trim()}`,
              cancellationKey: `hmo-denial:${order.id}`,
            },
          });
        }
      }
      await tx.appointment.update({
        where: { id: order.appointmentId },
        data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: `HMO authorization denied: ${input.reason.trim()}` },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: input.decision === "approve" ? "vaccination.hmo_authorized" : "vaccination.hmo_denied",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        reason: input.reason.trim(),
        coverageMode: input.coverageMode ?? "full",
        authorizationCode: input.authorizationCode?.trim() ?? null,
        hmoCoveredAmount: coverageAmounts.hmoCoveredAmount,
        patientShareAmount: coverageAmounts.patientShareAmount,
        previousHmoCoveredAmount: previousCoverageAmounts.hmoCoveredAmount,
        previousPatientShareAmount: previousCoverageAmounts.patientShareAmount,
      },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({ where: { id: order.id }, include: vaccinationInclude }));
  });
}

export async function administerVaccination(
  actor: AuthenticatedUser,
  input: {
    orderNumber: string;
    dose: string;
    route: string;
    site: string;
    notes?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    orderNumber: input.orderNumber,
    dose: input.dose.trim(),
    route: input.route.trim(),
    site: input.site.trim(),
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    const prior = await tx.vaccinationAdministration.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (prior) {
      if (prior.orderId !== order.id || prior.requestSignature !== signature) {
        throw new ApiError(409, "This administration request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return vaccinationDto(order);
    }
    if (order.status !== "authorized" && order.status !== "in_progress") {
      throw new ApiError(409, "Vaccination must be paid or HMO-authorized before administration.", "VACCINATION_NOT_AUTHORIZED");
    }
    if (!input.dose.trim() || !input.route.trim() || !input.site.trim() || !input.notes?.trim()) {
      throw new ApiError(400, "Dose, route, site, and administration notes are required.", "ADMINISTRATION_DETAILS_REQUIRED");
    }
    if (order.bill && order.patient.patientType === "cash" && order.bill.status !== "paid") {
      throw new ApiError(409, "The vaccination bill must be fully paid before administration.", "BILL_NOT_PAID");
    }
    await tx.$queryRaw`SELECT "id" FROM "patients" WHERE "id" = ${order.patientId} FOR UPDATE`;
    const history = await tx.vaccinationAdministration.findMany({
      where: { patientId: order.patientId, order: { vaccineId: order.vaccineId } },
      include: { order: { select: { doseType: true } } },
      orderBy: { administeredAt: "asc" },
    });
    const eligibility = assessEligibility(
      order.vaccine,
      history.map((record) => ({ doseType: record.order.doseType, administeredAt: record.administeredAt })),
      order.patient.dateOfBirth ? ageAt(order.patient.dateOfBirth, new Date()) : undefined,
      order.doseType,
      new Date(),
    );
    if (!eligibility.eligible && !order.eligibilityOverrideReason) {
      throw new ApiError(409, eligibility.issue ?? "The patient is no longer eligible for this dose.", "VACCINATION_ELIGIBILITY_CHANGED");
    }
    await consumeVaccinationReservation(tx, {
      orderId: order.id,
      productId: order.vaccineId,
      actorId: actor.id,
      orderNumber: order.orderNumber,
      idempotencyKey: `${input.idempotencyKey}:stock`,
    });
    const reservation = await tx.inventoryMovement.findFirst({
      where: { sourceType: "vaccination_order", sourceId: order.id, idempotencyKey: { startsWith: `${input.idempotencyKey}:stock:` } },
      select: { batchId: true },
    });
    await tx.vaccinationAdministration.create({
      data: {
        orderId: order.id,
        patientId: order.patientId,
        batchId: reservation?.batchId,
        administeredById: actor.id,
        dose: input.dose.trim(),
        route: input.route.trim(),
        site: input.site.trim(),
        notes: input.notes?.trim() ?? "",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    await tx.vaccinationOrder.update({
      where: { id: order.id },
      data: { status: "completed", completedAt: new Date() },
    });
    await tx.appointment.update({
      where: { id: order.appointmentId },
      data: { status: "completed" },
    });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.administered",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, dose: input.dose.trim(), route: input.route.trim(), site: input.site.trim() },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({ where: { id: order.id }, include: vaccinationInclude }));
  }, { maxWait: 10000, timeout: 20000 });
}

export async function deferVaccination(actor: AuthenticatedUser, input: { orderNumber: string; reason: string }) {
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    if (!input.reason.trim()) throw new ApiError(400, "A reason is required to defer a vaccination.", "DEFERRAL_REASON_REQUIRED");
    if (order.status === "deferred" && order.reviewReason === input.reason.trim()) return vaccinationDto(order);
    if (!["authorized", "awaiting_payment", "awaiting_authorization"].includes(order.status)) {
      throw new ApiError(409, "This vaccination cannot be deferred in its current state.", "INVALID_VACCINATION_STATE");
    }
    await releaseReservations(tx, { vaccinationOrderId: order.id });
    await tx.appointment.update({
      where: { id: order.appointmentId },
      data: { status: "scheduled", checkedInAt: null },
    });
    await tx.vaccinationOrder.update({
      where: { id: order.id },
      data: { status: "deferred", reviewReason: input.reason.trim() },
    });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.deferred",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, reason: input.reason.trim() },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({ where: { id: order.id }, include: vaccinationInclude }));
  });
}

export async function rescheduleDeferredVaccination(
  actor: AuthenticatedUser,
  input: { orderNumber: string; date: string; time: string },
) {
  const timezone = await prisma.hospitalSettings.findUnique({ where: { id: "default" }, select: { timezone: true } });
  const scheduledAt = parseHospitalDateTime(input.date, input.time, timezone?.timezone ?? "Africa/Lagos");
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    if (
      order.appointment.scheduledAt.getTime() === scheduledAt.getTime() &&
      ["scheduled", "awaiting_review", "awaiting_payment", "awaiting_authorization", "authorized"].includes(order.status)
    ) {
      return vaccinationDto(order);
    }
    if (order.status !== "deferred") {
      throw new ApiError(409, "Only deferred vaccinations can be rescheduled.", "INVALID_VACCINATION_STATE");
    }
    await reserveVaccinationStock(tx, { orderId: order.id, productId: order.vaccineId });
    const appointmentStatus = scheduledAt.getTime() <= Date.now() + 60_000 ? "checked_in" : "scheduled";
    await tx.appointment.update({
      where: { id: order.appointmentId },
      data: {
        scheduledAt,
        status: appointmentStatus,
        checkedInAt: appointmentStatus === "checked_in" ? new Date() : null,
      },
    });
    const restoredStatus = order.reviewedAt
      ? order.bill?.status === "pending"
        ? "awaiting_payment"
        : order.bill?.status === "hmo_pending"
          ? "awaiting_authorization"
          : "authorized"
      : appointmentStatus === "checked_in"
        ? "awaiting_review"
        : "scheduled";
    await tx.vaccinationOrder.update({ where: { id: order.id }, data: { status: restoredStatus } });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.rescheduled_after_deferral",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, scheduledAt: scheduledAt.toISOString() },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: vaccinationInclude,
    }));
  });
}

export async function cancelVaccination(actor: AuthenticatedUser, input: { orderNumber: string; reason: string; idempotencyKey: string }) {
  return prisma.$transaction(async (tx) => {
    const order = await lockVaccinationOrder(tx, input.orderNumber);
    if (order.status === "completed") throw new ApiError(409, "An administered vaccination cannot be cancelled.", "VACCINATION_ALREADY_ADMINISTERED");
    if (order.status === "cancelled") {
      if (order.rejectionReason !== input.reason.trim()) {
        throw new ApiError(409, "This vaccination was already cancelled for a different reason.", "VACCINATION_ALREADY_CANCELLED");
      }
      return vaccinationDto(order);
    }
    if (order.billId) {
      const bill = await tx.bill.findUnique({ where: { id: order.billId } });
      if (bill?.status === "pending" || bill?.status === "paid") {
        await cancelBillInTransaction(tx, {
          billNumber: bill.billNumber,
          reason: input.reason.trim(),
          actorId: actor.id,
          idempotencyKey: input.idempotencyKey,
        });
      } else if (bill?.status === "hmo_pending") {
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            status: "cancelled",
            cancelledById: actor.id,
            cancelledAt: new Date(),
            cancellationReason: input.reason.trim(),
            cancellationKey: input.idempotencyKey,
          },
        });
      }
    }
    await releaseReservations(tx, { vaccinationOrderId: order.id });
    await tx.vaccinationOrder.update({ where: { id: order.id }, data: { status: "cancelled", rejectionReason: input.reason.trim() } });
    await tx.appointment.update({ where: { id: order.appointmentId }, data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() } });
    await writeAudit({
      actorId: actor.id,
      action: "vaccination.cancelled",
      entityType: "vaccination_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, reason: input.reason.trim() },
    }, tx);
    return vaccinationDto(await tx.vaccinationOrder.findUniqueOrThrow({ where: { id: order.id }, include: vaccinationInclude }));
  });
}

export async function listVaccinationHistory(patientNumber: string) {
  const patient = await prisma.patient.findFirst({
    where: { patientNumber, archivedAt: null },
    select: { id: true },
  });
  if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
  const records = await prisma.vaccinationOrder.findMany({
    where: { patientId: patient.id },
    include: vaccinationInclude,
    orderBy: { appointment: { scheduledAt: "desc" } },
    take: 200,
  });
  return records.map(vaccinationDto);
}
