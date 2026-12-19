import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { requireRoles } from "@/lib/server/auth";
import { calculateHmoCoverage, cancelBillInTransaction, money, nextBillNumber } from "@/lib/server/billing";
import { writeAudit } from "@/lib/server/audit";
import { consumeMedicationReservations, releaseReservations, reserveMedicationOrder } from "@/lib/server/inventory";
import { prisma } from "@/lib/server/prisma";
import { completeVisitAfterPharmacyClearance } from "@/lib/server/visit-workflow";
import { effectiveVisitPaymentMode } from "@/lib/server/visit-payment";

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
      status: true,
      paymentMode: true,
      patientPayConsentAt: true,
      patientPayConsentBy: { select: { name: true, staffCode: true } },
      patientPayConsentReason: true,
      doctor: { select: { name: true, staffCode: true } },
    },
  },
  admission: { select: { admissionNumber: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } } },
  visitPrescription: {
    select: {
      id: true,
      items: { select: { medication: true, instructions: true } },
    },
  },
  bill: {
    select: {
      billNumber: true,
      status: true,
      total: true,
      hmoCoveredAmount: true,
      patientShareAmount: true,
      payments: { select: { amount: true } },
      patientPayConsentAt: true,
      patientPayConsentBy: { select: { name: true, staffCode: true } },
      patientPayConsentReason: true,
    },
  },
  patientPayConsentBy: { select: { name: true, staffCode: true } },
  originalHmoOrder: { select: { orderNumber: true } },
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
      resolvedBy: { select: { name: true, staffCode: true } },
      patientPayConsentBy: { select: { name: true, staffCode: true } },
    },
  },
} satisfies PrismaTypes.MedicationOrderInclude;

type MedicationOrderRecord = PrismaTypes.MedicationOrderGetPayload<{ include: typeof medicationOrderInclude }>;

function medicationPaymentMode(order: Pick<MedicationOrderRecord, "patient" | "visit" | "patientPayConsentAt">) {
  return order.patientPayConsentAt
    ? "cash"
    : effectiveVisitPaymentMode({ paymentMode: order.visit.paymentMode, patient: order.patient });
}

function orderDto(order: MedicationOrderRecord) {
  const paymentMode = medicationPaymentMode(order);
  const patientPayConsentAt = order.patientPayConsentAt ?? order.bill?.patientPayConsentAt ?? order.visit.patientPayConsentAt;
  const patientPayConsentBy = order.patientPayConsentBy ?? order.bill?.patientPayConsentBy ?? order.visit.patientPayConsentBy;
  const patientPayConsentReason = order.patientPayConsentReason ?? order.bill?.patientPayConsentReason ?? order.visit.patientPayConsentReason;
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
    admissionNumber: order.admission?.admissionNumber,
    admissionWard: order.admission?.bed.ward.name,
    admissionBed: order.admission?.bed.bedNumber,
    visitStatus: order.visit.status,
    doctorName: order.visit.doctor?.name ?? "",
    prescription: order.visitPrescription?.items ?? [],
    billNumber: order.bill?.billNumber,
    billStatus: order.bill?.status,
    total: order.bill ? Number(order.bill.total) : undefined,
    hmoCoveredAmount: order.bill ? Number(order.bill.hmoCoveredAmount) : undefined,
    patientShareAmount: order.bill ? Number(order.bill.patientShareAmount) : undefined,
    alreadyPaidAmount: order.bill
      ? Number(money(order.bill.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))))
      : 0,
    authorizationReason: order.authorizationReason ?? undefined,
    rejectionReason: order.rejectionReason ?? undefined,
    patientPayConsent: patientPayConsentAt
      ? {
          recordedAt: patientPayConsentAt.toISOString(),
          recordedBy: patientPayConsentBy?.name ?? "",
          reason: patientPayConsentReason ?? "",
        }
      : undefined,
    originalHmoOrderId: order.originalHmoOrder?.orderNumber,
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
      dosesOrdered: item.dosesOrdered || (item.form.toLowerCase() === "injection" ? Math.max(1, Math.ceil(Number(item.quantity))) : 0),
      dosesPaid: item.dosesPaid || (item.form.toLowerCase() === "injection" && paymentMode === "cash" && order.bill?.status === "paid" ? Math.max(1, Math.ceil(Number(item.quantity))) : 0),
      dosesAuthorized: item.dosesAuthorized || (item.form.toLowerCase() === "injection" && order.patient.patientType === "hmo" && order.status !== "awaiting_authorization" ? Math.max(1, Math.ceil(Number(item.quantity))) : 0),
      dosesAdministered: item.dosesAdministered,
      bundleForItemId: item.bundleForItemId ?? undefined,
      bundleRole: item.bundleRole ?? undefined,
      authorizationStatus: item.authorizationStatus,
      authorizationReason: item.authorizationReason ?? undefined,
      rejectionResolution: item.rejectionResolution,
      resolutionReason: item.resolutionReason ?? undefined,
      patientPayConsent: item.patientPayConsentAt
        ? {
            recordedAt: item.patientPayConsentAt.toISOString(),
            recordedBy: item.patientPayConsentBy?.name ?? "",
            reason: item.patientPayConsentReason ?? "",
          }
        : undefined,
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

