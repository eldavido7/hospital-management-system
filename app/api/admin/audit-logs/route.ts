import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import { ApiError, handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";

const querySchema = z.object({
  action: z.string().trim().min(1).max(100).optional(),
  entityType: z.string().trim().min(1).max(100).optional(),
  actorCode: z.string().trim().min(1).max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

function auditSummary(
  action: string,
  metadata: Prisma.JsonValue,
) {
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    const record = metadata as Record<string, unknown>;
    const preferredKeys = [
      "reason",
      "description",
      "visitNumber",
      "patientNumber",
      "billNumber",
      "requestNumber",
      "orderNumber",
      "admissionNumber",
      "claimNumber",
      "sourceId",
      "sourceType",
    ];
    for (const key of preferredKeys) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) {
        return `${key}: ${value}`;
      }
    }
  }
  return action;
}

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "settings");
    const params = new URL(request.url).searchParams;
    const query = querySchema.parse({
      action: params.get("action") || undefined,
      entityType: params.get("entityType") || undefined,
      actorCode: params.get("actorCode") || undefined,
      from: params.get("from") || undefined,
      to: params.get("to") || undefined,
      page: params.get("page") || undefined,
      pageSize: params.get("pageSize") || undefined,
    });

    if (query.from && query.to && query.to < query.from) {
      throw new ApiError(
        400,
        "The audit-log date range is invalid.",
        "INVALID_AUDIT_RANGE",
      );
    }

    const createdAt =
      query.from || query.to
        ? {
            ...(query.from
              ? { gte: new Date(`${query.from}T00:00:00.000Z`) }
              : {}),
            ...(query.to
              ? { lte: new Date(`${query.to}T23:59:59.999Z`) }
              : {}),
          }
        : undefined;

    const where: Prisma.AuditEventWhereInput = {
      ...(query.action
        ? {
            action: {
              contains: query.action,
              mode: "insensitive",
            },
          }
        : {}),
      ...(query.entityType
        ? {
            entityType: {
              contains: query.entityType,
              mode: "insensitive",
            },
          }
        : {}),
      ...(query.actorCode
        ? {
            actor: {
              staffCode: {
                equals: query.actorCode,
                mode: "insensitive",
              },
            },
          }
        : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [total, events] = await Promise.all([
      prisma.auditEvent.count({ where }),
      prisma.auditEvent.findMany({
        where,
        include: {
          actor: {
            select: {
              name: true,
              staffCode: true,
              role: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return NextResponse.json({
      logs: events.map((event) => ({
        id: event.id,
        timestamp: event.createdAt.toISOString(),
        actorName: event.actor?.name,
        actorCode: event.actor?.staffCode,
        actorRole: event.actor?.role,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId ?? undefined,
        summary: auditSummary(event.action, event.metadata),
        metadata: event.metadata,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
