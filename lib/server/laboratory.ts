import "server-only";

import { randomBytes } from "node:crypto";
import { Prisma } from "@/lib/generated/prisma/client";
import type { LabRequestStatus } from "@/lib/generated/prisma/client";
import type { Prisma as PrismaTypes } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { ApiError } from "@/lib/server/api";
import { hospitalLocalDate, parseHospitalDateTime } from "@/lib/server/appointments";
import { calculateHmoCoverage, nextBillNumber, money } from "@/lib/server/billing";
import { writeAudit } from "@/lib/server/audit";
import type { AuthenticatedUser } from "@/lib/server/auth";
import { canonicalLabResult, getLabResultOptions, isLabResultAbnormal } from "@/lib/lab-result-options";
import { prisma } from "@/lib/server/prisma";
import { effectiveVisitPaymentMode } from "@/lib/server/visit-payment";
import { completeVisitAfterPharmacyClearance } from "@/lib/server/visit-workflow";

type DbWriter = PrismaTypes.TransactionClient;

export const labTestInclude = {
  parameters: { orderBy: [{ sortOrder: "asc" as const }, { name: "asc" as const }] },
} satisfies PrismaTypes.LabTestInclude;

export const labRequestInclude = {
  patient: {
    select: {
      patientNumber: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      gender: true,
      phone: true,
      patientType: true,
      hmoProvider: { select: { name: true } },
      hmoProviderLabel: true,
    },
  },
  visit: {
    select: {
      visitNumber: true,
      routingTarget: true,
      doctor: { select: { staffCode: true, name: true } },
    },
  },
  admission: { select: { admissionNumber: true, bed: { select: { bedNumber: true, ward: { select: { name: true } } } } } },
  originalHmoRequest: { select: { requestNumber: true } },
  requestedBy: { select: { staffCode: true, name: true } },
  patientPayConsentBy: { select: { staffCode: true, name: true } },
  completedBy: { select: { staffCode: true, name: true } },
  bill: {
    select: {
      billNumber: true,
      status: true,
      total: true,
      hmoCoverageMode: true,
      patientShareAmount: true,
      items: { select: { sourceId: true, patientShareAmount: true } },
      payments: { select: { amount: true } },
    },
  },
  items: {
    orderBy: { createdAt: "asc" as const },
    include: {
      labTest: { include: labTestInclude },
      authorizationBy: { select: { staffCode: true, name: true } },
      resolvedBy: { select: { staffCode: true, name: true } },
      patientPayConsentBy: { select: { staffCode: true, name: true } },
      result: {
        include: {
          enteredBy: { select: { staffCode: true, name: true } },
          amendments: {
            where: { parameterId: null },
            orderBy: { createdAt: "asc" as const },
            include: { amendedBy: { select: { staffCode: true, name: true } } },
          },
          parameters: {
            orderBy: { sortOrder: "asc" as const },
            include: {
              amendments: {
                orderBy: { createdAt: "asc" as const },
                include: { amendedBy: { select: { staffCode: true, name: true } } },
              },
            },
          },
        },
      },
    },
  },
} satisfies PrismaTypes.LabRequestInclude;

const listLabRequestsQuerySchema = z.object({
  scope: z.enum(["today", "history"]).default("history"),
  status: z.enum([
    "all",
    "paid_ready",
    "awaiting_payment",
    "hmo_pending",
    "awaiting_authorization",
    "authorization_denied",
    "authorized",
    "in_progress",
    "completed",
    "cancelled",
  ]).default("all"),
  payer: z.enum(["all", "cash", "hmo"]).default("all"),
  search: z.string().trim().max(120).optional().transform((value) =>
    value && value.length >= 3 ? value : undefined,
  ),
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(5),
}).superRefine((query, context) => {
  if (query.dateFrom && query.dateTo && query.dateFrom > query.dateTo) {
    context.addIssue({
      code: "custom",
      path: ["dateTo"],
      message: "To Date must be on or after From Date.",
    });
  }
});

export type LabRequestsQuery = z.infer<typeof listLabRequestsQuerySchema>;

export function parseLabRequestsQuery(params: URLSearchParams) {
  return listLabRequestsQuerySchema.parse(Object.fromEntries(params.entries()));
}

type LabTestRecord = PrismaTypes.LabTestGetPayload<{ include: typeof labTestInclude }>;
type LabRequestRecord = PrismaTypes.LabRequestGetPayload<{ include: typeof labRequestInclude }>;
type ParameterSnapshot = {
  name: string;
  normalRange: string;
  unit: string | null;
  category: string;
  sortOrder: number;
};

