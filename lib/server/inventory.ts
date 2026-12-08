import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import { ApiError } from "@/lib/server/api";

type DbWriter = PrismaTypes.TransactionClient;

async function lockProduct(tx: DbWriter, productId: string) {
  await tx.$queryRaw`SELECT "id" FROM "inventory_products" WHERE "id" = ${productId} FOR UPDATE`;
}

async function reserveForItem(
  tx: DbWriter,
  input: {
    itemId?: string;
    vaccinationOrderId?: string;
    inpatientTreatmentOrderId?: string;
    productId: string;
    quantity: Prisma.Decimal;
  },
) {
  const existing = await tx.inventoryReservation.findFirst({
    where: {
      status: "reserved",
      ...(input.itemId ? { medicationOrderItemId: input.itemId } : {}),
      ...(input.vaccinationOrderId ? { vaccinationOrderId: input.vaccinationOrderId } : {}),
      ...(input.inpatientTreatmentOrderId ? { inpatientTreatmentOrderId: input.inpatientTreatmentOrderId } : {}),
      ...(input.inpatientTreatmentOrderId ? { inpatientTreatmentOrderId: input.inpatientTreatmentOrderId } : {}),
    },
  });
  if (existing) return;

  const batches = await tx.inventoryBatch.findMany({
    where: {
      productId: input.productId,
      OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }],
    },
    orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }],
  });
  let remaining = input.quantity;
  for (const batch of batches) {
    if (remaining.lte(0)) break;
    await tx.$queryRaw`SELECT "id" FROM "inventory_batches" WHERE "id" = ${batch.id} FOR UPDATE`;
    const refreshed = await tx.inventoryBatch.findUniqueOrThrow({ where: { id: batch.id } });
    const reserved = await tx.inventoryReservation.aggregate({
      where: { batchId: batch.id, status: "reserved" },
      _sum: { quantity: true },
    });
    const available = refreshed.quantityOnHand.sub(reserved._sum.quantity ?? 0);
    if (available.lte(0)) continue;
    const allocated = Prisma.Decimal.min(available, remaining);
    await tx.inventoryReservation.create({
      data: {
        batchId: batch.id,
        medicationOrderItemId: input.itemId,
        vaccinationOrderId: input.vaccinationOrderId,
        inpatientTreatmentOrderId: input.inpatientTreatmentOrderId,
        quantity: allocated,
      },
    });
    remaining = remaining.sub(allocated);
  }
  if (remaining.gt(0)) {
    throw new ApiError(409, "There is not enough unexpired stock to reserve this order.", "INSUFFICIENT_STOCK");
  }
}

export async function reserveMedicationOrder(
  tx: DbWriter,
  items: Array<{ id: string; productId: string; quantity: Prisma.Decimal }>,
) {
  for (const productId of [...new Set(items.map((item) => item.productId))].sort()) {
    await lockProduct(tx, productId);
  }
  for (const item of items) {
    await reserveForItem(tx, { itemId: item.id, productId: item.productId, quantity: item.quantity });
  }
}

export async function reserveVaccinationStock(
  tx: DbWriter,
  input: { orderId: string; productId: string },
) {
  await lockProduct(tx, input.productId);
  const existing = await tx.inventoryReservation.findFirst({
    where: { vaccinationOrderId: input.orderId, status: "reserved" },
  });
  if (existing) return;
  await reserveForItem(tx, {
    vaccinationOrderId: input.orderId,
    productId: input.productId,
    quantity: new Prisma.Decimal(1),
  });
}

export async function reserveInpatientTreatment(
  tx: DbWriter,
  input: { orderId: string; productId: string; quantity: Prisma.Decimal },
) {
  await lockProduct(tx, input.productId);
  await reserveForItem(tx, {
    inpatientTreatmentOrderId: input.orderId,
    productId: input.productId,
    quantity: input.quantity,
  });
}

export async function releaseReservations(
  tx: DbWriter,
  input: { medicationOrderId?: string; medicationOrderItemIds?: string[]; vaccinationOrderId?: string; inpatientTreatmentOrderId?: string },
) {
  const where: PrismaTypes.InventoryReservationWhereInput = {
    status: "reserved",
    ...(input.medicationOrderItemIds?.length
      ? { medicationOrderItemId: { in: input.medicationOrderItemIds } }
      : input.medicationOrderId
        ? { medicationOrderItem: { orderId: input.medicationOrderId } }
      : {}),
    ...(input.vaccinationOrderId ? { vaccinationOrderId: input.vaccinationOrderId } : {}),
    ...(input.inpatientTreatmentOrderId ? { inpatientTreatmentOrderId: input.inpatientTreatmentOrderId } : {}),
  };
  await tx.inventoryReservation.updateMany({ where, data: { status: "released" } });
}

