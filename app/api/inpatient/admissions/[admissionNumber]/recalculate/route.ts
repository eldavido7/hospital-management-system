import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { recalculateInpatientFinalBill } from "@/lib/server/inpatient";

type Context = { params: Promise<{ admissionNumber: string }> };
const schema = z.object({ idempotencyKey: z.uuid() });

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientFinalBillRecalculation");
    const { admissionNumber } = await context.params;
    const body = await readJson(request, schema);
    return NextResponse.json(await recalculateInpatientFinalBill(actor, { admissionNumber, ...body }));
  } catch (error) {
    return handleApiError(error);
  }
}
