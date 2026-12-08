import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { resolveRejectedHmoClaimItems } from "@/lib/server/hmo";

const resolutionSchema = z.object({
  itemIds: z.array(z.string().trim().min(1)).min(1),
  resolution: z.enum(["cancel", "patient_pay"]),
  reason: z.string().trim().min(1).max(1000),
  patientConsent: z.boolean(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ claimNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoClaims");
    const { claimNumber } = await context.params;
    const input = await readJson(request, resolutionSchema);
    const claim = await resolveRejectedHmoClaimItems(actor, { ...input, claimNumber });
    return NextResponse.json({ claim });
  } catch (error) {
    return handleApiError(error);
  }
}
