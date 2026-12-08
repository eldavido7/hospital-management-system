import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { resolveDeniedVisit } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";

const resolutionSchema = z.object({
  resolution: z.enum(["patient_pay", "cancel"]),
  reason: z.string().trim().min(1).max(1000),
  patientConsent: z.boolean(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "doctorQueue");
    const { visitNumber } = await context.params;
    const input = await readJson(request, resolutionSchema);
    const visit = await resolveDeniedVisit(actor, { ...input, visitNumber });
    return NextResponse.json({ visit });
  } catch (error) {
    return handleApiError(error);
  }
}
