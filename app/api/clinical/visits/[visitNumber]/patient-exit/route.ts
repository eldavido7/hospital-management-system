import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { closeVisitForPatientExit } from "@/lib/server/patient-exit";
import { assertFeatureRole } from "@/lib/server/permissions";

const patientExitSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "patientExit");
    const { visitNumber } = await context.params;
    const input = await readJson(request, patientExitSchema);
    const result = await closeVisitForPatientExit(actor, { ...input, visitNumber });
    return NextResponse.json({ result });
  } catch (error) {
    return handleApiError(error);
  }
}
