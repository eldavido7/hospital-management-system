import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { enterLabResults } from "@/lib/server/laboratory";
import { assertFeatureRole } from "@/lib/server/permissions";

const resultsSchema = z.object({
  results: z.array(z.object({
    itemId: z.string().min(1),
    value: z.string().trim().max(5000),
    notes: z.string().trim().max(2000).optional(),
    parameters: z.array(z.object({
      name: z.string().trim().min(1).max(200),
      value: z.string().trim().min(1).max(500),
    })).max(100),
  })).min(1).max(50),
  notes: z.string().trim().max(5000).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ requestNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "laboratory");
    const { requestNumber } = await context.params;
    const input = await readJson(request, resultsSchema);
    const labRequest = await enterLabResults(actor, { ...input, requestNumber });
    return NextResponse.json({ labRequest });
  } catch (error) {
    return handleApiError(error);
  }
}