async function lockLabRequest(tx: DbWriter, requestNumber: string) {
  const initial = await tx.labRequest.findUnique({
    where: { requestNumber },
    select: { id: true },
  });
  if (!initial) throw new ApiError(404, "Laboratory request not found.", "LAB_REQUEST_NOT_FOUND");
  await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "id" = ${initial.id} FOR UPDATE`;
  return tx.labRequest.findUniqueOrThrow({
    where: { id: initial.id },
    include: labRequestInclude,
  });
}

function itemParameters(item: LabRequestRecord["items"][number]): ParameterSnapshot[] {
  const saved = item.parametersSnapshot;
  if (!Array.isArray(saved)) throw new ApiError(500, "Laboratory parameter snapshot is invalid.", "INVALID_LAB_SNAPSHOT");
  if (saved.length === 0 && item.labTest.parameters.length > 0) {
    return item.labTest.parameters.map((parameter, sortOrder) => ({
      name: parameter.name,
      normalRange: parameter.normalRange,
      unit: parameter.unit,
      category: parameter.category || item.labTest.category,
      sortOrder,
    }));
  }
  return saved.map((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      Array.isArray(entry) ||
      typeof entry.name !== "string" ||
      typeof entry.normalRange !== "string" ||
      !(typeof entry.unit === "string" || entry.unit === null) ||
      typeof entry.category !== "string" ||
      typeof entry.sortOrder !== "number"
    ) {
      throw new ApiError(500, "Laboratory parameter snapshot is invalid.", "INVALID_LAB_SNAPSHOT");
    }
    return {
      name: entry.name,
      normalRange: entry.normalRange,
      unit: entry.unit,
      category: entry.category,
      sortOrder: entry.sortOrder,
    };
  });
}

export function toLabTestDto(test: LabTestRecord) {
  return {
    id: test.testCode,
    name: test.name,
    description: test.description,
    category: test.category,
    price: Number(test.price),
    active: test.active,
    ranges: test.parameters.map((parameter) => ({
      name: parameter.name,
      normalRange: parameter.normalRange,
      unit: parameter.unit ?? undefined,
      category: parameter.category || test.category,
    })),
    normalRange: test.parameters.length === 1 ? test.parameters[0].normalRange : undefined,
    unit: test.parameters.length === 1 ? test.parameters[0].unit ?? undefined : undefined,
  };
}

function effectiveValue(original: string, amendments: { correctedValue: string }[]) {
  return amendments.length ? amendments[amendments.length - 1].correctedValue : original;
}

function validateLabResultValue(value: string, options: readonly string[] | undefined, label: string) {
  const trimmedValue = value.trim();
  if (!options) return trimmedValue;
  const canonicalValue = canonicalLabResult(trimmedValue, options);
  if (!canonicalValue) {
    throw new ApiError(400, `Result for ${label} must be one of: ${options.join(", ")}.`, "INVALID_LAB_RESULT_OPTION");
  }
  return canonicalValue;
}

export function toLabRequestDto(request: LabRequestRecord) {
  return {
    id: request.requestNumber,
    patientId: request.patient.patientNumber,
    patientName: `${request.patient.firstName} ${request.patient.lastName}`.trim(),
    patientDob: request.patient.dateOfBirth.toISOString().slice(0, 10),
    patientGender: request.patient.gender,
    patientPhone: request.patient.phone,
    patientType: request.patient.patientType,
    hmoProvider: request.patient.hmoProvider?.name ?? request.patient.hmoProviderLabel ?? undefined,
    visitId: request.visit?.visitNumber,
    routingTarget: request.visit?.routingTarget,
    admissionNumber: request.admission?.admissionNumber,
    admissionWard: request.admission?.bed.ward.name,
    admissionBed: request.admission?.bed.bedNumber,
    originalHmoRequestId: request.originalHmoRequest?.requestNumber,
    doctorId: request.visit?.doctor?.staffCode ?? null,
    doctorName: request.visit?.doctor?.name ?? "",
    requestedBy: request.requestedBy.name,
    date: request.createdAt.toISOString().slice(0, 10),
    createdAt: request.createdAt.toISOString(),
    status: request.status,
    patientPayConsent: request.patientPayConsentAt
      ? {
          recordedAt: request.patientPayConsentAt.toISOString(),
          recordedBy: request.patientPayConsentBy?.name ?? "",
          reason: request.patientPayConsentReason ?? "",
        }
      : undefined,
    billId: request.bill?.billNumber,
    billStatus: request.bill?.status,
    billTotal: request.bill ? Number(request.bill.total) : undefined,
    notes: request.notes,
    results: request.resultsNotes,
    startedAt: request.startedAt?.toISOString(),
    completedAt: request.completedAt?.toISOString(),
    completedBy: request.completedBy?.name,
    claimHandoffAt: request.claimHandoffAt?.toISOString(),
    tests: request.items.map((item) => ({
      id: item.id,
      testId: item.labTest.testCode,
      name: item.nameSnapshot,
      price: Number(item.priceSnapshot),
      category: item.labTest.category,
      ranges: itemParameters(item).map((parameter) => ({
        name: parameter.name,
        normalRange: parameter.normalRange,
        unit: parameter.unit ?? undefined,
        category: parameter.category || item.labTest.category,
      })),
      authorizationStatus: item.authorizationStatus,
      authorizationReason: item.authorizationReason ?? undefined,
      authorizedBy: item.authorizationBy?.name,
      authorizedAt: item.authorizedAt?.toISOString(),
      rejectionResolution: item.rejectionResolution,
      resolutionReason: item.resolutionReason ?? undefined,
      resolvedBy: item.resolvedBy?.name,
      resolvedAt: item.resolvedAt?.toISOString(),
      patientPayConsent: item.patientPayConsentAt
        ? {
            recordedAt: item.patientPayConsentAt.toISOString(),
            recordedBy: item.patientPayConsentBy?.name ?? "",
            reason: item.patientPayConsentReason ?? "",
          }
        : undefined,
      result: item.result
        ? effectiveValue(
            item.result.value,
            item.result.amendments.map((amendment) => ({ correctedValue: amendment.correctedValue })),
          )
        : undefined,
      resultNotes: item.result?.notes,
      resultEnteredBy: item.result?.enteredBy.name,
      resultFinalizedAt: item.result?.finalizedAt.toISOString(),
      amendments: item.result?.amendments.map((amendment) => ({
        id: amendment.id,
        previousValue: amendment.previousValue,
        correctedValue: amendment.correctedValue,
        reason: amendment.reason,
        amendedBy: amendment.amendedBy.name,
        createdAt: amendment.createdAt.toISOString(),
      })) ?? [],
      parameterResults: item.result?.parameters.map((parameter) => ({
        id: parameter.id,
        name: parameter.name,
        result: effectiveValue(
          parameter.value,
          parameter.amendments.map((amendment) => ({ correctedValue: amendment.correctedValue })),
        ),
        normalRange: parameter.normalRange,
        unit: parameter.unit ?? undefined,
        category: parameter.category,
        isAbnormal: isLabResultAbnormal(
          effectiveValue(
            parameter.value,
            parameter.amendments.map((amendment) => ({ correctedValue: amendment.correctedValue })),
          ),
          parameter.normalRange,
        ),
        amendments: parameter.amendments.map((amendment) => ({
          id: amendment.id,
          previousValue: amendment.previousValue,
          correctedValue: amendment.correctedValue,
          reason: amendment.reason,
          amendedBy: amendment.amendedBy.name,
          createdAt: amendment.createdAt.toISOString(),
        })),
      })) ?? [],
    })),
  };
}

export function newLabRequestNumber() {
  return `L-${randomBytes(5).toString("hex").toUpperCase()}`;
}

export async function listLabCatalog() {
  const tests = await prisma.labTest.findMany({
    include: labTestInclude,
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
  return tests.map(toLabTestDto);
}

export async function saveLabCatalogTest(
  actor: AuthenticatedUser,
  input: {
    testCode?: string;
    name: string;
    description: string;
    category: string;
    price: number;
    active: boolean;
    ranges: { name: string; normalRange: string; unit?: string | null; category: string }[];
  },
) {
  const saved = await prisma.$transaction(async (tx) => {
    const data = {
      name: input.name.trim(),
      description: input.description.trim(),
      category: input.category.trim(),
      price: money(input.price),
      active: input.active,
    };
    const test = input.testCode
      ? await tx.labTest.update({
          where: { testCode: input.testCode },
          data: {
            ...data,
            parameters: {
              deleteMany: {},
              create: input.ranges.map((parameter, sortOrder) => ({
                name: parameter.name.trim(),
                normalRange: parameter.normalRange.trim(),
                unit: parameter.unit?.trim() || null,
                category: parameter.category.trim() || input.category.trim(),
                sortOrder,
              })),
            },
          },
          include: labTestInclude,
        })
      : await tx.labTest.create({
          data: {
            testCode: `LAB-${randomBytes(6).toString("hex").toUpperCase()}`,
            ...data,
            parameters: {
              create: input.ranges.map((parameter, sortOrder) => ({
                name: parameter.name.trim(),
                normalRange: parameter.normalRange.trim(),
                unit: parameter.unit?.trim() || null,
                category: parameter.category.trim() || input.category.trim(),
                sortOrder,
              })),
            },
          },
          include: labTestInclude,
        });
    await writeAudit({
      actorId: actor.id,
      action: input.testCode ? "laboratory.catalog_test_updated" : "laboratory.catalog_test_created",
      entityType: "lab_test",
      entityId: test.id,
      metadata: {
        testCode: test.testCode,
        name: test.name,
        active: test.active,
        price: Number(test.price),
      },
    }, tx);
    return test;
  });
  return toLabTestDto(saved);
}

export async function listLabRequests(
  actor: AuthenticatedUser,
  input: LabRequestsQuery,
) {
  const conditions: PrismaTypes.LabRequestWhereInput[] = [];
  let dateFrom: Date | undefined;
  let dateTo: Date | undefined;
  const settings = await prisma.hospitalSettings.findUnique({
    where: { id: "default" },
    select: { timezone: true },
  });
  const timezone = settings?.timezone || "Africa/Lagos";
  if (input.scope === "today") {
    const today = hospitalLocalDate(new Date(), timezone);
    const nextDay = new Date(`${today}T12:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    dateFrom = parseHospitalDateTime(today, "12:00 AM", timezone);
    dateTo = parseHospitalDateTime(nextDay.toISOString().slice(0, 10), "12:00 AM", timezone);
  } else {
    dateFrom = input.dateFrom
      ? parseHospitalDateTime(input.dateFrom, "12:00 AM", timezone)
      : undefined;
    if (input.dateTo) {
      const nextDay = new Date(`${input.dateTo}T12:00:00.000Z`);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      dateTo = parseHospitalDateTime(nextDay.toISOString().slice(0, 10), "12:00 AM", timezone);
    }
  }
  if (dateFrom || dateTo) {
    const dateRange = {
      ...(dateFrom ? { gte: dateFrom } : {}),
      ...(dateTo ? { lt: dateTo } : {}),
    };
    conditions.push(input.scope === "today"
      ? {
          OR: [
            { createdAt: dateRange },
            { completedAt: dateRange },
          ],
        }
      : { createdAt: dateRange });
  }
  if (actor.role === "doctor") conditions.push({ visit: { doctorId: actor.id } });
  if (actor.role === "hmo_desk") conditions.push({ status: "awaiting_authorization" });
  if (input.payer !== "all") conditions.push({ patient: { patientType: input.payer } });
  if (input.search) {
    conditions.push({
      OR: [
        { requestNumber: { contains: input.search, mode: "insensitive" } },
        { patient: { patientNumber: { contains: input.search, mode: "insensitive" } } },
        { patient: { firstName: { contains: input.search, mode: "insensitive" } } },
        { patient: { lastName: { contains: input.search, mode: "insensitive" } } },
        { items: { some: { nameSnapshot: { contains: input.search, mode: "insensitive" } } } },
      ],
    });
  }
  const baseWhere: PrismaTypes.LabRequestWhereInput = { AND: conditions };
  const statuses: LabRequestStatus[] = input.status === "all"
    ? []
    : input.status === "paid_ready" || input.status === "authorized"
      ? ["authorized"]
      : input.status === "awaiting_payment" || input.status === "hmo_pending"
        ? ["awaiting_payment", "awaiting_authorization"]
        : [input.status as LabRequestStatus];
  const where: PrismaTypes.LabRequestWhereInput = statuses.length
    ? { AND: [baseWhere, { status: { in: statuses } }] }
    : baseWhere;
  const [groupedCounts, total] = await Promise.all([
    prisma.labRequest.groupBy({
      by: ["status"],
      where: baseWhere,
      _count: { _all: true },
    }),
    prisma.labRequest.count({ where }),
  ]);
  const requests = await prisma.labRequest.findMany({
    where,
    include: labRequestInclude,
    orderBy: [{ createdAt: "desc" }, { requestNumber: "desc" }],
    ...(input.scope === "history"
      ? { skip: (input.page - 1) * input.pageSize, take: input.pageSize }
      : {}),
  });
  const countsByStatus = new Map(
    groupedCounts.map((group) => [group.status, group._count._all]),
  );
  const counts = {
    all: groupedCounts.reduce((sum, group) => sum + group._count._all, 0),
    paid_ready: countsByStatus.get("authorized") ?? 0,
    in_progress: countsByStatus.get("in_progress") ?? 0,
    awaiting_payment:
      (countsByStatus.get("awaiting_payment") ?? 0) +
      (countsByStatus.get("awaiting_authorization") ?? 0),
    completed: countsByStatus.get("completed") ?? 0,
    cancelled: countsByStatus.get("cancelled") ?? 0,
  };
  return {
    requests: requests.map(toLabRequestDto),
    page: input.scope === "today" ? 1 : input.page,
    pageSize: input.scope === "today" ? total : input.pageSize,
    total,
    counts,
  };
}

