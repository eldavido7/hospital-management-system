import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { createLabRequest, listLabRequests } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

const requestSchema = z.object({
  patientId: z.string().trim().min(1),
  visitId: z.string().trim().min(1).optional(),
  admissionNumber: z.string().trim().min(1).optional(),
  testIds: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  notes: z.string().trim().max(5000).optional(),
  idempotencyKey: z.uuid(),
});

const labStatusSchema = z.enum([
  "awaiting_payment",
  "awaiting_authorization",
  "authorization_denied",
  "authorized",
  "in_progress",
  "completed",
  "cancelled",
]);

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "labWorkflow");
    const url = new URL(request.url);
    const statusValue = url.searchParams.get("status");
    const search = url.searchParams.get("search")?.trim() ?? "";
    const page = Number(url.searchParams.get("page") ?? 1);
    const pageSize = Number(url.searchParams.get("pageSize") ?? 50);
    const status = statusValue ? labStatusSchema.parse(statusValue) : undefined;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return NextResponse.json({ error: "Invalid page parameters.", code: "INVALID_PAGINATION" }, { status: 400 });
    }
    return NextResponse.json(await listLabRequests(actor, { status, search, page, pageSize }));
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "laboratory");
    const input = await readJson(request, requestSchema);
    const labRequest = await createLabRequest(actor, {
      patientNumber: input.patientId,
      visitNumber: input.visitId,
      admissionNumber: input.admissionNumber,
      testIds: input.testIds,
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
    });
    return NextResponse.json({ labRequest }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
