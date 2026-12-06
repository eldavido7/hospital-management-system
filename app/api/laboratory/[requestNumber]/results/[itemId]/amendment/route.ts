import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { amendLabResult } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

const amendmentSchema = z.object({
  parameterId: z.string().min(1).optional(),
  correctedValue: z.string().trim().min(1).max(5000),
  reason: z.string().trim().min(5).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ requestNumber: string; itemId: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "laboratory");
    const { requestNumber, itemId } = await context.params;
    const input = await readJson(request, amendmentSchema);
    const labRequest = await amendLabResult(actor, { ...input, requestNumber, itemId });
    return NextResponse.json({ labRequest });
  } catch (error) {
    return handleApiError(error);
  }
}
