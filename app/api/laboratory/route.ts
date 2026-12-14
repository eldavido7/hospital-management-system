import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import {
  createLabRequest,
  listLabRequests,
  parseLabRequestsQuery,
} from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const requestSchema = z.object({
  patientId: z.string().trim().min(1),
  visitId: z.string().trim().min(1).optional(),
  admissionNumber: z.string().trim().min(1).optional(),
  testIds: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  notes: z.string().trim().max(5000).optional(),
  idempotencyKey: z.uuid(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "labWorkflow");
    scheduleStaleAppointmentAndVisitSweep();
    const query = parseLabRequestsQuery(new URL(request.url).searchParams);
    return NextResponse.json(await listLabRequests(actor, query));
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
