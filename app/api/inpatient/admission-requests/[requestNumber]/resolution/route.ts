import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { resolveAdmissionRequest } from "@/lib/server/inpatient";

const schema = z.object({
  resolution: z.enum(["patient_pay", "cancel"]),
  reason: z.string().trim().min(1).max(1000),
  patientConsent: z.boolean().optional(),
});

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const input = await readJson(request, schema);
    const { requestNumber } = await context.params;
    return NextResponse.json({ request: await resolveAdmissionRequest(actor, { ...input, requestNumber }) });
  } catch (error) {
    return handleApiError(error);
  }
}
