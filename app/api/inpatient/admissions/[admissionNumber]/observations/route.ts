import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { recordInpatientObservation } from "@/lib/server/inpatient";

const observationSchema = z.object({
  temperature: z.number().min(25).max(45).optional(),
  bloodPressure: z.string().trim().max(20).optional(),
  pulseRate: z.number().int().min(20).max(250).optional(),
  respiratoryRate: z.number().int().min(4).max(80).optional(),
  oxygenSaturation: z.number().min(0).max(100).optional(),
  weight: z.number().positive().max(500).optional(),
  height: z.number().positive().max(300).optional(),
  remarks: z.string().trim().max(5000).optional(),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientObservations");
    const { admissionNumber } = await context.params;
    const input = await readJson(request, observationSchema);
    const admission = await recordInpatientObservation(actor, { ...input, admissionNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
