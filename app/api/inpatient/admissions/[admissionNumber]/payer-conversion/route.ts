import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { ApiError } from "@/lib/server/api";
import { convertCashAdmissionToHmo } from "@/lib/server/inpatient";

const schema = z.object({
  payerMode: z.enum(["hmo"]),
  preAuthCode: z.string().trim().min(1).max(100),
  approvedTier: z.string().trim().min(1).max(100),
  approvedDays: z.number().int().positive(),
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    if (!["manager", "super_admin"].includes(actor.role)) {
      throw new ApiError(403, "Only manager or super-admin can convert an active admission payer.", "PAYER_CONVERSION_RESTRICTED");
    }
    const input = await readJson(request, schema);
    const { admissionNumber } = await context.params;
    return NextResponse.json({
      admission: await convertCashAdmissionToHmo(actor, { ...input, admissionNumber }),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