export async function createLabRequest(
  actor: AuthenticatedUser,
  input: {
    patientNumber: string;
    visitNumber?: string;
    admissionNumber?: string;
    testIds: string[];
    notes?: string;
    idempotencyKey: string;
  },
) {
  const request = await prisma.$transaction((tx) =>
    createLabRequestInTransaction(tx, { ...input, actorId: actor.id }),
  );
  return toLabRequestDto(request);
}

export async function authorizeLabRequest(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    decision: "approve" | "reject";
    reason: string;
    itemIds: string[];
    idempotencyKey: string;
    coverageMode?: "full" | "percentage" | "fixed" | "itemized";
    percentage?: number;
    fixedAmount?: number;
    authorizationCode?: string;
    itemCoverage?: Array<{ itemId: string; mode: "full" | "percentage" | "fixed" | "excluded"; percentage?: number; fixedAmount?: number; note?: string }>;
  },
) {
  if (!input.itemIds.length) throw new ApiError(400, "Select at least one test to review.", "LAB_ITEMS_REQUIRED");
  const signature = JSON.stringify({
    requestNumber: input.requestNumber,
    decision: input.decision,
    reason: input.reason.trim(),
    itemIds: [...input.itemIds].sort(),
    coverageMode: input.coverageMode ?? "full",
    percentage: input.percentage ?? null,
    fixedAmount: input.fixedAmount ?? null,
    authorizationCode: input.authorizationCode?.trim() ?? "",
    itemCoverage: input.itemCoverage ?? [],
  });
  const requestId = await prisma.$transaction(async (tx) => {
    const initial = await tx.labRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Laboratory request not found.", "LAB_REQUEST_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "id" = ${initial.id} FOR UPDATE`;
    const request = await tx.labRequest.findUniqueOrThrow({
      where: { id: initial.id },
      select: {
        id: true,
        requestNumber: true,
        status: true,
        visitId: true,
        billId: true,
        items: {
          select: {
            id: true,
            priceSnapshot: true,
            authorizationStatus: true,
            authorizationDecisionKey: true,
            authorizationDecisionSignature: true,
          },
        },
      },
    });
    const selected = request.items.filter((item) => input.itemIds.includes(item.id));
    if (selected.length !== new Set(input.itemIds).size) {
      throw new ApiError(400, "A selected test does not belong to this laboratory request.", "INVALID_LAB_ITEM");
    }
    if (selected.every((item) =>
      item.authorizationDecisionKey === input.idempotencyKey &&
      item.authorizationDecisionSignature === signature &&
      item.authorizationStatus === (input.decision === "approve" ? "approved" : "rejected"),
    )) {
      return request.id;
    }
    if (selected.some((item) => item.authorizationDecisionKey === input.idempotencyKey)) {
      throw new ApiError(409, "This authorization key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    if (request.status !== "awaiting_authorization") {
      throw new ApiError(409, "This laboratory request is not awaiting authorization.", "INVALID_LAB_STATE");
    }
    if (selected.some((item) => item.authorizationStatus !== "pending")) {
      throw new ApiError(409, "One or more selected tests are no longer awaiting authorization.", "LAB_ITEMS_ALREADY_REVIEWED");
    }
    const coverageByItemId = new Map<string, ReturnType<typeof calculateHmoCoverage>["lines"][number]>();
    const coverageAudit: Array<{
      itemId: string;
      previousHmoCoveredAmount: string;
      previousPatientShareAmount: string;
      hmoCoveredAmount: string;
      patientShareAmount: string;
    }> = [];
    if (input.decision === "approve") {
      const itemCoverageById = new Map((input.itemCoverage ?? []).map((item) => [item.itemId, item]));
      if (itemCoverageById.size !== (input.itemCoverage ?? []).length ||
        [...itemCoverageById.keys()].some((itemId) => !input.itemIds.includes(itemId))) {
        throw new ApiError(400, "Item coverage must reference selected tests exactly once.", "INVALID_ITEM_COVERAGE");
      }
      const split = calculateHmoCoverage({
        mode: input.coverageMode ?? "full",
        percentage: input.percentage,
        fixedAmount: input.fixedAmount,
        note: input.reason,
        lines: selected.map((item) => {
          const itemCoverage = itemCoverageById.get(item.id);
          return {
            id: item.id,
            amount: item.priceSnapshot,
            mode: itemCoverage?.mode,
            percentage: itemCoverage?.percentage,
            fixedAmount: itemCoverage?.fixedAmount,
            note: itemCoverage?.note,
          };
        }),
      });
      if (split.hmoCoveredAmount.gt(0) && !input.authorizationCode?.trim()) {
        throw new ApiError(400, "An HMO authorization code is required for covered tests.", "APPROVAL_CODE_REQUIRED");
      }
      for (const line of split.lines) coverageByItemId.set(line.id, line);
      if (request.billId) {
        for (const line of split.lines) {
          const previous = request.billId
            ? await tx.billItem.findFirst({
                where: { billId: request.billId, sourceId: line.id, status: "active" },
                select: { hmoCoveredAmount: true, patientShareAmount: true },
              })
            : null;
          const updated = await tx.billItem.updateMany({
            where: { billId: request.billId, sourceId: line.id, status: "active" },
            data: {
              hmoDecision: line.decision,
              hmoCoverageMode: line.coverageMode,
              hmoCoveragePercent: line.coveragePercent,
              hmoCoveredAmount: line.hmoCoveredAmount,
              patientShareAmount: line.patientShareAmount,
              hmoDecisionNote: line.decisionNote,
            },
          });
          if (updated.count !== 1) throw new ApiError(409, "A laboratory bill line could not be matched to its authorization item.", "LAB_BILL_ITEM_MISMATCH");
          coverageAudit.push({
            itemId: line.id,
            previousHmoCoveredAmount: previous?.hmoCoveredAmount.toString() ?? "0",
            previousPatientShareAmount: previous?.patientShareAmount.toString() ?? "0",
            hmoCoveredAmount: line.hmoCoveredAmount.toString(),
            patientShareAmount: line.patientShareAmount.toString(),
          });
        }
      }
    }
    const reviewedCount = await tx.labRequestItem.updateMany({
      where: { id: { in: input.itemIds }, labRequestId: request.id, authorizationStatus: "pending" },
      data: {
        authorizationStatus: input.decision === "approve" ? "approved" : "rejected",
        authorizationById: actor.id,
        authorizedAt: new Date(),
        authorizationReason: input.reason.trim(),
        authorizationDecisionKey: input.idempotencyKey,
        authorizationDecisionSignature: signature,
      },
    });
    if (reviewedCount.count !== selected.length) {
      throw new ApiError(409, "One or more selected tests were reviewed by another user.", "LAB_ITEMS_ALREADY_REVIEWED");
    }
    const remaining = await tx.labRequestItem.count({
      where: { labRequestId: request.id, authorizationStatus: "pending" },
    });
    if (remaining === 0) {
      const decisionItems = await tx.labRequestItem.findMany({
        where: { labRequestId: request.id },
        select: { id: true, authorizationStatus: true, priceSnapshot: true },
      });
      const approvedItems = decisionItems.filter((item) => item.authorizationStatus === "approved");
      if (request.billId) {
        const bill = await tx.bill.findUnique({
          where: { id: request.billId },
          include: { items: { where: { status: "active" } } },
        });
        if (bill) {
          const rejectedIds = decisionItems.filter((item) => item.authorizationStatus === "rejected").map((item) => item.id);
          if (rejectedIds.length) {
            await tx.billItem.updateMany({
              where: { billId: bill.id, sourceId: { in: rejectedIds }, status: "active" },
              data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: "HMO authorization denied" },
            });
          }
          for (const item of approvedItems) {
            const existing = bill.items.find((line) => line.sourceId === item.id);
            if (existing && existing.hmoCoverageMode === null) {
              await tx.billItem.update({
                where: { id: existing.id },
                data: {
                  hmoDecision: "approved",
                  hmoCoverageMode: "full",
                  hmoCoveredAmount: existing.lineTotal,
                  patientShareAmount: 0,
                  hmoDecisionNote: input.reason.trim(),
                },
              });
            }
          }
          const activeBillItems = await tx.billItem.findMany({
            where: { billId: bill.id, status: "active" },
            select: { id: true, lineTotal: true, hmoCoveredAmount: true, patientShareAmount: true },
          });
          const total = money(activeBillItems.reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0)));
          const hmoCoveredAmount = money(activeBillItems.reduce((sum, item) => sum.add(item.hmoCoveredAmount), new Prisma.Decimal(0)));
          const patientShareAmount = money(total.sub(hmoCoveredAmount));
          await tx.bill.update({
            where: { id: bill.id },
            data: {
              subtotal: total,
              total,
              hmoCoverageMode: input.coverageMode ?? "itemized",
              hmoCoveredAmount,
              patientShareAmount,
              hmoAuthorizationCode: input.authorizationCode?.trim() || null,
              hmoDecisionNote: input.reason.trim(),
              status: approvedItems.length === 0 ? "cancelled" : patientShareAmount.gt(0) ? "pending" : "billed",
              ...(approvedItems.length === 0 ? {
                cancelledAt: new Date(),
                cancelledBy: { connect: { id: actor.id } },
                cancellationReason: `No tests approved by HMO: ${input.reason.trim()}`,
                cancellationKey: `hmo-denial:${request.id}`,
              } : {}),
            },
          });
          await tx.labRequest.updateMany({
            where: { id: request.id },
            data: { status: approvedItems.length === 0 ? "authorization_denied" : "authorized" },
          });
        }
      } else {
        await tx.labRequest.updateMany({
          where: { id: request.id },
          data: { status: approvedItems.length > 0 ? "authorized" : "authorization_denied" },
        });
      }
    }
    if (input.decision === "reject" && request.visitId) {
      await tx.visit.updateMany({
        where: { id: request.visitId, status: "in_progress" },
        data: { doctorReviewRequired: true },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: `hmo.lab_authorization_${input.decision === "approve" ? "approved" : "denied"}`,
      entityType: "lab_request",
      entityId: request.id,
      metadata: {
        requestNumber: request.requestNumber,
        itemIds: input.itemIds,
        reason: input.reason.trim(),
        coverageMode: input.coverageMode ?? "full",
        authorizationCode: input.authorizationCode?.trim() ?? null,
        itemCoverage: coverageAudit,
      },
    }, tx);
    return request.id;
  });
  return toLabRequestDto(await prisma.labRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: labRequestInclude,
  }));
}

export async function resolveRejectedLabItems(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    itemIds: string[];
    resolution: "cancel" | "patient_pay";
    reason: string;
    patientConsent: boolean;
    idempotencyKey: string;
  },
) {
  if (!input.itemIds.length) throw new ApiError(400, "Select at least one denied test.", "LAB_ITEMS_REQUIRED");
  const requestId = await prisma.$transaction(async (tx) => {
    const initial = await tx.labRequest.findUnique({
      where: { requestNumber: input.requestNumber },
      select: { id: true },
    });
    if (!initial) throw new ApiError(404, "Laboratory request not found.", "LAB_REQUEST_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "lab_requests" WHERE "id" = ${initial.id} FOR UPDATE`;
    const request = await tx.labRequest.findUniqueOrThrow({
      where: { id: initial.id },
      select: {
        id: true,
        requestNumber: true,
        patientId: true,
        visitId: true,
        status: true,
        patient: { select: { patientType: true, patientNumber: true } },
        visit: { select: { visitNumber: true, doctor: { select: { staffCode: true } } } },
        items: {
          select: {
            id: true,
            authorizationStatus: true,
            rejectionResolution: true,
            resolutionKey: true,
            resolutionReason: true,
            patientPayRequestId: true,
            labTest: { select: { testCode: true } },
          },
        },
      },
    });
    if (actor.role === "doctor" && request.visit?.doctor?.staffCode !== actor.staffCode) {
      throw new ApiError(403, "You are not assigned to this encounter.", "VISIT_NOT_ASSIGNED");
    }
    if (actor.role !== "doctor" && actor.role !== "manager" && actor.role !== "super_admin") {
      throw new ApiError(403, "You do not have permission to resolve denied tests.", "FORBIDDEN");
    }
    const selected = request.items.filter((item) => input.itemIds.includes(item.id));
    if (selected.length !== new Set(input.itemIds).size) {
      throw new ApiError(400, "A selected denied test does not belong to this laboratory request.", "INVALID_LAB_ITEM");
    }
    const retriedResolution = selected.every((item) =>
      item.authorizationStatus === "rejected" &&
      item.rejectionResolution === (input.resolution === "cancel" ? "cancelled_by_doctor" : "converted_to_patient_pay") &&
      item.resolutionKey === input.idempotencyKey &&
      item.resolutionReason === input.reason.trim(),
    );
    if (retriedResolution) {
      if (input.resolution === "patient_pay") {
        const requestId = selected[0]?.patientPayRequestId;
        if (!requestId || selected.some((item) => item.patientPayRequestId !== requestId)) {
          throw new ApiError(409, "This patient-pay conversion key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
        }
        const converted = await tx.labRequest.findUnique({
          where: { id: requestId },
          select: {
            patientId: true,
            visitId: true,
            notes: true,
            patientPayConsentAt: true,
            patientPayConsentById: true,
            patientPayConsentReason: true,
            originalHmoRequest: { select: { requestNumber: true } },
            items: { include: { labTest: { select: { testCode: true } } } },
          },
        });
        const expectedNote = `Patient consent recorded. Converted from denied HMO request ${request.requestNumber}. ${input.reason.trim()}`;
        if (
          !converted ||
          converted.patientId !== request.patientId ||
          converted.visitId !== request.visitId ||
          converted.notes !== expectedNote ||
          !converted.patientPayConsentAt ||
          converted.patientPayConsentById !== actor.id ||
          converted.patientPayConsentReason !== input.reason.trim() ||
          converted.items.map((item) => item.labTest.testCode).sort().join("|") !==
            selected.map((item) => item.labTest.testCode).sort().join("|")
        ) {
          throw new ApiError(409, "This patient-pay conversion key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
        }
      }
      return request.id;
    }
    if (selected.some((item) => item.resolutionKey === input.idempotencyKey)) {
      throw new ApiError(409, "This denied-test resolution key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
    }
    if (selected.some((item) => item.authorizationStatus !== "rejected" || item.rejectionResolution !== "unresolved")) {
      throw new ApiError(409, "One or more selected tests are not unresolved HMO denials.", "LAB_ITEMS_ALREADY_RESOLVED");
    }
    if (input.resolution === "patient_pay" && (!input.patientConsent || request.patient.patientType !== "hmo")) {
      throw new ApiError(409, "Patient-pay conversion requires recorded consent from an HMO patient.", "HMO_PATIENT_PAY_CONSENT_REQUIRED");
    }

    let patientPayRequestId: string | null = null;
    if (input.resolution === "patient_pay") {
      const converted = await createLabRequestInTransaction(tx, {
        patientNumber: request.patient.patientNumber,
        visitNumber: request.visit?.visitNumber,
        testIds: selected.map((item) => item.labTest.testCode),
        notes: `Patient consent recorded. Converted from denied HMO request ${request.requestNumber}. ${input.reason.trim()}`,
        actorId: actor.id,
        idempotencyKey: input.idempotencyKey,
        hmoPatientPayConsent: true,
        patientPayConsentReason: input.reason,
        originalHmoRequestId: request.id,
      });
      patientPayRequestId = converted.id;
    }

    const changed = await tx.labRequestItem.updateMany({
      where: {
        id: { in: input.itemIds },
        labRequestId: request.id,
        authorizationStatus: "rejected",
        rejectionResolution: "unresolved",
      },
      data: {
        rejectionResolution: input.resolution === "cancel" ? "cancelled_by_doctor" : "converted_to_patient_pay",
        resolvedById: actor.id,
        resolvedAt: new Date(),
        resolutionReason: input.reason.trim(),
        resolutionKey: input.idempotencyKey,
        patientPayRequestId,
      },
    });
    if (changed.count !== selected.length) {
      throw new ApiError(409, "One or more denied tests were resolved by another user.", "LAB_ITEMS_ALREADY_RESOLVED");
    }

    const unresolvedRejected = await tx.labRequestItem.count({
      where: {
        labRequestId: request.id,
        authorizationStatus: "rejected",
        rejectionResolution: "unresolved",
      },
    });
    if (request.visitId) {
      await tx.visit.updateMany({
        where: { id: request.visitId, status: "in_progress" },
        data: { doctorReviewRequired: unresolvedRejected > 0 },
      });
    }
    await writeAudit({
      actorId: actor.id,
      action: input.resolution === "cancel"
        ? "hmo.denied_lab_items_cancelled_by_doctor"
        : "hmo.denied_lab_items_converted_to_patient_pay_with_consent",
      entityType: "lab_request",
      entityId: request.id,
      metadata: {
        requestNumber: request.requestNumber,
        itemIds: input.itemIds,
        patientPayRequestId,
        reason: input.reason.trim(),
        patientConsent: input.patientConsent,
      },
    }, tx);
    if (request.visitId && unresolvedRejected === 0) {
      await completeVisitAfterPharmacyClearance(tx, request.visitId, actor.id);
    }
    return request.id;
  });
  return toLabRequestDto(await prisma.labRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: labRequestInclude,
  }));
}

export async function startLabRequest(actor: AuthenticatedUser, requestNumber: string) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.labRequest.findUnique({
      where: { requestNumber },
      include: labRequestInclude,
    });
    if (!request) throw new ApiError(404, "Laboratory request not found.", "LAB_REQUEST_NOT_FOUND");
    if (request.status === "in_progress" && request.startedAt) {
      return toLabRequestDto(request);
    }
    if (request.status !== "authorized") {
      throw new ApiError(409, "Only paid cash requests or authorized HMO requests can enter laboratory work.", "LAB_NOT_AUTHORIZED");
    }
    const billPaid = request.bill?.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)) ?? new Prisma.Decimal(0);
    const approved = request.items.filter((item) => {
      if (item.authorizationStatus !== "approved" && item.authorizationStatus !== "not_required") return false;
      if (!request.bill?.hmoCoverageMode) return true;
      const linePatientShare = request.bill.items.find((line) => line.sourceId === item.id)?.patientShareAmount ?? new Prisma.Decimal(0);
      return linePatientShare.isZero() || billPaid.gte(request.bill.patientShareAmount);
    });
    if (approved.length === 0) {
      throw new ApiError(409, "There are no approved tests available to process.", "NO_APPROVED_LAB_ITEMS");
    }
    const updated = await tx.labRequest.updateMany({
      where: { id: request.id, status: "authorized" },
      data: { status: "in_progress", startedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, "The laboratory request changed before work could start.", "INVALID_LAB_STATE");
    }
    await writeAudit({
      actorId: actor.id,
      action: "laboratory.work_started",
      entityType: "lab_request",
      entityId: request.id,
      metadata: { requestNumber: request.requestNumber },
    }, tx);
    return toLabRequestDto(await tx.labRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: labRequestInclude,
    }));
  });
}