export async function listInventoryProducts(type?: "medicine" | "consumable" | "vaccine", query?: string) {
  const search = query?.trim();
  const products = await prisma.inventoryProduct.findMany({
    where: {
      ...(type ? { type } : {}),
      ...(search ? {
        OR: [
          { code: { contains: search, mode: "insensitive" } },
          { name: { contains: search, mode: "insensitive" } },
          { category: { contains: search, mode: "insensitive" } },
          { dosage: { contains: search, mode: "insensitive" } },
          { form: { contains: search, mode: "insensitive" } },
        ],
      } : {}),
    },
    include: {
      batches: {
        include: { reservations: { where: { status: "reserved" }, select: { quantity: true } } },
        orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { receivedAt: "asc" }],
      },
    },
    orderBy: [{ type: "asc" }, { name: "asc" }],
    take: search ? 50 : 500,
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
      requiresWaterForInjection: product.requiresWaterForInjection,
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
      status: { in: ["in_progress", "ongoing_treatment", "completed"] },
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
    admissionNumber?: string;
    visitPrescriptionId: string;
    items: Array<{
      productId: string;
      quantity: number;
      dosage?: string;
      route?: string;
      frequency?: string;
      duration?: string;
      notes?: string;
      dosesOrdered?: number;
      bundleForProductId?: string;
      consumableRole?: "syringe" | "water_for_injection" | "cannula";
    }>;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    visitNumber: input.visitNumber,
    admissionNumber: input.admissionNumber ?? null,
    visitPrescriptionId: input.visitPrescriptionId,
    items: input.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      dosage: item.dosage?.trim() ?? "",
      route: item.route?.trim() ?? "",
      frequency: item.frequency?.trim() ?? "",
      duration: item.duration?.trim() ?? "",
      notes: item.notes?.trim() ?? "",
      dosesOrdered: item.dosesOrdered ?? 0,
      bundleForProductId: item.bundleForProductId ?? "",
      consumableRole: item.consumableRole ?? "",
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
    const admission = input.admissionNumber
      ? await tx.admission.findUnique({
          where: { admissionNumber: input.admissionNumber },
          select: { id: true, patientId: true, visitId: true, billId: true, status: true },
        })
      : null;
    if (input.admissionNumber && (!admission || admission.patientId !== visit.patientId || admission.visitId !== visit.id)) {
      throw new ApiError(404, "Inpatient admission not found for this encounter.", "ADMISSION_NOT_FOUND");
    }
    if (admission && !["admitted", "discharge_initiated"].includes(admission.status)) {
      throw new ApiError(409, "Inpatient medication orders require an active admission.", "INVALID_ADMISSION_STATE");
    }
    if (visit.status !== "in_progress" && visit.status !== "ongoing_treatment" && visit.status !== "completed") {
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

    const codes = [...new Set(input.items.flatMap((item) => [item.productId, ...(item.bundleForProductId ? [item.bundleForProductId] : [])]))];
    const products = await tx.inventoryProduct.findMany({
      where: { code: { in: codes }, active: true, type: { in: ["medicine", "consumable"] } },
    });
    const productByCode = new Map(products.map((product) => [product.code, product]));
    const itemProducts = input.items.map((item) => {
      const product = productByCode.get(item.productId);
      if (!product) throw new ApiError(400, `Product ${item.productId} is unavailable.`, "PRODUCT_UNAVAILABLE");
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        throw new ApiError(400, "Product quantities must be greater than zero.", "INVALID_QUANTITY");
      }
      if (item.consumableRole && (product.type !== "consumable" || !item.bundleForProductId)) {
        throw new ApiError(400, "Bundled injection supplies must be consumable products linked to an injection medicine.", "INVALID_BUNDLED_CONSUMABLE");
      }
      if (!item.consumableRole && item.bundleForProductId) {
        throw new ApiError(400, "Only injection consumables can reference a parent medicine.", "INVALID_BUNDLE_PARENT");
      }
      if (item.consumableRole) {
        if (!Number.isInteger(item.quantity)) throw new ApiError(400, "Injection consumable quantities must be whole units.", "INVALID_BUNDLED_CONSUMABLE_QUANTITY");
        const label = `${product.name} ${product.category}`.toLowerCase();
        const matchesRole = item.consumableRole === "syringe"
          ? label.includes("syringe")
          : item.consumableRole === "cannula"
            ? label.includes("cannula")
            : label.includes("water for injection") || /\bwfi\b/.test(label);
        if (!matchesRole) throw new ApiError(400, `The selected product is not a ${item.consumableRole.replaceAll("_", " ")}.`, "INVALID_BUNDLED_CONSUMABLE");
      }
      return { item, product };
    });
    const mainItems = itemProducts.filter(({ item }) => !item.consumableRole);
    if (new Set(mainItems.map(({ product }) => product.code)).size !== mainItems.length) {
      throw new ApiError(400, "Add each medicine once and update its quantity instead of creating duplicate lines.", "DUPLICATE_MEDICATION_LINE");
    }
    for (const { item, product } of mainItems) {
      if (product.form.toLowerCase() === "injection") {
        if (!item.dosesOrdered || !Number.isInteger(item.dosesOrdered) || item.dosesOrdered < 1) {
          throw new ApiError(400, "Injection prescriptions require a positive whole number of ordered doses.", "INVALID_DOSE_COUNT");
        }
        if (!["IM", "IV", "SC"].includes(item.route?.trim().toUpperCase() ?? "")) {
          throw new ApiError(400, "Select a valid injection route: IM, IV, or SC.", "INVALID_INJECTION_ROUTE");
        }
        const linked = itemProducts.filter(({ item: accessory }) => accessory.bundleForProductId === product.code);
        const roles = linked.map(({ item: accessory }) => accessory.consumableRole);
        if (roles.filter((role) => role === "syringe").length !== 1) {
          throw new ApiError(400, `A required syringe must be included for ${product.name}.`, "REQUIRED_SYRINGE_MISSING");
        }
        if (product.requiresWaterForInjection && roles.filter((role) => role === "water_for_injection").length !== 1) {
          throw new ApiError(400, `Water for Injection is required for ${product.name}.`, "REQUIRED_WATER_FOR_INJECTION_MISSING");
        }
        if (roles.filter((role) => role === "cannula").length > 1 || roles.filter((role) => role === "water_for_injection").length > 1 || roles.filter((role) => role === "syringe").length > 1) {
          throw new ApiError(400, "Each injection can have at most one bundled product of each consumable type.", "DUPLICATE_BUNDLED_CONSUMABLE");
        }
      } else if (item.dosesOrdered || item.bundleForProductId || item.consumableRole) {
        throw new ApiError(400, "Dose counts and bundled consumables are only valid for injection medicines.", "INVALID_INJECTION_DETAILS");
      }
    }
    for (const { item } of itemProducts.filter(({ item }) => item.consumableRole)) {
      const parentLine = mainItems.find(({ product }) => product.code === item.bundleForProductId);
      const parent = parentLine?.product;
      if (!parent || parent.form.toLowerCase() !== "injection") {
        throw new ApiError(400, "Bundled consumables must be linked to an injection in this order.", "INVALID_BUNDLE_PARENT");
      }
      if (item.consumableRole === "cannula" && parentLine.item.route?.trim().toUpperCase() !== "IV") {
        throw new ApiError(400, "Cannulas can only be bundled with an IV injection.", "INVALID_CANNULA_ROUTE");
      }
      if (item.consumableRole === "water_for_injection" && !parent.requiresWaterForInjection) {
        throw new ApiError(400, "Water for Injection can only be bundled when required by the medicine catalog.", "UNNECESSARY_WATER_FOR_INJECTION");
      }
    }
    const orderNumber = `RXO-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
    const paymentMode = effectiveVisitPaymentMode(visit);
    const order = await tx.medicationOrder.create({
      data: {
        orderNumber,
        patientId: visit.patientId,
        visitId: visit.id,
        visitPrescriptionId: prescription.id,
        createdById: actor.id,
        status: admission ? "authorized" : paymentMode === "cash" ? "awaiting_payment" : "awaiting_authorization",
        admissionId: admission?.id,
        patientPayConsentAt: visit.patientPayConsentAt,
        patientPayConsentById: visit.patientPayConsentById,
        patientPayConsentReason: visit.patientPayConsentReason,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    const orderedItemProducts = [...itemProducts].sort((a, b) => Number(Boolean(a.item.consumableRole)) - Number(Boolean(b.item.consumableRole)));
    const createdItems: Array<{ id: string; productCode: string }> = [];
    for (const { item, product } of orderedItemProducts) {
      const parent = item.bundleForProductId
        ? createdItems.find((created) => created.productCode === item.bundleForProductId)
        : undefined;
      const created = await tx.medicationOrderItem.create({
        data: {
          orderId: order.id,
          productId: product.id,
          nameSnapshot: product.name,
          dosage: item.dosage?.trim() || product.dosage,
          form: product.form,
          route: item.route?.trim().toUpperCase() ?? "",
          frequency: item.frequency?.trim() ?? "",
          duration: item.duration?.trim() ?? "",
          quantity: new Prisma.Decimal(item.quantity),
          dosesOrdered: product.form.toLowerCase() === "injection" && !item.consumableRole ? item.dosesOrdered ?? 0 : 0,
          unitPrice: product.price,
          notes: item.notes?.trim() ?? "",
          bundleRole: item.consumableRole,
          bundleForItemId: parent?.id,
          authorizationStatus: admission || paymentMode !== "hmo" ? "not_required" : "pending",
        },
      });
      createdItems.push({ id: created.id, productCode: product.code });
    }
    const orderItems = await tx.medicationOrderItem.findMany({ where: { orderId: order.id }, select: { id: true, productId: true, quantity: true } });
    await reserveMedicationOrder(
      tx,
      orderItems.map((item) => ({ id: item.id, productId: item.productId, quantity: item.quantity })),
    );

    const subtotal = money(itemProducts.reduce(
      (total, { item, product }) => total.add(product.price.mul(item.quantity)),
      new Prisma.Decimal(0),
    ));
    let billNumber: string | undefined;
    if (admission) {
      if (!admission.billId) throw new ApiError(409, "The admission does not have a linked bill.", "INPATIENT_BILL_NOT_FOUND");
      await tx.billItem.createMany({
        data: orderedItemProducts.map(({ item, product }, index) => ({
          billId: admission.billId!,
          description: `${product.code} - ${product.name}${item.dosage?.trim() ? ` ${item.dosage.trim()}` : ""}${item.consumableRole ? ` (${item.consumableRole.replaceAll("_", " ")})` : ""}`,
          quantity: new Prisma.Decimal(item.quantity),
          unitPrice: product.price,
          lineTotal: money(product.price.mul(item.quantity)),
          sourceDepartment: product.form.toLowerCase() === "injection" ? "injection_room" : "pharmacy",
          sourceId: createdItems[index].id,
        })),
      });
      await tx.bill.update({
        where: { id: admission.billId },
        data: { subtotal: { increment: subtotal }, total: { increment: subtotal } },
      });
    } else {
      billNumber = await nextBillNumber(tx);
      const bill = await tx.bill.create({
        data: {
          billNumber,
          patientId: visit.patientId,
          visitId: visit.id,
          sourceKey: `pharmacy:${order.id}`,
          type: "pharmacy",
          status: paymentMode === "cash" ? "pending" : "hmo_pending",
          patientPayConsentAt: visit.patientPayConsentAt,
          patientPayConsentById: visit.patientPayConsentById,
          patientPayConsentReason: visit.patientPayConsentReason,
          subtotal,
          total: subtotal,
          createdById: actor.id,
          items: {
            create: orderedItemProducts.map(({ item, product }, index) => ({
              description: `${product.code} - ${product.name}${item.dosage?.trim() ? ` ${item.dosage.trim()}` : ""}${item.consumableRole ? ` (${item.consumableRole.replaceAll("_", " ")})` : ""}`,
              quantity: new Prisma.Decimal(item.quantity),
              unitPrice: product.price,
              lineTotal: money(product.price.mul(item.quantity)),
              sourceDepartment: product.form.toLowerCase() === "injection" ? "injection_room" : "pharmacy",
              sourceId: createdItems[index].id,
            })),
          },
        },
      });
      await tx.medicationOrder.update({ where: { id: order.id }, data: { billId: bill.id } });
    }
    await writeAudit({
      actorId: actor.id,
      action: "pharmacy.order_created",
      entityType: "medication_order",
      entityId: order.id,
      metadata: { orderNumber, billNumber, visitNumber: visit.visitNumber, itemCount: orderItems.length },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  }, { maxWait: 10000, timeout: 20000 });
}

export async function listMedicationOrders(
  actor: AuthenticatedUser,
  status?: "awaiting_payment" | "awaiting_authorization" | "authorization_denied" | "authorized" | "in_progress" | "partially_fulfilled" | "completed",
) {
  const where: PrismaTypes.MedicationOrderWhereInput = {
    ...(actor.role === "nurse"
      ? {
          OR: [
            { admission: { is: { status: { in: ["admitted", "discharge_initiated"] } } } },
            {
              admissionId: null,
              items: { some: { product: { form: { equals: "injection", mode: "insensitive" } } } },
            },
          ],
          status: { in: ["authorized", "in_progress", "partially_fulfilled", "completed"] },
        }
      : {}),
    ...(actor.role === "pharmacist"
      ? {
          status: status === "authorization_denied"
            ? "authorization_denied"
            : { in: ["awaiting_payment", "authorized", "in_progress", "partially_fulfilled", "completed"] },
        }
      : {}),
    ...(actor.role === "hmo_desk"
      ? status === "authorization_denied"
        ? { items: { some: { authorizationStatus: "rejected", rejectionResolution: "unresolved" } } }
        : { status: "awaiting_authorization" }
      : {}),
    ...(!["nurse", "pharmacist", "hmo_desk"].includes(actor.role) && status ? { status } : {}),
  };
  const orders = await prisma.medicationOrder.findMany({
    where,
    include: medicationOrderInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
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
  input: {
    orderNumber: string;
    decision: "approve" | "reject";
    reason: string;
    itemIds: string[];
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    authorizationCode?: string;
    itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
  },
) {
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    if (!input.itemIds.length) throw new ApiError(400, "Select at least one pharmacy item.", "MEDICATION_ITEMS_REQUIRED");
    const selectedIds = new Set(input.itemIds);
    if (selectedIds.size !== input.itemIds.length) {
      throw new ApiError(400, "A pharmacy item can only be selected once.", "DUPLICATE_MEDICATION_ITEM");
    }
    const expandedIds = new Set(selectedIds);
    for (const item of order.items.filter((candidate) => selectedIds.has(candidate.id))) {
      if (item.bundleForItemId) expandedIds.add(item.bundleForItemId);
      if (item.form.toLowerCase() === "injection") {
        for (const bundled of order.items.filter((candidate) => candidate.bundleForItemId === item.id)) {
          expandedIds.add(bundled.id);
        }
      }
    }
    const selectedItems = order.items.filter((item) => expandedIds.has(item.id));
    if (selectedItems.length !== expandedIds.size) {
      throw new ApiError(400, "A selected pharmacy item does not belong to this order.", "INVALID_MEDICATION_ITEM");
    }
    const expectedStatus = input.decision === "approve" ? "approved" : "rejected";
    if (selectedItems.every((item) =>
      item.authorizationStatus === expectedStatus && item.authorizationReason === input.reason.trim(),
    )) {
      return orderDto(order);
    }
    if (order.status !== "awaiting_authorization" || selectedItems.some((item) =>
      item.authorizationStatus !== "pending" && !(item.authorizationStatus === "not_required" && order.status === "awaiting_authorization"),
    )) {
      throw new ApiError(409, "This pharmacy order is no longer awaiting HMO authorization.", "INVALID_ORDER_STATE");
    }
    let coverageAudit: Array<{
      itemId: string;
      previousHmoCoveredAmount: string;
      previousPatientShareAmount: string;
      hmoCoveredAmount: string;
      patientShareAmount: string;
    }> = [];
    if (input.decision === "approve" && order.billId) {
      const itemCoverageById = new Map((input.itemCoverage ?? []).map((item) => [item.itemId, item]));
      if (itemCoverageById.size !== (input.itemCoverage ?? []).length ||
        [...itemCoverageById.keys()].some((itemId) => !selectedIds.has(itemId))) {
        throw new ApiError(400, "Item coverage must reference selected pharmacy items exactly once.", "INVALID_ITEM_COVERAGE");
      }
      const bill = await tx.bill.findUnique({
        where: { id: order.billId },
        include: { items: { where: { status: "active" } } },
      });
      if (!bill) throw new ApiError(409, "The pharmacy bill could not be found.", "PHARMACY_BILL_NOT_FOUND");
      const selectedItemById = new Map(selectedItems.map((item) => [item.id, item]));
      const selectedBillItems = bill.items.filter((item) => item.sourceId && selectedItemById.has(item.sourceId));
      if (selectedBillItems.length !== selectedItemById.size) {
        throw new ApiError(409, "A pharmacy bill line could not be matched to its authorization item.", "PHARMACY_BILL_ITEM_MISMATCH");
      }
      const split = calculateHmoCoverage({
        mode: input.coverageMode ?? "full",
        percentage: input.percentage,
        fixedAmount: input.fixedAmount,
        note: input.reason,
        lines: selectedBillItems.map((line) => {
          const item = selectedItemById.get(line.sourceId!)!;
          const rootId = item.bundleForItemId ?? item.id;
          const itemCoverage = itemCoverageById.get(item.id) ?? itemCoverageById.get(rootId);
          return {
            id: line.id,
            amount: line.lineTotal,
            mode: itemCoverage?.mode ?? (input.coverageMode === "itemized" ? "full" : undefined),
            percentage: itemCoverage?.percentage,
            fixedAmount: itemCoverage?.fixedAmount,
            note: itemCoverage?.note ?? input.reason,
          };
        }),
      });
      if (input.decision === "approve" && split.hmoCoveredAmount.gt(0) && !input.authorizationCode?.trim()) {
        throw new ApiError(400, "An HMO authorization code is required for covered items.", "APPROVAL_CODE_REQUIRED");
      }
      coverageAudit = split.lines.map((line) => ({
        itemId: selectedBillItems.find((item) => item.id === line.id)?.sourceId ?? line.id,
        previousHmoCoveredAmount: selectedBillItems.find((item) => item.id === line.id)?.hmoCoveredAmount.toString() ?? "0",
        previousPatientShareAmount: selectedBillItems.find((item) => item.id === line.id)?.patientShareAmount.toString() ?? "0",
        hmoCoveredAmount: line.hmoCoveredAmount.toString(),
        patientShareAmount: line.patientShareAmount.toString(),
      }));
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
      if (split.hmoCoveredAmount.gt(0)) {
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            hmoAuthorizationCode: input.authorizationCode?.trim() || null,
            hmoDecisionNote: input.reason.trim(),
          },
        });
      }
    }
    await tx.medicationOrderItem.updateMany({
      where: { id: { in: selectedItems.map((item) => item.id) }, orderId: order.id, authorizationStatus: { in: ["pending", "not_required"] } },
      data: {
        authorizationStatus: expectedStatus,
        authorizationReason: input.reason.trim(),
      },
    });
    if (input.decision === "approve") {
      const injectionItems = selectedItems.filter((item) => item.form.toLowerCase() === "injection");
      for (const item of injectionItems) {
        const totalDoses = item.dosesOrdered || Math.max(1, Math.ceil(Number(item.quantity)));
        await tx.medicationOrderItem.update({
          where: { id: item.id },
          data: { dosesOrdered: totalDoses, dosesAuthorized: totalDoses },
        });
      }
    }
    if (input.decision === "reject") {
      await releaseReservations(tx, { medicationOrderItemIds: selectedItems.map((item) => item.id) });
      if (order.billId) {
        await tx.billItem.deleteMany({
          where: { billId: order.billId, sourceId: { in: selectedItems.map((item) => item.id) } },
        });
        const remainingBillItems = await tx.billItem.findMany({
          where: { billId: order.billId },
          select: { lineTotal: true },
        });
        const billTotal = money(remainingBillItems.reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)));
        await tx.bill.update({
          where: { id: order.billId },
          data: remainingBillItems.length
            ? { subtotal: billTotal, total: billTotal }
            : {
                status: "cancelled",
                subtotal: 0,
                total: 0,
                cancelledById: actor.id,
                cancelledAt: new Date(),
                cancellationReason: `All pharmacy items denied by HMO: ${input.reason.trim()}`,
                cancellationKey: `hmo-denial:${order.id}`,
              },
        });
      }
    }
    const [pendingCount, approvedCount, rejectedCount] = await Promise.all([
      tx.medicationOrderItem.count({ where: { orderId: order.id, authorizationStatus: "pending" } }),
      tx.medicationOrderItem.count({ where: { orderId: order.id, authorizationStatus: "approved" } }),
      tx.medicationOrderItem.count({ where: { orderId: order.id, authorizationStatus: "rejected" } }),
    ]);
    let status: "awaiting_authorization" | "awaiting_payment" | "authorized" | "authorization_denied" = pendingCount > 0
      ? "awaiting_authorization"
      : approvedCount > 0
        ? "authorized"
        : rejectedCount > 0
          ? "authorization_denied"
          : "awaiting_authorization";
    if (pendingCount === 0 && order.billId) {
      const bill = await tx.bill.findUnique({
        where: { id: order.billId },
        include: { items: { where: { status: "active" } } },
      });
      if (!bill) throw new ApiError(409, "The pharmacy bill could not be found.", "PHARMACY_BILL_NOT_FOUND");
      const activeBillItems = bill.items;
      for (const line of activeBillItems) {
        if (line.hmoCoverageMode === null) {
          await tx.billItem.update({
            where: { id: line.id },
            data: {
              hmoDecision: "approved",
              hmoCoverageMode: "full",
              hmoCoveredAmount: line.lineTotal,
              patientShareAmount: 0,
              hmoDecisionNote: input.reason.trim(),
            },
          });
        }
      }
      const refreshedLines = await tx.billItem.findMany({
        where: { billId: bill.id, status: "active" },
        select: { lineTotal: true, hmoCoveredAmount: true, hmoCoverageMode: true },
      });
      const total = money(refreshedLines.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0)));
      const hmoCoveredAmount = money(refreshedLines.reduce((sum, line) => sum.add(line.hmoCoveredAmount), new Prisma.Decimal(0)));
      const patientShareAmount = money(total.sub(hmoCoveredAmount));
      const appliedCoverageModes = new Set(refreshedLines.map((line) => line.hmoCoverageMode).filter(Boolean));
      const billCoverageMode = appliedCoverageModes.size === 1
        ? Array.from(appliedCoverageModes)[0]
        : "itemized";
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          subtotal: total,
          total,
          hmoCoverageMode: billCoverageMode ?? "itemized",
          hmoCoveredAmount,
          patientShareAmount,
          hmoAuthorizationCode: input.authorizationCode?.trim() || bill.hmoAuthorizationCode,
          hmoDecisionNote: input.reason.trim(),
          status: patientShareAmount.gt(0) ? "pending" : "billed",
        },
      });
      status = approvedCount > 0 ? "authorized" : "authorization_denied";
    }
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: {
        status,
        authorizedById: input.decision === "approve" ? actor.id : order.authorizedById,
        authorizationReason: input.decision === "approve" ? input.reason.trim() : order.authorizationReason,
        rejectionReason: input.decision === "reject" ? input.reason.trim() : order.rejectionReason,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: input.decision === "approve" ? "pharmacy.hmo_order_authorized" : "pharmacy.hmo_order_rejected",
      entityType: "medication_order",
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        itemIds: selectedItems.map((item) => item.id),
        reason: input.reason.trim(),
        coverageMode: input.coverageMode ?? "full",
        authorizationCode: input.authorizationCode?.trim() ?? null,
        items: coverageAudit,
      },
    }, tx);
    return orderDto(await tx.medicationOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: medicationOrderInclude,
    }));
  });
}

export async function resolveRejectedMedicationItems(
  actor: AuthenticatedUser,
  input: {
    orderNumber: string;
    itemIds: string[];
    resolution: "cancel" | "patient_pay";
    reason: string;
    patientConsent: boolean;
    idempotencyKey: string;
  },
) {
  if (!input.itemIds.length) throw new ApiError(400, "Select at least one denied pharmacy item.", "MEDICATION_ITEMS_REQUIRED");
  const reason = input.reason.trim();
  const signature = JSON.stringify({
    orderNumber: input.orderNumber,
    itemIds: [...input.itemIds].sort(),
    resolution: input.resolution,
    reason,
    patientConsent: input.patientConsent,
  });
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    if (!["super_admin", "manager", "hmo_desk", "pharmacist"].includes(actor.role)) {
      throw new ApiError(403, "You do not have permission to resolve denied pharmacy items.", "FORBIDDEN");
    }
    if (!reason) throw new ApiError(400, "A resolution reason is required.", "RESOLUTION_REASON_REQUIRED");
    if (input.resolution === "patient_pay" && (!input.patientConsent || order.patient.patientType !== "hmo")) {
      throw new ApiError(400, "Patient-pay conversion requires documented consent from an HMO patient.", "HMO_PATIENT_PAY_CONSENT_REQUIRED");
    }
    const selected = order.items.filter((item) => input.itemIds.includes(item.id));
    if (selected.length !== new Set(input.itemIds).size) {
      throw new ApiError(400, "A selected pharmacy item does not belong to this order.", "INVALID_MEDICATION_ITEM");
    }
    const affectedIds = new Set(input.itemIds);
    for (const item of selected) {
      if (item.bundleForItemId) affectedIds.add(item.bundleForItemId);
      if (item.form.toLowerCase() === "injection") {
        for (const bundled of order.items.filter((candidate) => candidate.bundleForItemId === item.id)) {
          affectedIds.add(bundled.id);
        }
      }
    }
    const affected = order.items.filter((item) => affectedIds.has(item.id));
    const conversion = input.resolution === "patient_pay";
    const expectedResolution: "converted_to_patient_pay" | "cancelled" = conversion ? "converted_to_patient_pay" : "cancelled";
    const retried = affected.every((item) =>
      item.authorizationStatus === "rejected" &&
      item.rejectionResolution === expectedResolution &&
      item.resolutionKey === input.idempotencyKey &&
      item.resolutionReason === reason,
    );
    if (retried) {
      if (conversion) {
        const converted = await tx.medicationOrder.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
          include: medicationOrderInclude,
        });
        if (!converted || converted.originalHmoOrderId !== order.id || converted.requestSignature !== signature) {
          throw new ApiError(409, "This patient-pay conversion key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
        }
        return { order: orderDto(order), patientPayOrder: orderDto(converted) };
      }
      return { order: orderDto(order), patientPayOrder: undefined };
    }
    if (affected.some((item) => item.authorizationStatus !== "rejected" || item.rejectionResolution !== "unresolved")) {
      throw new ApiError(409, "One or more selected pharmacy items are not unresolved HMO denials.", "MEDICATION_ITEMS_ALREADY_RESOLVED");
    }
    if (!["authorization_denied", "authorized"].includes(order.status)) {
      throw new ApiError(409, "This pharmacy order does not have a rejected HMO authorization.", "INVALID_ORDER_STATE");
    }
    const changed = await tx.medicationOrderItem.updateMany({
      where: {
        id: { in: affected.map((item) => item.id) },
        orderId: order.id,
        authorizationStatus: "rejected",
        rejectionResolution: "unresolved",
      },
      data: {
        rejectionResolution: expectedResolution,
        resolvedById: actor.id,
        resolvedAt: new Date(),
        resolutionKey: input.idempotencyKey,
        resolutionReason: reason,
      },
    });
    if (changed.count !== affected.length) {
      throw new ApiError(409, "One or more denied pharmacy items were resolved by another user.", "MEDICATION_ITEMS_ALREADY_RESOLVED");
    }

    let patientPayOrder: MedicationOrderRecord | null = null;
    if (conversion) {
      const orderNumber = `RXO-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
      const converted = await tx.medicationOrder.create({
        data: {
          orderNumber,
          patientId: order.patientId,
          visitId: order.visitId,
          createdById: actor.id,
          status: "awaiting_payment",
          patientPayConsentAt: new Date(),
          patientPayConsentById: actor.id,
          patientPayConsentReason: reason,
          originalHmoOrderId: order.id,
          idempotencyKey: input.idempotencyKey,
          requestSignature: signature,
        },
      });
      const itemIdMap = new Map<string, string>();
      for (const item of affected) {
        const createdItem = await tx.medicationOrderItem.create({
          data: {
            orderId: converted.id,
            productId: item.productId,
            nameSnapshot: item.nameSnapshot,
            dosage: item.dosage,
            form: item.form,
            route: item.route,
            frequency: item.frequency,
            duration: item.duration,
            quantity: item.quantity,
            dispensedQuantity: item.dispensedQuantity,
            dosesOrdered: item.dosesOrdered,
            dosesPaid: item.dosesPaid,
            dosesAuthorized: 0,
            dosesAdministered: item.dosesAdministered,
            bundleRole: item.bundleRole,
            bundleForItemId: item.bundleForItemId ? itemIdMap.get(item.bundleForItemId) : null,
            unitPrice: item.unitPrice,
            notes: item.notes,
            authorizationStatus: "not_required",
            originalHmoItemId: item.id,
          },
        });
        itemIdMap.set(item.id, createdItem.id);
      }
      const convertedItems = await tx.medicationOrderItem.findMany({
        where: { orderId: converted.id },
        select: { id: true, productId: true, quantity: true },
      });
      await reserveMedicationOrder(tx, convertedItems);
      const billNumber = await nextBillNumber(tx);
      const subtotal = money(affected.reduce(
        (sum, item) => sum.add(item.unitPrice.mul(item.quantity)),
        new Prisma.Decimal(0),
      ));
      const bill = await tx.bill.create({
        data: {
          billNumber,
          patientId: order.patientId,
          visitId: order.visitId,
          sourceKey: `pharmacy-patient-pay:${order.id}:${input.idempotencyKey}`,
          type: "pharmacy",
          status: "pending",
          patientPayConsentAt: converted.patientPayConsentAt,
          patientPayConsentById: actor.id,
          patientPayConsentReason: reason,
          subtotal,
          total: subtotal,
          createdById: actor.id,
          items: {
            create: affected.map((item) => ({
              description: `${item.product.code} - ${item.nameSnapshot}${item.dosage ? ` ${item.dosage}` : ""}${item.bundleRole ? ` (${item.bundleRole.replaceAll("_", " ")})` : ""}`,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              lineTotal: money(item.unitPrice.mul(item.quantity)),
              sourceDepartment: item.form.toLowerCase() === "injection" ? "injection_room" : "pharmacy",
              sourceId: itemIdMap.get(item.id)!,
            })),
          },
        },
      });
      patientPayOrder = await tx.medicationOrder.update({
        where: { id: converted.id },
        data: { billId: bill.id },
        include: medicationOrderInclude,
      });
    }

    await writeAudit({
      actorId: actor.id,
      action: conversion
        ? "hmo.denied_medication_items_converted_to_patient_pay"
        : "hmo.denied_medication_items_cancelled",
      entityType: "medication_order",
      entityId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        itemIds: affected.map((item) => item.id),
        patientPayOrderNumber: patientPayOrder?.orderNumber ?? null,
        reason,
        patientConsent: conversion,
      },
    }, tx);
    const [unresolvedRejectedItems, pendingAuthorizationItems, approvedItems] = await Promise.all([
      tx.medicationOrderItem.count({
        where: {
          orderId: order.id,
          authorizationStatus: "rejected",
          rejectionResolution: "unresolved",
        },
      }),
      tx.medicationOrderItem.count({ where: { orderId: order.id, authorizationStatus: "pending" } }),
      tx.medicationOrderItem.count({ where: { orderId: order.id, authorizationStatus: "approved" } }),
    ]);
    if (unresolvedRejectedItems === 0 && pendingAuthorizationItems === 0 && approvedItems === 0 && order.visitPrescriptionId) {
      await tx.visitPrescription.updateMany({
        where: { id: order.visitPrescriptionId, status: { in: ["active", "ongoing_treatment"] } },
        data: { status: "cancelled" },
      });
    }
    if (order.status !== "authorization_denied") {
      const currentItems = await tx.medicationOrderItem.findMany({
        where: { orderId: order.id },
        select: {
          quantity: true,
          dispensedQuantity: true,
          dosesOrdered: true,
          dosesAdministered: true,
          authorizationStatus: true,
          rejectionResolution: true,
        },
      });
      const allResolved = currentItems.every((item) =>
        item.authorizationStatus === "rejected"
          ? item.rejectionResolution !== "unresolved"
          : item.dispensedQuantity.gte(item.quantity) && (!item.dosesOrdered || item.dosesAdministered >= item.dosesOrdered),
      );
      if (allResolved) {
        await tx.medicationOrder.update({
          where: { id: order.id },
          data: { status: "completed", completedAt: new Date() },
        });
        if (order.visitPrescriptionId) {
          await tx.visitPrescription.updateMany({
            where: { id: order.visitPrescriptionId, status: { in: ["active", "ongoing_treatment"] } },
            data: { status: "completed" },
          });
        }
      }
    }
    if (!conversion || unresolvedRejectedItems === 0) {
      await completeVisitAfterPharmacyClearance(tx, order.visitId, actor.id);
    }
    return {
      order: orderDto(await tx.medicationOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: medicationOrderInclude,
      })),
      patientPayOrder: patientPayOrder ? orderDto(patientPayOrder) : undefined,
    };
  }, { maxWait: 10000, timeout: 20000 });
}

