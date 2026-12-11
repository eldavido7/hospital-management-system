import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { recordAdmissionRequestHmoAuthorization } from "@/lib/server/inpatient";

const schema = z.object({
  preAuthCode: z.string().trim().min(1).max(100),
  approvedTier: z.string().trim().min(1).max(100),
  approvedDays: z.number().int().positive(),
  reason: z.string().trim().max(1000).optional(),
});

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const input = await readJson(request, schema);
    const { requestNumber } = await context.params;
    return NextResponse.json({ request: await recordAdmissionRequestHmoAuthorization(actor, { ...input, requestNumber }) });
  } catch (error) {
    return handleApiError(error);
  }
}