export async function consumeMedicationReservations(
  tx: DbWriter,
  input: {
    itemId: string;
    productId: string;
    quantity: Prisma.Decimal;
    type: "dispense" | "administer";
    actorId: string;
    orderNumber: string;
    idempotencyKey: string;
  },
) {
  const prior = await tx.inventoryMovement.findMany({
    where: { idempotencyKey: { startsWith: `${input.idempotencyKey}:` } },
    select: { sourceId: true, quantityDelta: true },
  });
  if (prior.length) {
    const priorTotal = prior.reduce((total, movement) => total.add(movement.quantityDelta), new Prisma.Decimal(0));
    if (prior.some((movement) => movement.sourceId !== input.itemId) || !priorTotal.equals(input.quantity.neg())) {
      throw new ApiError(409, "This inventory request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return;
  }
  await lockProduct(tx, input.productId);
  const reservations = await tx.inventoryReservation.findMany({
    where: { medicationOrderItemId: input.itemId, status: "reserved" },
    orderBy: [{ batch: { expiresAt: { sort: "asc", nulls: "last" } } }, { createdAt: "asc" }],
  });
  let remaining = input.quantity;
  for (const reservation of reservations) {
    if (remaining.lte(0)) break;
    await tx.$queryRaw`SELECT "id" FROM "inventory_batches" WHERE "id" = ${reservation.batchId} FOR UPDATE`;
    const currentReservation = await tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
    const batch = await tx.inventoryBatch.findUniqueOrThrow({ where: { id: reservation.batchId } });
    if (batch.expiresAt && batch.expiresAt < new Date()) {
      throw new ApiError(409, "Reserved inventory has expired and cannot be fulfilled.", "RESERVED_STOCK_EXPIRED");
    }
    const consumed = Prisma.Decimal.min(currentReservation.quantity, remaining);
    const updatedBatch = await tx.inventoryBatch.updateMany({
      where: { id: reservation.batchId, quantityOnHand: { gte: consumed } },
      data: { quantityOnHand: { decrement: consumed } },
    });
    if (updatedBatch.count !== 1) {
      throw new ApiError(409, "Reserved inventory changed before fulfillment. Refresh and retry.", "STOCK_RESERVATION_CHANGED");
    }
    if (currentReservation.quantity.equals(consumed)) {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { status: "fulfilled" },
      });
    } else {
      await tx.inventoryReservation.update({
        where: { id: reservation.id },
        data: { quantity: { decrement: consumed } },
      });
    }
    await tx.inventoryMovement.create({
      data: {
        productId: input.productId,
        batchId: reservation.batchId,
        actorId: input.actorId,
        type: input.type,
        quantityDelta: consumed.neg(),
        sourceType: "medication_order",
        sourceId: input.itemId,
        idempotencyKey: `${input.idempotencyKey}:${reservation.id}`,
        reason: `Fulfillment for ${input.orderNumber}`,
      },
    });
    remaining = remaining.sub(consumed);
  }
  if (remaining.gt(0)) {
    throw new ApiError(409, "The order does not have enough reserved stock for this fulfillment.", "INSUFFICIENT_RESERVED_STOCK");
  }
}

