import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import {
  acknowledgeVerbalDischarge,
  cancelClinicalDischarge,
  initiateClinicalDischarge,
} from "@/lib/server/inpatient";

const initiateSchema = z.object({
  dischargeSummary: z.string().trim().min(1).max(10000),
  finalDiagnosis: z.string().trim().max(5000).optional(),
  dischargeAuthorizedById: z.string().trim().min(1).max(100).optional(),
  dischargeAuthorizationNote: z.string().trim().max(2000).optional(),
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

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("acknowledge") }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(1).max(1000) }),
]);

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientDischargeInitiation");
    const input = await readJson(request, initiateSchema);
    const { admissionNumber } = await context.params;
    return NextResponse.json({ admission: await initiateClinicalDischarge(actor, { ...input, admissionNumber }) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    const input = await readJson(request, patchSchema);
    const { admissionNumber } = await context.params;
    if (input.action === "acknowledge") {
      assertFeatureRole(actor, "inpatientDischargeAcknowledge");
      return NextResponse.json({ admission: await acknowledgeVerbalDischarge(actor, admissionNumber) });
    }
    assertFeatureRole(actor, "inpatientDischargeCancel");
    return NextResponse.json({ admission: await cancelClinicalDischarge(actor, { admissionNumber, reason: input.reason }) });
  } catch (error) {
    return handleApiError(error);
  }
}
