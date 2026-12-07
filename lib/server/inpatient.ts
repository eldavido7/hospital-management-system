import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { writeAudit } from "@/lib/server/audit";
import { money, nextBillNumber } from "@/lib/server/billing";
import {
  consumeInpatientTreatmentReservations,
  releaseReservations,
  reserveInpatientTreatment,
} from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";

type DbWriter = PrismaTypes.TransactionClient;

const admissionInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      gender: true,
      patientType: true,
    },
  },
  bed: { include: { ward: true } },
  doctor: { select: { name: true, staffCode: true } },
  admittedBy: { select: { name: true, staffCode: true } },
  dischargedBy: { select: { name: true, staffCode: true } },
  bill: { select: { billNumber: true, status: true, subtotal: true, discountAmount: true, total: true } },
  observations: {
    orderBy: { recordedAt: "desc" as const },
    take: 100,
    include: { nurse: { select: { name: true, staffCode: true } } },
  },
  treatmentOrders: {
    orderBy: { orderedAt: "desc" as const },
    take: 200,
    include: {
      orderedBy: { select: { name: true, staffCode: true } },
      administrations: {
        orderBy: { administeredAt: "asc" as const },
        include: { administeredBy: { select: { name: true, staffCode: true } } },
      },
    },
  },
  transfers: {
    orderBy: { transferredAt: "desc" as const },
    include: {
      fromBed: { include: { ward: true } },
      toBed: { include: { ward: true } },
      actor: { select: { name: true, staffCode: true } },
    },
  },
} satisfies PrismaTypes.AdmissionInclude;

type AdmissionRecord = PrismaTypes.AdmissionGetPayload<{ include: typeof admissionInclude }>;

