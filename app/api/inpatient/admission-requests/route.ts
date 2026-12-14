import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createAdmissionRequest, listInpatientSummary } from "@/lib/server/inpatient";

const requestSchema = z.object({
  patientNumber: z.string().trim().min(1).max(100),
  visitNumber: z.string().trim().max(100).optional(),
  recommendedWardId: z.string().trim().max(100).optional(),
  recommendedWardType: z.string().trim().max(100).optional(),
  provisionalDiagnosis: z.string().trim().min(1).max(5000),
  clinicalNotes: z.string().trim().max(5000).optional(),
  encounterDocumentation: z.object({
    diagnosis: z.string().trim().max(5000),
    physicalExamination: z.string().trim().max(5000),
    notes: z.string().trim().max(5000),
    treatmentPlan: z.string().trim().max(5000),
  }).optional(),
  urgency: z.enum(["routine", "emergency"]),
  idempotencyKey: z.uuid(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientRead");
    const summary = await listInpatientSummary();
    return NextResponse.json({ requests: summary.admissionRequests });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientDoctor");
    const input = await readJson(request, requestSchema);
    return NextResponse.json({ request: await createAdmissionRequest(actor, input) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
