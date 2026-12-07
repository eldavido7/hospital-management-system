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
  idempotencyKey: z.uuid(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatient");
    return NextResponse.json(await listInpatientSummary());
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatient");
    const input = await readJson(request, admitSchema);
    const admission = await admitInpatient(actor, input);
    return NextResponse.json({ admission }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
