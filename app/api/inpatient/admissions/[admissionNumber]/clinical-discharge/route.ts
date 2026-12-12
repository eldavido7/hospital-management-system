import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { initiateClinicalDischarge } from "@/lib/server/inpatient";

const schema = z.object({
  dischargeSummary: z.string().trim().min(1).max(10000),
  finalDiagnosis: z.string().trim().min(1).max(5000),
  takeHomeMedications: z.array(z.object({
    productId: z.string().trim().min(1).max(100),
    medication: z.string().trim().min(1).max(200),
    quantity: z.number().finite().positive(),
    dosage: z.string().trim().max(200).optional(),
    route: z.string().trim().max(100).optional(),
    frequency: z.string().trim().max(200).optional(),
    duration: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(1000).optional(),
  })).max(50).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientDoctor");
    const input = await readJson(request, schema);
    const { admissionNumber } = await context.params;
    return NextResponse.json({ admission: await initiateClinicalDischarge(actor, { ...input, admissionNumber }) });
  } catch (error) {
    return handleApiError(error);
  }
}