export async function startMedicationOrder(actor: AuthenticatedUser, orderNumber: string) {
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, orderNumber);
    const paymentMode = medicationPaymentMode(order);
    requireRoles(actor, order.items.some((item) => item.form.toLowerCase() === "injection")
      ? ["super_admin", "manager", "pharmacist", "nurse"]
      : ["super_admin", "manager", "pharmacist"]);
    if (order.status === "in_progress" || order.status === "partially_fulfilled") return orderDto(order);
    if (order.status !== "authorized") {
      throw new ApiError(409, "The order must be paid or HMO-authorized before preparation.", "ORDER_NOT_AUTHORIZED");
    }
    const hasReleasedInjectionDose = order.items.some((item) =>
      item.form.toLowerCase() === "injection" && (
        item.dosesPaid + item.dosesAuthorized > item.dosesAdministered ||
        (paymentMode === "cash" && order.bill?.status === "paid" && item.dosesOrdered === 0)
      ),
    );
    if (!order.bill || (paymentMode === "cash" && order.bill.status !== "paid" && !hasReleasedInjectionDose)) {
      throw new ApiError(409, "The pharmacy bill must be paid before preparation, or at least one injection dose must be paid.", "BILL_NOT_PAID");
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
    doses?: number;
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
    doses: input.doses ?? 0,
    dose: input.dose?.trim() ?? "",
    route: input.route?.trim() ?? "",
    site: input.site?.trim() ?? "",
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const order = await lockMedicationOrder(tx, input.orderNumber);
    const paymentMode = medicationPaymentMode(order);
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
    if (item.authorizationStatus === "rejected" || (medicationPaymentMode(order) === "hmo" && item.authorizationStatus !== "approved")) {
      throw new ApiError(409, "This item is not approved for HMO fulfillment.", "ITEM_NOT_AUTHORIZED");
    }
    if (paymentMode === "hmo" && order.billId) {
      const bill = await tx.bill.findUnique({
        where: { id: order.billId },
        include: { items: { where: { status: "active" } }, payments: { select: { amount: true } } },
      });
      const line = bill?.items.find((billItem) => billItem.sourceId === item.id);
      const paid = bill?.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)) ?? new Prisma.Decimal(0);
      if (bill?.hmoCoverageMode && !line) throw new ApiError(409, "The HMO coverage line for this pharmacy item could not be found.", "PHARMACY_BILL_ITEM_MISMATCH");
      if (bill?.hmoCoverageMode && line?.patientShareAmount.gt(0) && paid.lt(bill.patientShareAmount)) {
        throw new ApiError(409, "Clear the patient co-pay at Cash Point before fulfilling this item.", "HMO_PATIENT_BALANCE_DUE");
      }
    }
    const isInjection = item.form.toLowerCase() === "injection";
    requireRoles(actor, isInjection ? ["super_admin", "manager", "nurse"] : ["super_admin", "manager", "pharmacist"]);
    if (isInjection && (!input.dose?.trim() || !input.route?.trim() || !input.site?.trim() || !input.notes?.trim())) {
      throw new ApiError(400, "Injection administration requires dose, route, site, and notes.", "ADMINISTRATION_DETAILS_REQUIRED");
    }
    const doses = isInjection ? input.doses ?? 1 : 0;
    const totalDoses = item.dosesOrdered || Math.max(1, Math.ceil(Number(item.quantity)));
    const releasedDoses = item.dosesPaid + item.dosesAuthorized || (
      isInjection && item.dosesOrdered === 0 && (order.bill?.status === "paid" || paymentMode === "hmo")
        ? totalDoses
        : 0
    );
    if (isInjection && (!Number.isInteger(doses) || doses < 1 || doses > releasedDoses - item.dosesAdministered)) {
      throw new ApiError(409, "Only paid or HMO-authorized, unadministered doses can be administered.", "DOSE_NOT_RELEASED");
    }
    if (!isInjection && paymentMode === "cash" && order.bill?.status !== "paid") {
      throw new ApiError(409, "Take-home medicines cannot be dispensed until the full pharmacy bill is paid.", "BILL_NOT_PAID");
    }
    const outstandingDoses = totalDoses - item.dosesAdministered;
    const outstandingQuantity = item.quantity.sub(item.dispensedQuantity);
    const quantity = isInjection
      ? doses === outstandingDoses
        ? outstandingQuantity
        : outstandingQuantity.div(outstandingDoses).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP)
      : new Prisma.Decimal(input.quantity);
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
    const bundledItems = isInjection
      ? order.items.filter((candidate) =>
          candidate.bundleForItemId === item.id &&
          !(candidate.bundleRole === "cannula" && candidate.dispensedQuantity.gte(candidate.quantity)),
        )
      : [];
    for (const bundledItem of bundledItems) {
      const bundledOutstanding = bundledItem.quantity.sub(bundledItem.dispensedQuantity);
      const bundledQuantity = bundledItem.bundleRole === "cannula" || doses === outstandingDoses
        ? bundledOutstanding
        : bundledOutstanding.div(outstandingDoses).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
      const bundledKey = `${input.idempotencyKey}:bundle:${bundledItem.id}`;
      await consumeMedicationReservations(tx, {
        itemId: bundledItem.id,
        productId: bundledItem.productId,
        quantity: bundledQuantity,
        type: "administer",
        actorId: actor.id,
        orderNumber: order.orderNumber,
        idempotencyKey: bundledKey,
      });
      await tx.medicationFulfillment.create({
        data: {
          itemId: bundledItem.id,
          actorId: actor.id,
          type: "administer",
          quantity: bundledQuantity,
          dose: input.dose?.trim() ?? "",
          route: input.route?.trim() || item.route,
          site: input.site?.trim() ?? "",
          notes: input.notes?.trim() ?? "",
          idempotencyKey: bundledKey,
          requestSignature: JSON.stringify({ rootItemId: item.id, doses, signature }),
        },
      });
      await tx.medicationOrderItem.update({
        where: { id: bundledItem.id },
        data: { dispensedQuantity: { increment: bundledQuantity } },
      });
    }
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
      data: {
        dispensedQuantity: { increment: quantity },
        ...(isInjection ? {
          ...(item.dosesOrdered === 0 ? { dosesOrdered: totalDoses } : {}),
          dosesAdministered: { increment: doses },
        } : {}),
      },
    });
    if (isInjection && item.dosesOrdered === 0 && paymentMode === "cash") {
      await tx.medicationOrderItem.update({ where: { id: item.id }, data: { dosesPaid: totalDoses } });
    }
    const refreshedItems = await tx.medicationOrderItem.findMany({
      where: { orderId: order.id },
      select: {
        quantity: true,
        dispensedQuantity: true,
        dosesOrdered: true,
        dosesAdministered: true,
        authorizationStatus: true,
        rejectionResolution: true,
      },
    });
    const allFulfilled = refreshedItems.every((row) =>
      row.authorizationStatus === "rejected"
        ? row.rejectionResolution !== "unresolved"
        : row.dispensedQuantity.gte(row.quantity) && (!row.dosesOrdered || row.dosesAdministered >= row.dosesOrdered),
    );
    const anyFulfilled = refreshedItems.some((row) => row.dispensedQuantity.gt(0));
    const status = allFulfilled ? "completed" : anyFulfilled ? "partially_fulfilled" : "in_progress";
    await tx.medicationOrder.update({
      where: { id: order.id },
      data: { status, completedAt: allFulfilled ? new Date() : null },
    });
    const multiDayInjection = isInjection && totalDoses > 1 && item.dosesAdministered + doses < totalDoses;
    if (multiDayInjection) {
      await tx.visit.updateMany({
        where: { id: order.visitId, status: { in: ["in_progress", "ongoing_treatment"] } },
        data: { status: "ongoing_treatment" },
      });
      await tx.visitPrescription.updateMany({ where: { id: order.visitPrescriptionId ?? "", status: "active" }, data: { status: "ongoing_treatment" } });
    }
    if (allFulfilled) {
      await tx.visitPrescription.updateMany({ where: { id: order.visitPrescriptionId ?? "" }, data: { status: "completed" } });
      await completeVisitAfterPharmacyClearance(tx, order.visitId, actor.id);
    }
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
    if (order.bill?.status === "pending" && order.items.some((item) => item.dosesPaid > 0)) {
      throw new ApiError(409, "An order with paid injection doses cannot be cancelled while a balance remains.", "ORDER_HAS_PARTIAL_DOSE_PAYMENT");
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
        requiresWaterForInjection?: boolean;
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
        requiresWaterForInjection: input.requiresWaterForInjection,
      };
      if (!data.name || data.price.lt(0)) throw new ApiError(400, "Provide a product name and non-negative price.", "INVALID_PRODUCT");
      if (input.type === "vaccine" && (!data.totalRequiredDoses || data.totalRequiredDoses < 1)) {
        throw new ApiError(400, "Vaccines need at least one required dose.", "INVALID_VACCINE_SCHEDULE");
      }
      if (input.requiresWaterForInjection && (input.type !== "medicine" || data.form.toLowerCase() !== "injection")) {
        throw new ApiError(400, "Water for Injection can only be required by injection medicines.", "INVALID_RECONSTITUTION_PRODUCT");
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
