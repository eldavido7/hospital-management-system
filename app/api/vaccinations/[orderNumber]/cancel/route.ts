import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { cancelVaccination } from "@/lib/server/vaccinations";

const cancelSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});
type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationAdministration");
    const { orderNumber } = await context.params;
    const input = await readJson(request, cancelSchema);
    const vaccination = await cancelVaccination(actor, { ...input, orderNumber });
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
