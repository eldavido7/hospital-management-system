import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { finalizeInpatientDischarge } from "@/lib/server/inpatient";

const schema = z.object({
  overrideReason: z.string().trim().max(1000).optional(),
  disposition: z.enum(["normal", "referred", "dama", "deceased"]).optional(),
  dispositionNotes: z.string().trim().max(5000).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientCheckout");
    const input = await readJson(request, schema);
    const { admissionNumber } = await context.params;
    const result = await finalizeInpatientDischarge(actor, { ...input, admissionNumber });
    if (result.blocked) {
      const amount = result.balanceDue.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const message = result.blockReason === "hmo_clearance"
        ? `Complete HMO final-discharge authorization and settle any patient co-pay of ₦${amount} at Cash Point before checkout.`
        : `Final bill updated. Please settle ₦${amount} at Cash Point before checkout.`;
      return NextResponse.json({
        error: message,
        code: result.blockReason === "hmo_clearance" ? "HMO_DISCHARGE_CLEARANCE_REQUIRED" : "INPATIENT_BALANCE_DUE",
        balanceDue: result.balanceDue,
        billNumber: result.billNumber,
      }, { status: 409 });
    }
    return NextResponse.json({ admission: result.dto });
  } catch (error) {
    return handleApiError(error);
  }
}
