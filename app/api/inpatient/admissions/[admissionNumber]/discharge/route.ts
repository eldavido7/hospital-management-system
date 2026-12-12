import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { finalizeInpatientDischarge } from "@/lib/server/inpatient";

const dischargeSchema = z.object({
  overrideReason: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientBilling");
    const { admissionNumber } = await context.params;
    const input = await readJson(request, dischargeSchema);
    const admission = await finalizeInpatientDischarge(actor, { ...input, admissionNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