export async function enterLabResults(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    results: {
      itemId: string;
      value: string;
      notes?: string;
      parameters: { name: string; value: string }[];
    }[];
    notes?: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    results: input.results
      .map((result) => ({
        itemId: result.itemId,
        value: result.value.trim(),
        notes: result.notes?.trim() ?? "",
        parameters: [...result.parameters]
          .map((parameter) => ({ name: parameter.name, value: parameter.value.trim() }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.itemId.localeCompare(b.itemId)),
    notes: input.notes?.trim() ?? "",
  });
  return prisma.$transaction(async (tx) => {
    const request = await lockLabRequest(tx, input.requestNumber);
    if (request.resultEntryKey === input.idempotencyKey) {
      if (request.resultEntrySignature !== signature) {
        throw new ApiError(409, "This result-entry key was already used with different values.", "IDEMPOTENCY_KEY_REUSED");
      }
      return toLabRequestDto(request);
    }
    if (request.status !== "in_progress") {
      throw new ApiError(409, "Results can only be entered while laboratory work is in progress.", "INVALID_LAB_STATE");
    }
    const isHmoClaimable = request.patient.patientType === "hmo" && !request.patientPayConsentAt;
    const billPaid = request.bill?.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0)) ?? new Prisma.Decimal(0);
    const approvedItems = request.items.filter((item) => {
      if (item.authorizationStatus !== "approved" && item.authorizationStatus !== "not_required") return false;
      if (item.result) return false;
      if (!request.bill?.hmoCoverageMode) return true;
      const linePatientShare = request.bill.items.find((line) => line.sourceId === item.id)?.patientShareAmount ?? new Prisma.Decimal(0);
      return linePatientShare.isZero() || billPaid.gte(request.bill.patientShareAmount);
    });
    if (approvedItems.length === 0) throw new ApiError(409, "No approved tests have a cleared patient balance ready for result entry.", "NO_CLEARED_LAB_ITEMS");
    if (input.results.length !== approvedItems.length) {
      throw new ApiError(400, "Enter results for every authorized test and no others.", "LAB_RESULTS_INCOMPLETE");
    }
    for (const result of input.results) {
      const item = approvedItems.find((candidate) => candidate.id === result.itemId);
      if (!item) throw new ApiError(400, "A result references an unapproved or unknown test.", "INVALID_LAB_RESULT_ITEM");
      if (await tx.labResult.findUnique({ where: { labRequestItemId: item.id }, select: { id: true } })) {
        throw new ApiError(409, "A result has already been finalized for this test.", "LAB_RESULT_ALREADY_FINALIZED");
      }
      const configuredParameters = itemParameters(item);
      const overallResult = validateLabResultValue(
        result.value,
        configuredParameters.length === 0 ? getLabResultOptions(item.nameSnapshot) : undefined,
        item.nameSnapshot,
      );
      if (result.parameters.length !== configuredParameters.length) {
        throw new ApiError(400, `Enter a value for every ${item.nameSnapshot} parameter.`, "LAB_PARAMETERS_INCOMPLETE");
      }
      if (configuredParameters.length === 0 && !overallResult) {
        throw new ApiError(400, `A result is required for ${item.nameSnapshot}.`, "LAB_RESULT_REQUIRED");
      }
      const names = new Set(result.parameters.map((parameter) => parameter.name));
      if (names.size !== result.parameters.length || configuredParameters.some((parameter) => !names.has(parameter.name))) {
        throw new ApiError(400, `Result parameters do not match ${item.nameSnapshot}.`, "INVALID_LAB_PARAMETERS");
      }
      await tx.labResult.create({
        data: {
          labRequestItemId: item.id,
          value: overallResult,
          notes: result.notes?.trim() ?? "",
          enteredById: actor.id,
          parameters: {
            create: configuredParameters.map((parameter, sortOrder) => {
              const value = validateLabResultValue(
                result.parameters.find((candidate) => candidate.name === parameter.name)!.value,
                getLabResultOptions(item.nameSnapshot, parameter.name, parameter.normalRange),
                `${item.nameSnapshot} — ${parameter.name}`,
              );
              if (!value) {
                throw new ApiError(400, `Result for ${parameter.name} cannot be blank.`, "LAB_RESULT_REQUIRED");
              }
              return {
                name: parameter.name,
                value,
                normalRange: parameter.normalRange,
                unit: parameter.unit,
                category: parameter.category,
                isAbnormal: isLabResultAbnormal(value, parameter.normalRange),
                sortOrder,
              };
            }),
          },
        },
      });
    }
    const enteredIds = new Set(input.results.map((result) => result.itemId));
    const remainingApproved = request.items.some((item) =>
      (item.authorizationStatus === "approved" || item.authorizationStatus === "not_required") &&
      !item.result &&
      !enteredIds.has(item.id),
    );
    const completed = !remainingApproved;
    await tx.labRequest.update({
      where: { id: request.id },
      data: {
        status: completed ? "completed" : "in_progress",
        completedAt: completed ? new Date() : null,
        completedBy: completed ? { connect: { id: actor.id } } : { disconnect: true },
        resultsNotes: input.notes?.trim() ?? "",
        resultEntryKey: input.idempotencyKey,
        resultEntrySignature: signature,
        ...(isHmoClaimable && completed ? { claimHandoffAt: new Date() } : {}),
      },
    });
    if (request.visitId && completed) {
      const visit = await tx.visit.findUnique({ where: { id: request.visitId }, select: { id: true, routingTarget: true, appointmentId: true } });
      if (visit?.routingTarget === "diagnostic_only") {
        await tx.visit.update({ where: { id: visit.id }, data: { status: "completed", completedAt: new Date(), doctorReviewRequired: false } });
        if (visit.appointmentId) await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: "completed" } });
      } else {
        await tx.visit.update({ where: { id: request.visitId }, data: { doctorReviewRequired: true } });
      }
    }
    await writeAudit({
      actorId: actor.id,
      action: "laboratory.results_finalized",
      entityType: "lab_request",
      entityId: request.id,
      metadata: {
        requestNumber: request.requestNumber,
        itemIds: input.results.map((result) => result.itemId),
      },
    }, tx);
    if (isHmoClaimable) {
      await writeAudit({
        actorId: actor.id,
        action: "hmo.lab_claim_handoff_queued_for_phase_6",
        entityType: "lab_request",
        entityId: request.id,
        metadata: { requestNumber: request.requestNumber },
      }, tx);
    }
    return toLabRequestDto(await tx.labRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: labRequestInclude,
    }));
  });
}