export async function consumeInpatientTreatmentReservations(
  tx: DbWriter,
  input: {
    orderId: string;
    productId: string;
    quantity: Prisma.Decimal;
    actorId: string;
    orderNumber: string;
    idempotencyKey: string;
  },
) {
  const prior = await tx.inventoryMovement.findMany({
    where: { idempotencyKey: { startsWith: `${input.idempotencyKey}:` } },
    select: { sourceId: true, quantityDelta: true },
  });
  if (prior.length) {
    const priorTotal = prior.reduce((total, movement) => total.add(movement.quantityDelta), new Prisma.Decimal(0));
    if (prior.some((movement) => movement.sourceId !== input.orderId) || !priorTotal.equals(input.quantity.neg())) {
      throw new ApiError(409, "This inventory request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return;
  }
  await lockProduct(tx, input.productId);
  const reservations = await tx.inventoryReservation.findMany({
    where: { inpatientTreatmentOrderId: input.orderId, status: "reserved" },
    orderBy: [{ batch: { expiresAt: { sort: "asc", nulls: "last" } } }, { createdAt: "asc" }],
  });
  let remaining = input.quantity;
  for (const reservation of reservations) {
    if (remaining.lte(0)) break;
    await tx.$queryRaw`SELECT "id" FROM "inventory_batches" WHERE "id" = ${reservation.batchId} FOR UPDATE`;
    const currentReservation = await tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
    const batch = await tx.inventoryBatch.findUniqueOrThrow({ where: { id: reservation.batchId } });
    if (batch.expiresAt && batch.expiresAt < new Date()) {
      throw new ApiError(409, "Reserved inpatient inventory has expired.", "RESERVED_STOCK_EXPIRED");
    }
    const consumed = Prisma.Decimal.min(currentReservation.quantity, remaining);
    const updatedBatch = await tx.inventoryBatch.updateMany({
      where: { id: reservation.batchId, quantityOnHand: { gte: consumed } },
      data: { quantityOnHand: { decrement: consumed } },
    });
    if (updatedBatch.count !== 1) {
      throw new ApiError(409, "Reserved inpatient inventory changed. Refresh and retry.", "STOCK_RESERVATION_CHANGED");
    }
    if (currentReservation.quantity.equals(consumed)) {
      await tx.inventoryReservation.update({ where: { id: reservation.id }, data: { status: "fulfilled" } });
    } else {
      await tx.inventoryReservation.update({ where: { id: reservation.id }, data: { quantity: { decrement: consumed } } });
    }
    await tx.inventoryMovement.create({
      data: {
        productId: input.productId,
        batchId: reservation.batchId,
        actorId: input.actorId,
        type: "administer",
        quantityDelta: consumed.neg(),
        sourceType: "inpatient_treatment_order",
        sourceId: input.orderId,
        idempotencyKey: `${input.idempotencyKey}:${reservation.id}`,
        reason: `Inpatient administration for ${input.orderNumber}`,
      },
    });
    remaining = remaining.sub(consumed);
  }
  if (remaining.gt(0)) {
    throw new ApiError(409, "The inpatient treatment order does not have enough reserved stock.", "INSUFFICIENT_RESERVED_STOCK");
  }
}

export async function consumeVaccinationReservation(
  tx: DbWriter,
  input: {
    orderId: string;
    productId: string;
    actorId: string;
    orderNumber: string;
    idempotencyKey: string;
  },
) {
  const prior = await tx.inventoryMovement.findMany({
    where: { idempotencyKey: { startsWith: `${input.idempotencyKey}:` } },
    select: { sourceId: true, quantityDelta: true },
  });
  if (prior.length) {
    const priorTotal = prior.reduce((total, movement) => total.add(movement.quantityDelta), new Prisma.Decimal(0));
    if (prior.some((movement) => movement.sourceId !== input.orderId) || !priorTotal.equals(-1)) {
      throw new ApiError(409, "This inventory request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    return;
  }
  await lockProduct(tx, input.productId);
  const reservations = await tx.inventoryReservation.findMany({
    where: { vaccinationOrderId: input.orderId, status: "reserved" },
    orderBy: [{ batch: { expiresAt: { sort: "asc", nulls: "last" } } }, { createdAt: "asc" }],
  });
  let remaining = new Prisma.Decimal(1);
  for (const reservation of reservations) {
    if (remaining.lte(0)) break;
    await tx.$queryRaw`SELECT "id" FROM "inventory_batches" WHERE "id" = ${reservation.batchId} FOR UPDATE`;
    const currentReservation = await tx.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } });
    const batch = await tx.inventoryBatch.findUniqueOrThrow({ where: { id: reservation.batchId } });
    if (batch.expiresAt && batch.expiresAt < new Date()) {
      throw new ApiError(409, "Reserved vaccine stock has expired and cannot be administered.", "RESERVED_STOCK_EXPIRED");
    }
    const consumed = Prisma.Decimal.min(currentReservation.quantity, remaining);
    const updatedBatch = await tx.inventoryBatch.updateMany({
      where: { id: reservation.batchId, quantityOnHand: { gte: consumed } },
      data: { quantityOnHand: { decrement: consumed } },
    });
    if (updatedBatch.count !== 1) throw new ApiError(409, "Reserved vaccine stock changed. Refresh and retry.", "STOCK_RESERVATION_CHANGED");
    if (currentReservation.quantity.equals(consumed)) {
      await tx.inventoryReservation.update({ where: { id: reservation.id }, data: { status: "fulfilled" } });
    } else {
      await tx.inventoryReservation.update({ where: { id: reservation.id }, data: { quantity: { decrement: consumed } } });
    }
    await tx.inventoryMovement.create({
      data: {
        productId: input.productId,
        batchId: reservation.batchId,
        actorId: input.actorId,
        type: "administer",
        quantityDelta: consumed.neg(),
        sourceType: "vaccination_order",
        sourceId: input.orderId,
        idempotencyKey: `${input.idempotencyKey}:${reservation.id}`,
        reason: `Vaccination ${input.orderNumber}`,
      },
    });
    remaining = remaining.sub(consumed);
  }
  if (remaining.gt(0)) throw new ApiError(409, "The order does not have enough reserved vaccine stock.", "VACCINE_RESERVATION_MISSING");
}
