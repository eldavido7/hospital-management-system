import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { administerInpatientTreatment } from "@/lib/server/inpatient";

const administrationSchema = z.object({
  quantity: z.number().finite().positive(),
  dose: z.string().trim().max(200).optional(),
  route: z.string().trim().max(100).optional(),
  site: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  outcome: z.enum(["given", "held", "refused"]).optional(),
  outcomeReason: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
}).superRefine((value, context) => {
  if (value.outcome && value.outcome !== "given" && !value.outcomeReason?.trim()) {
    context.addIssue({ code: "custom", path: ["outcomeReason"], message: "A reason is required for held or refused doses." });
  }
});

type Context = { params: Promise<{ admissionNumber: string; orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientNursing");
    const { admissionNumber, orderNumber } = await context.params;
    const input = await readJson(request, administrationSchema);
    const admission = await administerInpatientTreatment(actor, { ...input, admissionNumber, orderNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
