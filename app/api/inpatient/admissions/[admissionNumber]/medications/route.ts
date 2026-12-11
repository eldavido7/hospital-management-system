import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { orderInpatientMedication } from "@/lib/server/inpatient";

const schema = z.object({
  items: z.array(z.object({
    productId: z.string().trim().min(1).max(100),
    quantity: z.number().finite().positive(),
    dosage: z.string().trim().max(200).optional(),
    route: z.string().trim().max(100).optional(),
    frequency: z.string().trim().max(200).optional(),
    duration: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(1000).optional(),
  })).min(1).max(50),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientTreatment");
    const input = await readJson(request, schema);
    const { admissionNumber } = await context.params;
    return NextResponse.json({ order: await orderInpatientMedication(actor, { ...input, admissionNumber }) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