function ageAt(dateOfBirth: Date) {
  const today = new Date();
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDifference = today.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDifference < 0 || (monthDifference === 0 && today.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

function admissionDto(admission: AdmissionRecord) {
  return {
    id: admission.admissionNumber,
    patientId: admission.patient.patientNumber,
    patientName: `${admission.patient.firstName} ${admission.patient.lastName}`.trim(),
    age: ageAt(admission.patient.dateOfBirth),
    gender: admission.patient.gender,
    patientType: admission.patient.patientType,
    status: admission.status,
    diagnosis: admission.diagnosis,
    admissionNotes: admission.admissionNotes,
    dischargeSummary: admission.dischargeSummary ?? undefined,
    admittedAt: admission.admittedAt.toISOString(),
    dischargedAt: admission.dischargedAt?.toISOString(),
    doctor: admission.doctor.name,
    doctorId: admission.doctor.staffCode,
    admittedBy: admission.admittedBy.name,
    dischargedBy: admission.dischargedBy?.name,
    bed: {
      id: admission.bed.id,
      number: admission.bed.bedNumber,
      type: admission.bed.type,
      dailyRate: Number(admission.bed.dailyRate),
      wardId: admission.bed.wardId,
      wardName: admission.bed.ward.name,
      wardCode: admission.bed.ward.code,
    },
    billNumber: admission.bill?.billNumber,
    billStatus: admission.bill?.status,
    billSubtotal: admission.bill ? Number(admission.bill.subtotal) : undefined,
    billTotal: admission.bill ? Number(admission.bill.total) : undefined,
    observations: admission.observations.map((observation) => ({
      id: observation.id,
      temperature: observation.temperature ? Number(observation.temperature) : undefined,
      bloodPressure: observation.bloodPressure,
      pulseRate: observation.pulseRate ?? undefined,
      respiratoryRate: observation.respiratoryRate ?? undefined,
      oxygenSaturation: observation.oxygenSaturation ? Number(observation.oxygenSaturation) : undefined,
      weight: observation.weight ? Number(observation.weight) : undefined,
      height: observation.height ? Number(observation.height) : undefined,
      bmi: observation.bmi ? Number(observation.bmi) : undefined,
      bmiInterpretation: observation.bmiInterpretation,
      remarks: observation.remarks,
      nurse: observation.nurse.name,
      recordedAt: observation.recordedAt.toISOString(),
    })),
    treatmentOrders: admission.treatmentOrders.map((order) => ({
      id: order.orderNumber,
      internalId: order.id,
      description: order.description,
      medicationType: order.medicationType,
      route: order.route,
      dosage: order.dosage,
      duration: order.duration,
      quantity: Number(order.quantity),
      unitPrice: Number(order.unitPrice),
      lineTotal: Number(order.lineTotal),
      status: order.status,
      orderedBy: order.orderedBy.name,
      orderedAt: order.orderedAt.toISOString(),
      administrations: order.administrations.map((entry) => ({
        id: entry.id,
        quantity: Number(entry.quantity),
        dose: entry.dose,
        route: entry.route,
        site: entry.site,
        notes: entry.notes,
        administeredBy: entry.administeredBy.name,
        administeredAt: entry.administeredAt.toISOString(),
      })),
    })),
    transfers: admission.transfers.map((transfer) => ({
      id: transfer.id,
      from: `${transfer.fromBed.ward.name} ${transfer.fromBed.bedNumber}`,
      to: `${transfer.toBed.ward.name} ${transfer.toBed.bedNumber}`,
      reason: transfer.reason,
      actor: transfer.actor.name,
      transferredAt: transfer.transferredAt.toISOString(),
    })),
  };
}

export async function listInpatientSummary() {
  const [wards, beds, admissions] = await Promise.all([
    prisma.ward.findMany({
      where: { active: true },
      include: { beds: { orderBy: [{ bedNumber: "asc" }] } },
      orderBy: [{ name: "asc" }],
    }),
    prisma.bed.findMany({
      include: { ward: true },
      orderBy: [{ ward: { name: "asc" } }, { bedNumber: "asc" }],
    }),
    prisma.admission.findMany({
      where: { status: "admitted" },
      include: admissionInclude,
      orderBy: [{ admittedAt: "desc" }],
      take: 500,
    }),
  ]);
  const occupied = beds.filter((bed) => bed.status === "occupied").length;
  return {
    wards: wards.map((ward) => ({
      id: ward.id,
      name: ward.name,
      code: ward.code,
      location: ward.location,
      beds: ward.beds.map((bed) => ({
        id: bed.id,
        number: bed.bedNumber,
        type: bed.type,
        dailyRate: Number(bed.dailyRate),
        status: bed.status,
      })),
    })),
    beds: beds.map((bed) => ({
      id: bed.id,
      number: bed.bedNumber,
      type: bed.type,
      dailyRate: Number(bed.dailyRate),
      status: bed.status,
      wardId: bed.wardId,
      wardName: bed.ward.name,
      wardCode: bed.ward.code,
    })),
    admissions: admissions.map(admissionDto),
    stats: {
      totalBeds: beds.length,
      occupiedBeds: occupied,
      availableBeds: beds.filter((bed) => bed.status === "available").length,
      occupancyRate: beds.length ? (occupied / beds.length) * 100 : 0,
    },
  };
}

export async function admitInpatient(
  actor: AuthenticatedUser,
  input: {
    patientNumber: string;
    bedId: string;
    doctorStaffCode: string;
    visitNumber?: string;
    diagnosis: string;
    notes?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    patientNumber: input.patientNumber,
    bedId: input.bedId,
    doctorStaffCode: input.doctorStaffCode,
    visitNumber: input.visitNumber ?? "",
    diagnosis: input.diagnosis.trim(),
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.admission.findFirst({
      where: { idempotencyKey: input.idempotencyKey },
      include: admissionInclude,
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This admission key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return admissionDto(previous);
    }
    const patient = await tx.patient.findFirst({
      where: { patientNumber: input.patientNumber, archivedAt: null },
    });
    if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
    const activeAdmission = await tx.admission.findFirst({
      where: { patientId: patient.id, status: "admitted" },
      select: { admissionNumber: true },
    });
    if (activeAdmission) {
      throw new ApiError(409, `Patient already has active admission ${activeAdmission.admissionNumber}.`, "PATIENT_ALREADY_ADMITTED");
    }
    const doctor = await tx.staffUser.findFirst({
      where: { staffCode: input.doctorStaffCode, role: "doctor", status: "active" },
    });
    if (!doctor) throw new ApiError(400, "Select an active doctor.", "INVALID_DOCTOR");
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${input.bedId} FOR UPDATE`;
    const bed = await tx.bed.findUnique({ where: { id: input.bedId }, include: { ward: true } });
    if (!bed) throw new ApiError(404, "Bed not found.", "BED_NOT_FOUND");
    if (bed.status !== "available") throw new ApiError(409, "The selected bed is no longer available.", "BED_NOT_AVAILABLE");
    const visit = input.visitNumber
      ? await tx.visit.findUnique({ where: { visitNumber: input.visitNumber } })
      : null;
    if (input.visitNumber && (!visit || visit.patientId !== patient.id)) {
      throw new ApiError(400, "Select a visit belonging to this patient.", "INVALID_VISIT");
    }
    const bedUpdate = await tx.bed.updateMany({
      where: { id: bed.id, status: "available" },
      data: { status: "occupied" },
    });
    if (bedUpdate.count !== 1) throw new ApiError(409, "The bed changed during admission. Refresh and retry.", "BED_CONFLICT");

    const admissionNumber = `ADM-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const admission = await tx.admission.create({
      data: {
        admissionNumber,
        patientId: patient.id,
        visitId: visit?.id,
        bedId: bed.id,
        doctorId: doctor.id,
        admittedById: actor.id,
        status: "admitted",
        diagnosis: input.diagnosis.trim(),
        admissionNotes: input.notes?.trim() ?? "",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
      include: admissionInclude,
    });

    const billNumber = await nextBillNumber(tx);
    const openingCharge = money(bed.dailyRate);
    const bill = await tx.bill.create({
      data: {
        billNumber,
        patientId: patient.id,
        visitId: visit?.id,
        sourceKey: `admission:${admission.id}`,
        type: "inpatient",
        status: patient.patientType === "hmo" ? "hmo_pending" : "pending",
        subtotal: openingCharge,
        total: openingCharge,
        createdById: actor.id,
        items: {
          create: {
            description: `Inpatient bed ${bed.ward.name} ${bed.bedNumber} - opening day`,
            quantity: 1,
            unitPrice: openingCharge,
            lineTotal: openingCharge,
            sourceDepartment: "inpatient",
            sourceId: admission.id,
          },
        },
      },
    });
    await tx.admission.update({ where: { id: admission.id }, data: { billId: bill.id } });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.admitted",
      entityType: "admission",
      entityId: admission.id,
      metadata: {
        admissionNumber,
        patientNumber: patient.patientNumber,
        bedId: bed.id,
        bedNumber: bed.bedNumber,
        doctorStaffCode: doctor.staffCode,
        idempotencyKey: input.idempotencyKey,
      },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function transferInpatient(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; toBedId: string; reason: string },
) {
  if (!input.reason.trim()) throw new ApiError(400, "A transfer reason is required.", "TRANSFER_REASON_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, bedId: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Only active admissions can be transferred.", "INVALID_ADMISSION_STATE");
    }
    if (initial.bedId === input.toBedId) {
      throw new ApiError(409, "The patient is already assigned to this bed.", "BED_ALREADY_ASSIGNED");
    }
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${input.toBedId} FOR UPDATE`;
    const target = await tx.bed.findUnique({ where: { id: input.toBedId }, include: { ward: true } });
    if (!target) throw new ApiError(404, "Destination bed not found.", "BED_NOT_FOUND");
    if (target.status !== "available") {
      throw new ApiError(409, "The destination bed is not available.", "BED_NOT_AVAILABLE");
    }
    await tx.$queryRaw`SELECT "id" FROM "beds" WHERE "id" = ${initial.bedId} FOR UPDATE`;
    await tx.bed.update({ where: { id: initial.bedId }, data: { status: "available" } });
    await tx.bed.update({ where: { id: target.id }, data: { status: "occupied" } });
    await tx.admission.update({ where: { id: admission.id }, data: { bedId: target.id } });
    await tx.admissionTransfer.create({
      data: {
        admissionId: admission.id,
        fromBedId: initial.bedId,
        toBedId: target.id,
        actorId: actor.id,
        reason: input.reason.trim(),
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.transferred",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: admission.admissionNumber, fromBedId: initial.bedId, toBedId: target.id, reason: input.reason.trim() },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function recordInpatientObservation(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    temperature?: number;
    bloodPressure?: string;
    pulseRate?: number;
    respiratoryRate?: number;
    oxygenSaturation?: number;
    weight?: number;
    height?: number;
    remarks?: string;
  },
) {
  return prisma.$transaction(async (tx) => {
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Observations require an active admission.", "INVALID_ADMISSION_STATE");
    }
    let bmi: Prisma.Decimal | null = null;
    let bmiInterpretation = "";
    if (input.weight && input.height) {
      const heightMeters = input.height / 100;
      const value = input.weight / (heightMeters * heightMeters);
      bmi = money(value);
      bmiInterpretation = value < 18.5 ? "Underweight" : value < 25 ? "Normal weight" : value < 30 ? "Overweight" : "Obese";
    }
    await tx.inpatientObservation.create({
      data: {
        admissionId: admission.id,
        temperature: input.temperature === undefined ? null : new Prisma.Decimal(input.temperature),
        bloodPressure: input.bloodPressure?.trim() ?? "",
        pulseRate: input.pulseRate,
        respiratoryRate: input.respiratoryRate,
        oxygenSaturation: input.oxygenSaturation === undefined ? null : new Prisma.Decimal(input.oxygenSaturation),
        weight: input.weight === undefined ? null : new Prisma.Decimal(input.weight),
        height: input.height === undefined ? null : new Prisma.Decimal(input.height),
        bmi,
        bmiInterpretation,
        remarks: input.remarks?.trim() ?? "",
        nurseId: actor.id,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.observation_recorded",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: input.admissionNumber },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  });
}

export async function orderInpatientTreatment(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    productId?: string;
    description: string;
    medicationType?: string;
    route?: string;
    dosage?: string;
    duration?: string;
    quantity: number;
    idempotencyKey: string;
  },
) {
  if (!input.description.trim()) throw new ApiError(400, "A treatment description is required.", "TREATMENT_DESCRIPTION_REQUIRED");
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    productId: input.productId ?? "",
    description: input.description.trim(),
    medicationType: input.medicationType?.trim() ?? "",
    route: input.route?.trim() ?? "",
    dosage: input.dosage?.trim() ?? "",
    duration: input.duration?.trim() ?? "",
    quantity: input.quantity,
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.inpatientTreatmentOrder.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { admission: { include: admissionInclude } },
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This treatment request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return admissionDto(previous.admission);
    }
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Treatment orders require an active admission.", "INVALID_ADMISSION_STATE");
    }
    const quantity = new Prisma.Decimal(input.quantity);
    if (!Number.isFinite(input.quantity) || quantity.lte(0)) {
      throw new ApiError(400, "Treatment quantity must be positive.", "INVALID_TREATMENT_QUANTITY");
    }
    let product = null as { id: string; name: string; price: Prisma.Decimal; form: string } | null;
    if (input.productId) {
      product = await tx.inventoryProduct.findFirst({
        where: { code: input.productId, active: true },
      });
      if (!product) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
    }
    const unitPrice = product ? money(product.price) : new Prisma.Decimal(0);
    const lineTotal = money(unitPrice.mul(quantity));
    const orderNumber = `TREAT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const treatmentOrder = await tx.inpatientTreatmentOrder.create({
      data: {
        orderNumber,
        admissionId: admission.id,
        productId: product?.id,
        description: product ? `${product.name} - ${input.description.trim()}` : input.description.trim(),
        medicationType: input.medicationType?.trim() || (product?.form ?? ""),
        route: input.route?.trim() ?? "",
        dosage: input.dosage?.trim() ?? "",
        duration: input.duration?.trim() ?? "",
        quantity,
        unitPrice,
        lineTotal,
        orderedById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    if (product) {
      await reserveInpatientTreatment(tx, {
        orderId: treatmentOrder.id,
        productId: product.id,
        quantity,
      });
    }
    if (admission.billId) {
      await tx.billItem.create({
        data: {
          billId: admission.billId,
          description: product ? `${product.name} - ${input.description.trim()}` : input.description.trim(),
          quantity,
          unitPrice,
          lineTotal,
          sourceDepartment: "inpatient",
          sourceId: orderNumber,
        },
      });
      await tx.bill.update({
        where: { id: admission.billId },
        data: {
          subtotal: { increment: lineTotal },
          total: { increment: lineTotal },
        },
      });
    }
    for (const treatmentOrder of admission.treatmentOrders) {
      await releaseReservations(tx, { inpatientTreatmentOrderId: treatmentOrder.id });
    }
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.treatment_ordered",
      entityType: "inpatient_treatment_order",
      entityId: orderNumber,
      metadata: { admissionNumber: admission.admissionNumber, orderNumber, description: input.description.trim(), quantity: quantity.toString(), lineTotal: lineTotal.toString() },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function administerInpatientTreatment(
  actor: AuthenticatedUser,
  input: {
    admissionNumber: string;
    orderNumber: string;
    quantity: number;
    dose?: string;
    route?: string;
    site?: string;
    notes?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    admissionNumber: input.admissionNumber,
    orderNumber: input.orderNumber,
    quantity: input.quantity,
    dose: input.dose?.trim() ?? "",
    route: input.route?.trim() ?? "",
    site: input.site?.trim() ?? "",
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const prior = await tx.inpatientTreatmentAdministration.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (prior) {
      if (prior.requestSignature !== signature) {
        throw new ApiError(409, "This administration key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const admission = await tx.admission.findUnique({
        where: { admissionNumber: input.admissionNumber },
        include: admissionInclude,
      });
      if (!admission) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
      return admissionDto(admission);
    }
    const admission = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      include: admissionInclude,
    });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Administration requires an active admission.", "INVALID_ADMISSION_STATE");
    }
    const order = await tx.inpatientTreatmentOrder.findUnique({
      where: { orderNumber: input.orderNumber },
      include: { administrations: true, product: true },
    });
    if (!order || order.admissionId !== admission.id) {
      throw new ApiError(404, "Treatment order not found.", "TREATMENT_ORDER_NOT_FOUND");
    }
    if (order.status === "cancelled" || order.status === "administered") {
      throw new ApiError(409, "The treatment order cannot be administered in its current state.", "INVALID_TREATMENT_STATE");
    }
    const quantity = new Prisma.Decimal(input.quantity);
    const administered = order.administrations.reduce((total, entry) => total.add(entry.quantity), new Prisma.Decimal(0));
    if (!Number.isFinite(input.quantity) || quantity.lte(0) || administered.add(quantity).gt(order.quantity)) {
      throw new ApiError(400, "Administration quantity exceeds the outstanding ordered quantity.", "INVALID_ADMINISTRATION_QUANTITY");
    }
    if (order.productId && order.product) {
      await consumeInpatientTreatmentReservations(tx, {
        orderId: order.id,
        productId: order.productId,
        quantity,
        actorId: actor.id,
        orderNumber: order.orderNumber,
        idempotencyKey: input.idempotencyKey,
      });
    }
    await tx.inpatientTreatmentAdministration.create({
      data: {
        orderId: order.id,
        quantity,
        dose: input.dose?.trim() ?? "",
        route: input.route?.trim() ?? "",
        site: input.site?.trim() ?? "",
        notes: input.notes?.trim() ?? "",
        administeredById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    const nextAdministered = administered.add(quantity);
    await tx.inpatientTreatmentOrder.update({
      where: { id: order.id },
      data: { status: nextAdministered.gte(order.quantity) ? "administered" : "ordered" },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.treatment_administered",
      entityType: "inpatient_treatment_order",
      entityId: order.id,
      metadata: { admissionNumber: input.admissionNumber, orderNumber: input.orderNumber, quantity: quantity.toString(), route: input.route?.trim() ?? "" },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}

export async function dischargeInpatient(
  actor: AuthenticatedUser,
  input: { admissionNumber: string; summary: string; idempotencyKey: string },
) {
  if (!input.summary.trim()) throw new ApiError(400, "A discharge summary is required.", "DISCHARGE_SUMMARY_REQUIRED");
  const signature = JSON.stringify({ admissionNumber: input.admissionNumber, summary: input.summary.trim() });
  return prisma.$transaction(async (tx) => {
    const initial = await tx.admission.findUnique({
      where: { admissionNumber: input.admissionNumber },
      select: { id: true, dischargedAt: true, dischargeKey: true, dischargeSignature: true },
    });
    if (!initial) throw new ApiError(404, "Admission not found.", "ADMISSION_NOT_FOUND");
    if (initial.dischargeKey === input.idempotencyKey) {
      if (initial.dischargeSignature !== signature) {
        throw new ApiError(409, "This discharge key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      const repeated = await tx.admission.findUniqueOrThrow({ where: { id: initial.id }, include: admissionInclude });
      return admissionDto(repeated);
    }
    await tx.$queryRaw`SELECT "id" FROM "admissions" WHERE "id" = ${initial.id} FOR UPDATE`;
    const admission = await tx.admission.findUnique({ where: { id: initial.id }, include: admissionInclude });
    if (!admission || admission.status !== "admitted") {
      throw new ApiError(409, "Only active admissions can be discharged.", "INVALID_ADMISSION_STATE");
    }
    const dischargedAt = initial.dischargedAt ?? new Date();
    const days = Math.max(1, Math.ceil((dischargedAt.getTime() - admission.admittedAt.getTime()) / 86400000));
    const roomCharge = money(admission.bed.dailyRate.mul(days));
    if (admission.billId) {
      await tx.billItem.create({
        data: {
          billId: admission.billId,
          description: `Inpatient room charges - ${days} day(s)`,
          quantity: days,
          unitPrice: admission.bed.dailyRate,
          lineTotal: roomCharge,
          sourceDepartment: "inpatient",
          sourceId: admission.id,
        },
      });
      await tx.bill.update({
        where: { id: admission.billId },
        data: { subtotal: { increment: roomCharge }, total: { increment: roomCharge } },
      });
    }
    for (const treatmentOrder of admission.treatmentOrders) {
      await releaseReservations(tx, { inpatientTreatmentOrderId: treatmentOrder.id });
    }
    await tx.bed.update({ where: { id: admission.bedId }, data: { status: "available" } });
    await tx.admission.update({
      where: { id: admission.id },
      data: {
        status: "discharged",
        dischargedById: actor.id,
        dischargedAt,
        dischargeSummary: input.summary.trim(),
        idempotencyKey: admission.idempotencyKey,
        requestSignature: admission.requestSignature,
        dischargeKey: input.idempotencyKey,
        dischargeSignature: signature,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "inpatient.discharged",
      entityType: "admission",
      entityId: admission.id,
      metadata: { admissionNumber: admission.admissionNumber, summary: input.summary.trim(), roomCharge: roomCharge.toString(), idempotencyKey: input.idempotencyKey },
    }, tx);
    const updated = await tx.admission.findUniqueOrThrow({ where: { id: admission.id }, include: admissionInclude });
    return admissionDto(updated);
  }, { maxWait: 10000, timeout: 20000 });
}
