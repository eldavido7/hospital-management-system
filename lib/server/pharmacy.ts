import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { requireRoles } from "@/lib/server/auth";
import { cancelBillInTransaction, money, nextBillNumber } from "@/lib/server/billing";
import { writeAudit } from "@/lib/server/audit";
import { consumeMedicationReservations, releaseReservations, reserveMedicationOrder } from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";

type DbWriter = PrismaTypes.TransactionClient;

export const medicationOrderInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      patientType: true,
      hmoProvider: { select: { name: true } },
      hmoProviderLabel: true,
    },
  },
  visit: {
    select: {
      visitNumber: true,
      doctor: { select: { name: true, staffCode: true } },
    },
  },
  visitPrescription: {
    select: {
      id: true,
      items: { select: { medication: true, instructions: true } },
    },
  },
  bill: { select: { billNumber: true, status: true, total: true } },
  createdBy: { select: { name: true, staffCode: true } },
  authorizedBy: { select: { name: true, staffCode: true } },
  items: {
    orderBy: { createdAt: "asc" as const },
    include: {
      product: true,
      fulfillments: {
        orderBy: { fulfilledAt: "asc" as const },
        include: { actor: { select: { name: true, staffCode: true } } },
      },
      reservations: {
        where: { status: "reserved" },
        include: { batch: { select: { batchNumber: true, expiresAt: true } } },
      },
    },
  },
} satisfies PrismaTypes.MedicationOrderInclude;

type MedicationOrderRecord = PrismaTypes.MedicationOrderGetPayload<{ include: typeof medicationOrderInclude }>;

function orderDto(order: MedicationOrderRecord) {
  return {
    id: order.orderNumber,
    status: order.status,
    patient: {
      id: order.patient.patientNumber,
      name: `${order.patient.firstName} ${order.patient.lastName}`.trim(),
      type: order.patient.patientType,
      hmoProvider: order.patient.hmoProvider?.name ?? order.patient.hmoProviderLabel ?? undefined,
    },
    visitNumber: order.visit.visitNumber,
    doctorName: order.visit.doctor?.name ?? "",
    prescription: order.visitPrescription?.items ?? [],
    billNumber: order.bill?.billNumber,
    billStatus: order.bill?.status,
    total: order.bill ? Number(order.bill.total) : undefined,
    authorizationReason: order.authorizationReason ?? undefined,
    rejectionReason: order.rejectionReason ?? undefined,
    authorizedBy: order.authorizedBy?.name,
    createdBy: order.createdBy.name,
    createdAt: order.createdAt.toISOString(),
    preparedAt: order.preparedAt?.toISOString(),
    completedAt: order.completedAt?.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.product.code,
      name: item.nameSnapshot,
      type: item.product.type,
      dosage: item.dosage,
      form: item.form,
      route: item.route,
      frequency: item.frequency,
      duration: item.duration,
      quantity: Number(item.quantity),
      fulfilledQuantity: Number(item.dispensedQuantity),
      unitPrice: Number(item.unitPrice),
      notes: item.notes,
      reservedBatches: item.reservations.map((reservation) => ({
        batchNumber: reservation.batch.batchNumber,
        expiresAt: reservation.batch.expiresAt?.toISOString().slice(0, 10),
        quantity: Number(reservation.quantity),
      })),
      fulfillments: item.fulfillments.map((fulfillment) => ({
        id: fulfillment.id,
        type: fulfillment.type,
        quantity: Number(fulfillment.quantity),
        dose: fulfillment.dose,
        route: fulfillment.route,
        site: fulfillment.site,
        notes: fulfillment.notes,
        fulfilledAt: fulfillment.fulfilledAt.toISOString(),
        actor: fulfillment.actor.name,
      })),
    })),
  };
}

