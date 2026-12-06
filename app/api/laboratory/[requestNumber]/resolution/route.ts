import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { resolveRejectedLabItems } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

const resolutionSchema = z.object({
  itemIds: z.array(z.string().min(1)).min(1).max(50),
  resolution: z.enum(["cancel", "patient_pay"]),
  reason: z.string().trim().min(1).max(1000),
  patientConsent: z.boolean(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "doctorQueue");
    const { requestNumber } = await context.params;
    const input = await readJson(request, resolutionSchema);
    const labRequest = await resolveRejectedLabItems(actor, { ...input, requestNumber });
    return NextResponse.json({ labRequest });
  } catch (error) {
    return handleApiError(error);
  }
}
