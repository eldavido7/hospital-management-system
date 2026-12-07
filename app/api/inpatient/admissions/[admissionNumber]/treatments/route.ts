import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { orderInpatientTreatment } from "@/lib/server/inpatient";

const treatmentSchema = z.object({
  productId: z.string().trim().max(100).optional(),
  description: z.string().trim().min(1).max(500),
  medicationType: z.string().trim().max(100).optional(),
  route: z.string().trim().max(100).optional(),
  dosage: z.string().trim().max(100).optional(),
  duration: z.string().trim().max(200).optional(),
  quantity: z.number().finite().positive(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientTreatment");
    const { admissionNumber } = await context.params;
    const input = await readJson(request, treatmentSchema);
    const admission = await orderInpatientTreatment(actor, { ...input, admissionNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