export async function listInventoryProducts(type?: "medicine" | "consumable" | "vaccine") {
  const products = await prisma.inventoryProduct.findMany({
    where: { ...(type ? { type } : {}) },
    include: {
      batches: {
        include: { reservations: { where: { status: "reserved" }, select: { quantity: true } } },
        orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }],
      },
    },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    take: 500,
  });
  return products.map((product) => {
    const stock = product.batches.reduce((total, batch) => total + Number(batch.quantityOnHand), 0);
    const reserved = product.batches.reduce(
      (total, batch) => total + batch.reservations.reduce((sum, item) => sum + Number(item.quantity), 0),
      0,
    );
    const available = product.batches.reduce((total, batch) => {
      if (batch.expiresAt && batch.expiresAt < new Date()) return total;
      const batchReserved = batch.reservations.reduce((sum, item) => sum + Number(item.quantity), 0);
      return total + Math.max(0, Number(batch.quantityOnHand) - batchReserved);
    }, 0);
    return {
      id: product.code,
      type: product.type,
      name: product.name,
      description: product.description,
      category: product.category,
      dosage: product.dosage,
      form: product.form,
      price: Number(product.price),
      active: product.active,
      stock,
      reserved,
      available,
      minStockLevel: product.minStockLevel === null ? undefined : Number(product.minStockLevel),
      reorderLevel: product.reorderLevel === null ? undefined : Number(product.reorderLevel),
      totalRequiredDoses: product.totalRequiredDoses,
      intervalDays: product.intervalDays,
      governmentProvided: product.governmentProvided,
      minimumAgeYears: product.minimumAgeYears,
      maximumAgeYears: product.maximumAgeYears,
      batches: product.batches.map((batch) => ({
        id: batch.id,
        batchNumber: batch.batchNumber,
        expiresAt: batch.expiresAt?.toISOString().slice(0, 10),
        quantityOnHand: Number(batch.quantityOnHand),
        reserved: batch.reservations.reduce((sum, item) => sum + Number(item.quantity), 0),
      })),
    };
  });
}

