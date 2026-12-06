import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { recordVisitVitals } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";

const vitalsSchema = z.object({
  bloodPressure: z.string().trim().regex(/^\d{2,3}\s*\/\s*\d{2,3}(?:\s*mmHg)?$/i),
  temperature: z.number().min(25).max(45),
  heartRate: z.number().int().min(20).max(250),
  respiratoryRate: z.number().int().min(4).max(80).optional(),
  oxygenSaturation: z.number().min(0).max(100).optional(),
  weight: z.number().positive().max(500).optional(),
  height: z.number().positive().max(300).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vitals");
    const { visitNumber } = await context.params;
    const input = await readJson(request, vitalsSchema);
    const visit = await recordVisitVitals(actor, { ...input, visitNumber });
    return NextResponse.json({ visit });
  } catch (error) {
    return handleApiError(error);
  }
}
