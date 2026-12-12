import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { admitInpatient, listInpatientSummary } from "@/lib/server/inpatient";

const admitSchema = z.object({
  patientNumber: z.string().trim().min(1).max(100),
  bedId: z.string().trim().min(1).max(100),
  doctorStaffCode: z.string().trim().min(1).max(100),
  visitNumber: z.string().trim().max(100).optional(),
  diagnosis: z.string().trim().min(1).max(5000),
  notes: z.string().trim().max(5000).optional(),
  depositAmount: z.number().finite().nonnegative().optional(),
  emergencyBypassReason: z.string().trim().max(1000).optional(),
  hmoPreAuthCode: z.string().trim().max(100).optional(),
  hmoApprovedTier: z.string().trim().max(100).optional(),
  hmoApprovedDays: z.number().int().positive().optional(),
  hmoAuthorizationReason: z.string().trim().max(1000).optional(),
  patientPayConsent: z.boolean().optional(),
  patientPayConsentReason: z.string().trim().max(1000).optional(),
  requestNumber: z.string().trim().max(100).optional(),
  idempotencyKey: z.uuid(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientRead");
    return NextResponse.json(await listInpatientSummary());
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const input = await readJson(request, admitSchema);
    const admission = await admitInpatient(actor, input);
    return NextResponse.json({ admission }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
