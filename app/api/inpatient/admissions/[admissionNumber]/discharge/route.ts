import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { dischargeInpatient } from "@/lib/server/inpatient";

const dischargeSchema = z.object({
  summary: z.string().trim().min(1).max(10000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatient");
    const { admissionNumber } = await context.params;
    const input = await readJson(request, dischargeSchema);
    const admission = await dischargeInpatient(actor, { ...input, admissionNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