export async function listAvailablePrescriptions() {
  const visits = await prisma.visit.findMany({
    where: {
      patient: { archivedAt: null },
      status: { in: ["in_progress", "completed"] },
      prescriptions: {
        some: {
          status: "active",
          items: { some: {} },
          medicationOrders: { none: {} },
        },
      },
    },
    include: {
      patient: {
        select: {
          patientNumber: true,
          firstName: true,
          lastName: true,
          patientType: true,
          hmoProvider: { select: { name: true } },
          hmoProviderLabel: true,
        },
      },
      doctor: { select: { name: true, staffCode: true } },
      prescriptions: {
        where: {
          status: "active",
          items: { some: {} },
          medicationOrders: { none: {} },
        },
        include: {
          items: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: [{ checkedInAt: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
  return visits.flatMap((visit) => visit.prescriptions.map((prescription) => ({
    prescriptionId: prescription.id,
    visitNumber: visit.visitNumber,
    date: visit.checkedInAt.toISOString().slice(0, 10),
    doctorName: visit.doctor?.name ?? "",
    patient: {
      id: visit.patient.patientNumber,
      name: `${visit.patient.firstName} ${visit.patient.lastName}`.trim(),
      type: visit.patient.patientType,
      hmoProvider: visit.patient.hmoProvider?.name ?? visit.patient.hmoProviderLabel ?? undefined,
    },
    instructions: prescription.items.map((item) => ({
      medication: item.medication,
      instructions: item.instructions,
    })),
  })));
}

export async function createMedicationOrder(
  actor: AuthenticatedUser,
  input: {
    visitNumber: string;
    visitPrescriptionId: string;
    items: Array<{
      productId: string;
      quantity: number;
      dosage?: string;
      route?: string;
      frequency?: string;
      duration?: string;
      notes?: string;
    }>;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    visitPrescriptionId: input.visitPrescriptionId,
    items: input.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      dosage: item.dosage?.trim() ?? "",
      route: item.route?.trim() ?? "",
      frequency: item.frequency?.trim() ?? "",
      duration: item.duration?.trim() ?? "",
      notes: item.notes?.trim() ?? "",
    })),
  });
  return prisma.$transaction(async (tx) => {
    const previous = await tx.medicationOrder.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: medicationOrderInclude,
    });
    if (previous) {
      if (previous.requestSignature !== signature) {
        throw new ApiError(409, "This order request key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return orderDto(previous);
    }

    const visit = await tx.visit.findUnique({
      where: { visitNumber: input.visitNumber },
      include: { patient: true },
    });
    if (!visit || visit.patient.archivedAt) throw new ApiError(404, "Encounter not found.", "VISIT_NOT_FOUND");
    if (visit.status !== "in_progress" && visit.status !== "completed") {
      throw new ApiError(409, "Medication orders require a saved doctor encounter.", "VISIT_NOT_READY_FOR_PRESCRIPTION");
    }
    const prescription = await tx.visitPrescription.findFirst({
      where: { id: input.visitPrescriptionId, visitId: visit.id, status: "active" },
      include: { items: true },
    });
    if (!prescription || prescription.items.length === 0) {
      throw new ApiError(409, "Select an active doctor prescription before preparing a pharmacy order.", "PRESCRIPTION_UNAVAILABLE");
    }
    const alreadyOrdered = await tx.medicationOrder.findUnique({
      where: { visitPrescriptionId: prescription.id },
      select: { orderNumber: true },
    });
    if (alreadyOrdered) {
      throw new ApiError(409, "This prescription already has a pharmacy order.", "PRESCRIPTION_ALREADY_ORDERED");
    }
    if (!input.items.length) throw new ApiError(400, "Add at least one product to the pharmacy order.", "EMPTY_PHARMACY_ORDER");

    const codes = [...new Set(input.items.map((item) => item.productId))];
    const products = await tx.inventoryProduct.findMany({
      where: { code: { in: codes }, active: true, type: { in: ["medicine", "consumable"] } },
    });
    const productByCode = new Map(products.map((product) => [product.code, product]));
    const orderNumber = `RXO-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const order = await tx.medicationOrder.create({
      data: {
        orderNumber,
        patientId: visit.patientId,
        visitId: visit.id,
        visitPrescriptionId: prescription.id,
        createdById: actor.id,
        status: visit.patient.patientType === "cash" ? "awaiting_payment" : "awaiting_authorization",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
        items: {
          create: input.items.map((item) => {
            const product = productByCode.get(item.productId);
            if (!product) throw new ApiError(400, `Product ${item.productId} is unavailable.`, "PRODUCT_UNAVAILABLE");
            if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
              throw new ApiError(400, "Product quantities must be greater than zero.", "INVALID_QUANTITY");
            }
            return {
              productId: product.id,
              nameSnapshot: product.name,
              dosage: item.dosage?.trim() || product.dosage,
              form: product.form,
              route: item.route?.trim() ?? "",
              frequency: item.frequency?.trim() ?? "",
              duration: item.duration?.trim() ?? "",
              quantity: new Prisma.Decimal(item.quantity),
              unitPrice: product.price,
              notes: item.notes?.trim() ?? "",
            };
          }),
        },
      },
      include: { items: { include: { product: true } } },
    });
    await reserveMedicationOrder(
      tx,
      order.items.map((item) => ({ id: item.id, productId: item.productId, quantity: item.quantity })),
    );

    const subtotal = money(order.items.reduce(
      (total, item) => total.add(item.unitPrice.mul(item.quantity)),
      new Prisma.Decimal(0),
    ));
    const billNumber = await nextBillNumber(tx);
    const bill = await tx.bill.create({
      data: {
        billNumber,
        patientId: visit.patientId,
        visitId: visit.id,
        sourceKey: `pharmacy:${order.id}`,
        type: "pharmacy",
        status: visit.patient.patientType === "cash" ? "pending" : "hmo_pending",
        subtotal,
        total: subtotal,
        createdById: actor.id,
        items: {
          create: order.items.map((item) => ({
            description: `${item.product.code} - ${item.nameSnapshot}${item.dosage ? ` ${item.dosage}` : ""}`,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: money(item.unitPrice.mul(item.quantity)),
            sourceDepartment: item.form.toLowerCase() === "injection" ? "injection_room" : "pharmacy",
            sourceId: item.id,
          })),
        },
      },
    });
    await tx.medicationOrder.update({ where: { id: order.id }, data: { billId: bill.id } });
    await writeAudit({
      actorId: actor.id,
      action: "pharmacy.order_created",
      entityType: "medication_order",
      entityId: order.id,
      metadata: { orderNumber, billNumber, visitNumber: visit.visitNumber, itemCount: order.items.length },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  }, { maxWait: 10000, timeout: 20000 });
}

export async function listMedicationOrders(
  actor: AuthenticatedUser,
  status?: "awaiting_payment" | "awaiting_authorization" | "authorized" | "in_progress" | "partially_fulfilled" | "completed",
) {
  const where: PrismaTypes.MedicationOrderWhereInput = {
    ...(actor.role === "injection_room"
      ? {
          items: { some: { product: { form: { equals: "injection", mode: "insensitive" } } } },
          status: { in: ["authorized", "in_progress", "partially_fulfilled", "completed"] },
        }
      : {}),
    ...(actor.role === "pharmacist"
      ? { status: { in: ["awaiting_payment", "authorized", "in_progress", "partially_fulfilled", "completed"] } }
      : {}),
    ...(actor.role === "hmo_desk" ? { status: "awaiting_authorization" } : {}),
    ...(!["injection_room", "pharmacist", "hmo_desk"].includes(actor.role) && status ? { status } : {}),
  };
  const orders = await prisma.medicationOrder.findMany({
    where,
    include: medicationOrderInclude,
    orderBy: [{ createdAt: "asc" }],
    take: 200,
  });
  return orders.map(orderDto);
}

async function lockMedicationOrder(tx: DbWriter, orderNumber: string) {
  const initial = await tx.medicationOrder.findUnique({ where: { orderNumber }, select: { id: true } });
  if (!initial) throw new ApiError(404, "Pharmacy order not found.", "PHARMACY_ORDER_NOT_FOUND");
  await tx.$queryRaw`SELECT "id" FROM "medication_orders" WHERE "id" = ${initial.id} FOR UPDATE`;
  return tx.medicationOrder.findUniqueOrThrow({ where: { id: initial.id }, include: medicationOrderInclude });
}

export async function authorizeMedicationOrder(
  actor: AuthenticatedUser,
  input: { orderNumber: string; decision: "approve" | "reject"; reason: string },
) {
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    if (order.status === "authorized" && input.decision === "approve" && order.authorizationReason === input.reason.trim()) {
      return orderDto(order);
    }
    if (order.status === "authorization_denied" && input.decision === "reject" && order.rejectionReason === input.reason.trim()) {
      return orderDto(order);
    }
    if (order.status !== "awaiting_authorization") {
      throw new ApiError(409, "This pharmacy order is no longer awaiting HMO authorization.", "INVALID_ORDER_STATE");
    }
    const status = input.decision === "approve" ? "authorized" : "authorization_denied";
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: {
        status,
        authorizedById: input.decision === "approve" ? actor.id : null,
        authorizationReason: input.decision === "approve" ? input.reason.trim() : null,
        rejectionReason: input.decision === "reject" ? input.reason.trim() : null,
      },
    });
    if (input.decision === "reject") await releaseReservations(tx, { medicationOrderId: order.id });
    if (input.decision === "reject" && order.billId) {
      await tx.bill.updateMany({
        where: { id: order.billId, status: "hmo_pending" },
        data: {
          status: "cancelled",
          cancelledById: actor.id,
          cancelledAt: new Date(),
          cancellationReason: `HMO authorization denied: ${input.reason.trim()}`,
          cancellationKey: `hmo-denial:${order.id}`,
        },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: input.decision === "approve" ? "pharmacy.hmo_order_authorized" : "pharmacy.hmo_order_rejected",
      entityType: "medication_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, reason: input.reason.trim() },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  });
}

export async function startMedicationOrder(actor: AuthenticatedUser, orderNumber: string) {
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, orderNumber);
    requireRoles(actor, order.items.some((item) => item.form.toLowerCase() === "injection")
      ? ["super_admin", "manager", "pharmacist", "injection_room"]
      : ["super_admin", "manager", "pharmacist"]);
    if (order.status === "in_progress" || order.status === "partially_fulfilled") return orderDto(order);
    if (order.status !== "authorized") {
      throw new ApiError(409, "The order must be paid or HMO-authorized before preparation.", "ORDER_NOT_AUTHORIZED");
    }
    if (!order.bill || (order.patient.patientType === "cash" && order.bill.status !== "paid")) {
      throw new ApiError(409, "The pharmacy bill must be fully paid before preparation.", "BILL_NOT_PAID");
    }
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: { status: "in_progress", preparedAt: new Date() },
    });
    await writeAudit({
      actorId: actor.id,
      action: "pharmacy.order_preparation_started",
      entityType: "medication_order",
      entityId: order.id,
      metadata: { orderNumber },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  });
}

export async function fulfillMedicationItem(
  actor: AuthenticatedUser,
  input: {
    orderNumber: string;
    itemId: string;
    quantity: number;
    dose?: string;
    route?: string;
    site?: string;
    notes?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    orderNumber: input.orderNumber,
    itemId: input.itemId,
    quantity: input.quantity,
    dose: input.dose?.trim() ?? "",
    route: input.route?.trim() ?? "",
    site: input.site?.trim() ?? "",
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    const prior = await tx.medicationFulfillment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (prior) {
      if (prior.itemId !== input.itemId || prior.requestSignature !== signature) {
        throw new ApiError(409, "This fulfillment key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return orderDto(order);
    }
    if (!["in_progress", "partially_fulfilled"].includes(order.status)) {
      throw new ApiError(409, "Start order preparation before fulfilling items.", "INVALID_ORDER_STATE");
    }
    const item = order.items.find((candidate) => candidate.id === input.itemId);
    if (!item) throw new ApiError(404, "Pharmacy order item not found.", "ORDER_ITEM_NOT_FOUND");
    const isInjection = item.form.toLowerCase() === "injection";
    requireRoles(actor, isInjection ? ["super_admin", "manager", "injection_room"] : ["super_admin", "manager", "pharmacist"]);
    if (isInjection && (!input.dose?.trim() || !input.route?.trim() || !input.site?.trim() || !input.notes?.trim())) {
      throw new ApiError(400, "Injection administration requires dose, route, site, and notes.", "ADMINISTRATION_DETAILS_REQUIRED");
    }
    const quantity = new Prisma.Decimal(input.quantity);
    if (!Number.isFinite(input.quantity) || quantity.lte(0) || quantity.gt(item.quantity.sub(item.dispensedQuantity))) {
      throw new ApiError(400, "Fulfillment quantity must be positive and no greater than the outstanding quantity.", "INVALID_FULFILLMENT_QUANTITY");
    }
    const fulfillmentType = isInjection ? "administer" : "dispense";
    await consumeMedicationReservations(tx, {
      itemId: item.id,
      productId: item.productId,
      quantity,
      type: fulfillmentType,
      actorId: actor.id,
      orderNumber: order.orderNumber,
      idempotencyKey: input.idempotencyKey,
    });
    await tx.medicationFulfillment.create({
      data: {
        itemId: item.id,
        actorId: actor.id,
        type: fulfillmentType,
        quantity,
        dose: input.dose?.trim() ?? "",
        route: input.route?.trim() || item.route,
        site: input.site?.trim() ?? "",
        notes: input.notes?.trim() ?? "",
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    await tx.medicationOrderItem.update({
      where: { id: item.id },
      data: { dispensedQuantity: { increment: quantity } },
    });
    const refreshedItems = await tx.medicationOrderItem.findMany({
      where: { orderId: order.id },
      select: { quantity: true, dispensedQuantity: true },
    });
    const allFulfilled = refreshedItems.every((row) => row.dispensedQuantity.gte(row.quantity));
    const anyFulfilled = refreshedItems.some((row) => row.dispensedQuantity.gt(0));
    const status = allFulfilled ? "completed" : anyFulfilled ? "partially_fulfilled" : "in_progress";
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: { status, completedAt: allFulfilled ? new Date() : null },
    });
    await writeAudit({
      actorId: actor.id,
      action: fulfillmentType === "administer" ? "injection.administered" : "pharmacy.item_dispensed",
      entityType: "medication_order_item",
      entityId: item.id,
      metadata: { orderNumber: order.orderNumber, quantity: quantity.toString(), route: input.route?.trim() || item.route },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  }, { maxWait: 10000, timeout: 20000 });
}

export async function cancelMedicationOrder(
  actor: AuthenticatedUser,
  input: { orderNumber: string; reason: string; idempotencyKey: string },
) {
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    if (order.status === "cancelled" && order.cancellationReason === input.reason.trim()) return orderDto(order);
    if (order.items.some((item) => item.dispensedQuantity.gt(0))) {
      throw new ApiError(409, "An order with dispensed or administered items cannot be cancelled.", "ORDER_ALREADY_FULFILLED");
    }
    if (["completed", "cancelled"].includes(order.status)) {
      throw new ApiError(409, "This pharmacy order cannot be cancelled in its current state.", "INVALID_ORDER_STATE");
    }
    if (order.bill?.status === "pending") {
      await cancelBillInTransaction(tx, {
        billNumber: order.bill.billNumber,
        reason: input.reason.trim(),
        actorId: actor.id,
        idempotencyKey: input.idempotencyKey,
      });
    } else if (order.bill?.status === "hmo_pending") {
      await tx.bill.updateMany({
        where: { billNumber: order.bill.billNumber, status: "hmo_pending" },
        data: {
          status: "cancelled",
          cancelledById: actor.id,
          cancelledAt: new Date(),
          cancellationReason: input.reason.trim(),
          cancellationKey: input.idempotencyKey,
        },
      });
    } else if (order.bill?.status === "paid") {
      await cancelBillInTransaction(tx, {
        billNumber: order.bill.billNumber,
        reason: input.reason.trim(),
        actorId: actor.id,
        idempotencyKey: input.idempotencyKey,
      });
    }
    await releaseReservations(tx, { medicationOrderId: order.id });
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: input.reason.trim() },
    });
    await writeAudit({
      actorId: actor.id,
      action: "pharmacy.order_cancelled",
      entityType: "medication_order",
      entityId: order.id,
      metadata: { orderNumber: order.orderNumber, reason: input.reason.trim() },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  });
}

export async function saveInventoryProduct(
      actor: AuthenticatedUser,
      input: {
        code?: string;
        type: "medicine" | "consumable" | "vaccine";
        name: string;
        description?: string;
        category?: string;
        dosage?: string;
        form?: string;
        price: number;
        active?: boolean;
        minStockLevel?: number;
        reorderLevel?: number;
        totalRequiredDoses?: number;
        intervalDays?: number;
        governmentProvided?: boolean;
        minimumAgeYears?: number;
        maximumAgeYears?: number;
      },
    ) {
      const data = {
        name: input.name.trim(),
        type: input.type,
        description: input.description?.trim() ?? "",
        category: input.category?.trim() ?? "",
        dosage: input.dosage?.trim() ?? "",
        form: input.form?.trim() ?? "",
        price: money(input.price),
        active: input.active,
        minStockLevel: input.minStockLevel === undefined ? undefined : new Prisma.Decimal(input.minStockLevel),
        reorderLevel: input.reorderLevel === undefined ? undefined : new Prisma.Decimal(input.reorderLevel),
        totalRequiredDoses: input.totalRequiredDoses,
        intervalDays: input.intervalDays,
        governmentProvided: input.governmentProvided,
        minimumAgeYears: input.minimumAgeYears,
        maximumAgeYears: input.maximumAgeYears,
      };
      if (!data.name || data.price.lt(0)) throw new ApiError(400, "Provide a product name and non-negative price.", "INVALID_PRODUCT");
      if (input.type === "vaccine" && (!data.totalRequiredDoses || data.totalRequiredDoses < 1)) {
        throw new ApiError(400, "Vaccines need at least one required dose.", "INVALID_VACCINE_SCHEDULE");
      }
      if (data.minimumAgeYears != null && data.maximumAgeYears != null && data.minimumAgeYears > data.maximumAgeYears) {
        throw new ApiError(400, "Minimum vaccine age cannot exceed maximum age.", "INVALID_AGE_RANGE");
      }
      return prisma.$transaction(async (tx) => {
        const product = input.code
          ? await (async () => {
              const existing = await tx.inventoryProduct.findUnique({ where: { code: input.code } });
              if (!existing) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
              if (existing.type !== input.type) {
                throw new ApiError(409, "An inventory product's category cannot be changed after creation.", "PRODUCT_TYPE_IMMUTABLE");
              }
              return tx.inventoryProduct.update({
              where: { code: input.code },
              data,
              });
            })()
          : await tx.inventoryProduct.create({
              data: {
                ...data,
                active: input.active ?? true,
                governmentProvided: input.governmentProvided ?? false,
                code: `${input.type.toUpperCase()}-${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`,
              },
            });
        await writeAudit({
          actorId: actor.id,
          action: input.code ? "inventory.product_updated" : "inventory.product_created",
          entityType: "inventory_product",
          entityId: product.id,
          metadata: { code: product.code, type: product.type, name: product.name },
        }, tx);
        return product;
      });
    }

    export async function deactivateInventoryProduct(actor: AuthenticatedUser, code: string) {
      return prisma.$transaction(async (tx) => {
        const product = await tx.inventoryProduct.findUnique({ where: { code } });
        if (!product) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
        const updated = await tx.inventoryProduct.update({ where: { id: product.id }, data: { active: false } });
        await writeAudit({
          actorId: actor.id,
          action: "inventory.product_deactivated",
          entityType: "inventory_product",
          entityId: product.id,
          metadata: { code: product.code },
        }, tx);
        return updated;
      });
    }

    export async function receiveInventoryBatch(
      actor: AuthenticatedUser,
      input: {
        productCode: string;
        batchNumber: string;
        expiresAt?: string;
        quantity: number;
        idempotencyKey: string;
        reason: string;
      },
    ) {
      const signature = JSON.stringify(input);
      return prisma.$transaction(async (tx) => {
        const prior = await tx.inventoryMovement.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (prior) {
          if (prior.requestSignature !== signature) {
            throw new ApiError(409, "This stock receipt key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
          }
          return tx.inventoryBatch.findUniqueOrThrow({ where: { id: prior.batchId! } });
        }
        const product = await tx.inventoryProduct.findUnique({ where: { code: input.productCode } });
        if (!product) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
        if (!product.active) throw new ApiError(409, "Inactive products cannot receive stock.", "PRODUCT_INACTIVE");
        const quantity = new Prisma.Decimal(input.quantity);
        if (!Number.isFinite(input.quantity) || quantity.lte(0)) throw new ApiError(400, "Receipt quantity must be greater than zero.", "INVALID_QUANTITY");
        if (!input.batchNumber.trim() || !input.reason.trim()) {
          throw new ApiError(400, "A batch number and receipt reason are required.", "INVALID_RECEIPT");
        }
        await lockMedicationOrderProduct(tx, product.id);
        const expiresAt = input.expiresAt ? new Date(`${input.expiresAt}T00:00:00.000Z`) : null;
        if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new ApiError(400, "Batch expiry date is invalid.", "INVALID_EXPIRY_DATE");
        if (expiresAt && expiresAt < new Date()) throw new ApiError(400, "Expired stock cannot be received as available inventory.", "EXPIRED_BATCH");
        if (product.type === "vaccine" && !expiresAt) {
          throw new ApiError(400, "Vaccine batches must have an expiry date.", "VACCINE_EXPIRY_REQUIRED");
        }
        let batch = await tx.inventoryBatch.findUnique({
          where: { productId_batchNumber: { productId: product.id, batchNumber: input.batchNumber.trim() } },
        });
        if (batch && batch.expiresAt?.getTime() !== expiresAt?.getTime()) {
          throw new ApiError(409, "An existing batch number cannot be assigned a different expiry date.", "BATCH_EXPIRY_MISMATCH");
        }
        batch = batch
          ? await tx.inventoryBatch.update({
              where: { id: batch.id },
              data: { quantityOnHand: { increment: quantity } },
            })
          : await tx.inventoryBatch.create({
              data: {
                productId: product.id,
                batchNumber: input.batchNumber.trim(),
                expiresAt,
                quantityOnHand: quantity,
                receivedById: actor.id,
              },
            });
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            batchId: batch.id,
            actorId: actor.id,
            type: "receipt",
            quantityDelta: quantity,
            sourceType: "stock_receipt",
            sourceId: batch.id,
            idempotencyKey: input.idempotencyKey,
            requestSignature: signature,
            reason: input.reason.trim(),
          },
        });
        await writeAudit({
          actorId: actor.id,
          action: "inventory.stock_received",
          entityType: "inventory_batch",
          entityId: batch.id,
          metadata: { productCode: product.code, batchNumber: batch.batchNumber, quantity: quantity.toString() },
        }, tx);
        return batch;
      });
    }

    async function lockMedicationOrderProduct(tx: DbWriter, productId: string) {
      await tx.$queryRaw`SELECT "id" FROM "inventory_products" WHERE "id" = ${productId} FOR UPDATE`;
    }

    export async function adjustInventoryBatch(
      actor: AuthenticatedUser,
      input: {
        productCode: string;
        batchNumber: string;
        type: "return" | "wastage" | "adjustment";
        quantity: number;
        reason: string;
        idempotencyKey: string;
      },
    ) {
      const signature = JSON.stringify(input);
      return prisma.$transaction(async (tx) => {
        const prior = await tx.inventoryMovement.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (prior) {
          if (prior.requestSignature !== signature) {
            throw new ApiError(409, "This inventory adjustment key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
          }
          return tx.inventoryBatch.findUniqueOrThrow({ where: { id: prior.batchId! } });
        }
        const product = await tx.inventoryProduct.findUnique({ where: { code: input.productCode } });
        if (!product) throw new ApiError(404, "Inventory product not found.", "PRODUCT_NOT_FOUND");
        await lockMedicationOrderProduct(tx, product.id);
        const batch = await tx.inventoryBatch.findUnique({
          where: { productId_batchNumber: { productId: product.id, batchNumber: input.batchNumber } },
        });
        if (!batch) throw new ApiError(404, "Inventory batch not found.", "BATCH_NOT_FOUND");
        await tx.$queryRaw`SELECT "id" FROM "inventory_batches" WHERE "id" = ${batch.id} FOR UPDATE`;
        const quantity = new Prisma.Decimal(input.quantity);
        if (!Number.isFinite(input.quantity) || quantity.isZero() || !input.reason.trim()) {
          throw new ApiError(400, "Provide a non-zero quantity and a reason.", "INVALID_STOCK_ADJUSTMENT");
        }
        if (input.type !== "adjustment" && quantity.lte(0)) {
          throw new ApiError(400, "Returns and wastage quantities must be positive.", "INVALID_STOCK_ADJUSTMENT");
        }
        const delta = input.type === "wastage" ? quantity.abs().neg() : quantity;
        const reserved = await tx.inventoryReservation.aggregate({
          where: { batchId: batch.id, status: "reserved" },
          _sum: { quantity: true },
        });
        if (batch.quantityOnHand.add(delta).lt(reserved._sum.quantity ?? 0)) {
          throw new ApiError(409, "The adjustment would reduce stock below its reserved quantity.", "STOCK_RESERVED");
        }
        const updated = await tx.inventoryBatch.updateMany({
          where: { id: batch.id, quantityOnHand: { gte: delta.lt(0) ? delta.abs() : 0 } },
          data: { quantityOnHand: { increment: delta } },
        });
        if (updated.count !== 1) throw new ApiError(409, "The adjustment would make batch stock negative.", "INSUFFICIENT_STOCK");
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            batchId: batch.id,
            actorId: actor.id,
            type: input.type,
            quantityDelta: delta,
            sourceType: "inventory_adjustment",
            sourceId: batch.id,
            idempotencyKey: input.idempotencyKey,
            requestSignature: signature,
            reason: input.reason.trim(),
          },
        });
        await writeAudit({
          actorId: actor.id,
          action: `inventory.${input.type}`,
          entityType: "inventory_batch",
          entityId: batch.id,
          metadata: { productCode: product.code, batchNumber: batch.batchNumber, quantityDelta: delta.toString(), reason: input.reason.trim() },
        }, tx);
        return tx.inventoryBatch.findUniqueOrThrow({ where: { id: batch.id } });
      });
    }
