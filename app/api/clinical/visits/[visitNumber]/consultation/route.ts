import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { saveVisitConsultation } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";

const consultationSchema = z.object({
  diagnosis: z.string().trim().min(1).max(5000),
  physicalExamination: z.string().trim().max(5000),
  notes: z.string().trim().max(10000),
  treatmentPlan: z.string().trim().max(5000),
  prescriptions: z.array(z.object({
    medication: z.string().trim().min(1).max(500),
    instructions: z.string().trim().max(1000),
  })).max(100),
  labTestIds: z.array(z.string().trim().min(1).max(100)).max(50),
  action: z.enum(["send_to_lab", "send_to_pharmacy", "complete"]),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "doctorQueue");
    const { visitNumber } = await context.params;
    const input = await readJson(request, consultationSchema);
    const visit = await saveVisitConsultation(actor, { ...input, visitNumber });
    return NextResponse.json({ visit });
  } catch (error) {
    return handleApiError(error);
  }
}
