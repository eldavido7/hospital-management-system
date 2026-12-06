import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { authorizeLabRequest } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

const authorizationSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(1).max(1000),
  itemIds: z.array(z.string().min(1)).min(1).max(50),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const { requestNumber } = await context.params;
    const input = await readJson(request, authorizationSchema);
    const labRequest = await authorizeLabRequest(actor, { ...input, requestNumber });
    return NextResponse.json({ labRequest });
  } catch (error) {
    return handleApiError(error);
  }
}
