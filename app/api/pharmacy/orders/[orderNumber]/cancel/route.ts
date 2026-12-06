import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { cancelMedicationOrder } from "@/lib/server/pharmacy";

const cancellationSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacy");
    const { orderNumber } = await context.params;
    const input = await readJson(request, cancellationSchema);
    const order = await cancelMedicationOrder(actor, { ...input, orderNumber });
    return NextResponse.json({ order });
  } catch (error) {
    return handleApiError(error);
  }
}