export async function amendLabResult(
  actor: AuthenticatedUser,
  input: {
    requestNumber: string;
    itemId: string;
    parameterId?: string;
    correctedValue: string;
    reason: string;
    idempotencyKey: string;
  },
) {
  const signature = JSON.stringify({
    requestNumber: input.requestNumber,
    itemId: input.itemId,
    parameterId: input.parameterId ?? null,
    correctedValue: input.correctedValue.trim(),
    reason: input.reason.trim(),
  });
  return prisma.$transaction(async (tx) => {
    const previousAmendment = await tx.labResultAmendment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      select: { requestSignature: true, result: { select: { labRequestItem: { select: { labRequest: { select: { requestNumber: true } } } } } } },
    });
    if (previousAmendment) {
      if (previousAmendment.requestSignature !== signature || previousAmendment.result.labRequestItem.labRequest.requestNumber !== input.requestNumber) {
        throw new ApiError(409, "This amendment key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return toLabRequestDto(await tx.labRequest.findUniqueOrThrow({
        where: { requestNumber: input.requestNumber },
        include: labRequestInclude,
      }));
    }
    const item = await tx.labRequestItem.findFirst({
      where: {
        id: input.itemId,
        labRequest: { requestNumber: input.requestNumber, status: "completed" },
      },
      include: { result: { include: { amendments: true, parameters: { include: { amendments: true } } } } },
    });
    if (!item?.result) throw new ApiError(404, "Finalized result not found.", "LAB_RESULT_NOT_FOUND");
    let previousValue: string;
    let resultOptions: readonly string[] | undefined;
    let resultLabel = item.nameSnapshot;
    if (input.parameterId) {
      const parameter = item.result.parameters.find((entry) => entry.id === input.parameterId);
      if (!parameter) throw new ApiError(404, "Result parameter not found.", "LAB_PARAMETER_NOT_FOUND");
      resultOptions = getLabResultOptions(item.nameSnapshot, parameter.name, parameter.normalRange);
      resultLabel = `${item.nameSnapshot} — ${parameter.name}`;
      previousValue = effectiveValue(
        parameter.value,
        parameter.amendments.map((amendment) => ({ correctedValue: amendment.correctedValue })),
      );
      const updated = await tx.labResultParameter.updateMany({
        where: { id: parameter.id, revision: parameter.revision },
        data: { revision: { increment: 1 } },
      });
      if (updated.count !== 1) {
        throw new ApiError(409, "Another user amended this result. Refresh before making another correction.", "LAB_RESULT_CHANGED");
      }
    } else {
      resultOptions = item.result.parameters.length === 0
        ? getLabResultOptions(item.nameSnapshot)
        : undefined;
      previousValue = effectiveValue(
        item.result.value,
        item.result.amendments.map((amendment) => ({ correctedValue: amendment.correctedValue })),
      );
      const updated = await tx.labResult.updateMany({
        where: { id: item.result.id, revision: item.result.revision },
        data: { revision: { increment: 1 } },
      });
      if (updated.count !== 1) {
        throw new ApiError(409, "Another user amended this result. Refresh before making another correction.", "LAB_RESULT_CHANGED");
      }
    }
    const correctedValue = validateLabResultValue(input.correctedValue, resultOptions, resultLabel);
    if (correctedValue === previousValue) {
      throw new ApiError(400, "Corrected value must differ from the current result.", "UNCHANGED_LAB_RESULT");
    }
    await tx.labResultAmendment.create({
      data: {
        resultId: item.result.id,
        parameterId: input.parameterId ?? null,
        previousValue,
        correctedValue,
        reason: input.reason.trim(),
        amendedById: actor.id,
        idempotencyKey: input.idempotencyKey,
        requestSignature: signature,
      },
    });
    await writeAudit({
      actorId: actor.id,
      action: "laboratory.result_amended",
      entityType: "lab_result",
      entityId: item.result.id,
      metadata: {
        requestNumber: input.requestNumber,
        itemId: item.id,
        parameterId: input.parameterId ?? null,
        reason: input.reason.trim(),
      },
    }, tx);
    return toLabRequestDto(await tx.labRequest.findUniqueOrThrow({
      where: { requestNumber: input.requestNumber },
      include: labRequestInclude,
    }));
  });
}

