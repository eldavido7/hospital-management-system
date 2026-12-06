import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { authorizeVisit } from "@/lib/server/clinical";
import { assertFeatureRole } from "@/lib/server/permissions";

const authorizationSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ visitNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const { visitNumber } = await context.params;
    const input = await readJson(request, authorizationSchema);
    const visit = await authorizeVisit(actor, { ...input, visitNumber });
    return NextResponse.json({ visit });
  } catch (error) {
    return handleApiError(error);
  }
}