export async function createLabRequestInTransaction(
  tx: DbWriter,
  input: {
    patientNumber: string;
    visitNumber?: string;
    admissionNumber?: string;
    testIds: string[];
    notes?: string;
    actorId: string;
    idempotencyKey?: string;
    hmoPatientPayConsent?: boolean;
    patientPayConsentReason?: string;
    originalHmoRequestId?: string;
  },
) {
  const testIds = input.testIds;
  if (testIds.length === 0 || testIds.length > 50) {
    throw new ApiError(400, "Select between 1 and 50 laboratory tests.", "INVALID_LAB_TEST_SELECTION");
  }

  const signature = JSON.stringify({
    patientNumber: input.patientNumber,
    visitNumber: input.visitNumber ?? null,
    admissionNumber: input.admissionNumber ?? null,
    testIds: [...testIds].sort(),
    notes: input.notes?.trim() ?? "",
    originalHmoRequestId: input.originalHmoRequestId ?? null,
  });
  if (input.idempotencyKey) {
    const previous = await tx.labRequest.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: labRequestInclude,
    });
    if (previous) {
      const previousSignature = JSON.stringify({
        patientNumber: previous.patient.patientNumber,
        visitNumber: previous.visit?.visitNumber ?? null,
        admissionNumber: previous.admission?.admissionNumber ?? null,
        testIds: previous.items.map((item) => item.labTest.testCode).sort(),
        notes: previous.notes,
        originalHmoRequestId: previous.originalHmoRequest?.requestNumber ?? null,
      });
      if (previousSignature !== signature) {
        throw new ApiError(409, "This lab order key was already used with different details.", "IDEMPOTENCY_KEY_REUSED");
      }
      return previous;
    }
  }

  const patient = await tx.patient.findFirst({
    where: { patientNumber: input.patientNumber, archivedAt: null },
    select: { id: true, patientType: true, isStaff: true },
  });
  if (!patient) throw new ApiError(404, "Patient not found.", "PATIENT_NOT_FOUND");
  const patientPayConsentReason = input.patientPayConsentReason?.trim();
  const admission = input.admissionNumber
    ? await tx.admission.findUnique({
        where: { admissionNumber: input.admissionNumber },
        select: { id: true, patientId: true, visitId: true, billId: true, status: true },
      })
    : null;
  if (input.admissionNumber && (!admission || admission.patientId !== patient.id)) {
    throw new ApiError(404, "Inpatient admission not found for this patient.", "ADMISSION_NOT_FOUND");
  }
  if (admission && !["admitted", "discharge_initiated"].includes(admission.status)) {
    throw new ApiError(409, "Laboratory orders require an active admission.", "INVALID_ADMISSION_STATE");
  }
  const visit = input.visitNumber
    ? await tx.visit.findFirst({
        where: { visitNumber: input.visitNumber, patientId: patient.id },
        select: {
          id: true,
          status: true,
          paymentMode: true,
          patientPayConsentAt: true,
          patientPayConsentById: true,
          patientPayConsentReason: true,
        },
      })
    : null;
  if (input.visitNumber && !visit) throw new ApiError(404, "Encounter not found for this patient.", "VISIT_NOT_FOUND");
  if (visit && !["in_progress", "awaiting_vitals"].includes(visit.status)) {
    throw new ApiError(409, "Laboratory tests can only be ordered for an active encounter.", "INVALID_VISIT_STATE");
  }

  const testsByCode = new Map(
    (await tx.labTest.findMany({
      where: { testCode: { in: [...new Set(testIds)] }, active: true },
      include: labTestInclude,
    })).map((test) => [test.testCode, test]),
  );
  const missingTest = testIds.find((testId) => !testsByCode.has(testId));
  if (missingTest) throw new ApiError(400, `Laboratory test ${missingTest} is inactive or unavailable.`, "INVALID_LAB_TEST");

  const paymentMode = visit
    ? effectiveVisitPaymentMode({ paymentMode: visit.paymentMode, patient: { patientType: patient.patientType } })
    : patient.patientType;
  const isHmoPatient = patient.patientType === "hmo";
  if (input.hmoPatientPayConsent && (!isHmoPatient || !patientPayConsentReason)) {
    throw new ApiError(400, "HMO patient-pay conversion requires documented consent and a reason.", "HMO_PATIENT_PAY_CONSENT_REQUIRED");
  }
  const hmo = paymentMode === "hmo" && !input.hmoPatientPayConsent && !admission;
  const consentAt = input.hmoPatientPayConsent ? new Date() : visit?.patientPayConsentAt;
  const consentById = input.hmoPatientPayConsent ? input.actorId : visit?.patientPayConsentById;
  const consentReason = input.hmoPatientPayConsent ? patientPayConsentReason : visit?.patientPayConsentReason;
  const request = await tx.labRequest.create({
    data: {
      requestNumber: newLabRequestNumber(),
      patientId: patient.id,
      visitId: visit?.id,
      admissionId: admission?.id,
      originalHmoRequestId: input.originalHmoRequestId,
      requestedById: input.actorId,
      status: admission ? "authorized" : hmo ? "awaiting_authorization" : "awaiting_payment",
      ...(consentAt
        ? {
            patientPayConsentAt: consentAt,
            patientPayConsentById: consentById,
            patientPayConsentReason: consentReason,
          }
        : {}),
      notes: input.notes?.trim() ?? "",
      idempotencyKey: input.idempotencyKey,
      items: {
        create: testIds.map((testId) => {
          const test = testsByCode.get(testId)!;
          return {
            labTestId: test.id,
            nameSnapshot: test.name,
            priceSnapshot: test.price,
            parametersSnapshot: test.parameters.map((parameter, sortOrder) => ({
              name: parameter.name,
              normalRange: parameter.normalRange,
              unit: parameter.unit,
              category: parameter.category || test.category,
              sortOrder,
            })),
            authorizationStatus: hmo ? "pending" : "not_required",
          };
        }),
      },
    },
  });

  if (admission) {
    const items = await tx.labRequestItem.findMany({
      where: { labRequestId: request.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, nameSnapshot: true, priceSnapshot: true },
    });
    const subtotal = money(items.reduce((sum, item) => sum.add(item.priceSnapshot), new Prisma.Decimal(0)));
    if (!admission.billId) throw new ApiError(409, "The admission does not have a linked bill.", "INPATIENT_BILL_NOT_FOUND");
    await tx.billItem.createMany({
      data: items.map((item) => ({
        billId: admission.billId!,
        description: item.nameSnapshot,
        quantity: 1,
        unitPrice: item.priceSnapshot,
        lineTotal: item.priceSnapshot,
        sourceDepartment: "laboratory",
        sourceId: item.id,
      })),
    });
    await tx.bill.update({
      where: { id: admission.billId },
      data: { subtotal: { increment: subtotal }, total: { increment: subtotal } },
    });
  } else if (!hmo) {
    const items = await tx.labRequestItem.findMany({
      where: { labRequestId: request.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, nameSnapshot: true, priceSnapshot: true },
    });
    const subtotal = money(items.reduce((sum, item) => sum.add(item.priceSnapshot), new Prisma.Decimal(0)));
    const bill = await tx.bill.create({
      data: {
        billNumber: await nextBillNumber(tx),
        sourceKey: `lab-order:${request.requestNumber}`,
        patientId: patient.id,
        visitId: visit?.id,
        type: "laboratory",
        status: "pending",
        patientPayConsentAt: consentAt,
        patientPayConsentById: consentById,
        patientPayConsentReason: consentReason,
        subtotal,
        total: subtotal,
        createdById: input.actorId,
        items: {
          create: items.map((item) => ({
            description: item.nameSnapshot,
            quantity: 1,
            unitPrice: item.priceSnapshot,
            lineTotal: item.priceSnapshot,
            sourceDepartment: "laboratory",
            sourceId: item.id,
          })),
        },
      },
    });
    await tx.labRequest.update({ where: { id: request.id }, data: { billId: bill.id } });
  }

  await writeAudit({
    actorId: input.actorId,
    action: hmo ? "laboratory.order_created.awaiting_hmo_authorization" : "laboratory.order_created.awaiting_payment",
    entityType: "lab_request",
    entityId: request.id,
    metadata: {
      requestNumber: request.requestNumber,
      patientNumber: input.patientNumber,
      visitNumber: input.visitNumber ?? null,
      admissionNumber: input.admissionNumber ?? null,
      tests: testIds,
    },
  }, tx);

  return tx.labRequest.findUniqueOrThrow({ where: { id: request.id }, include: labRequestInclude });
}
