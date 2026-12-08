import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { fulfillMedicationItem } from "@/lib/server/pharmacy";

const fulfillmentSchema = z.object({
  itemId: z.string().trim().min(1).max(100),
  quantity: z.number().finite().positive(),
  doses: z.number().int().positive().optional(),
  dose: z.string().trim().max(200).optional(),
  route: z.string().trim().max(100).optional(),
  site: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacyOrders");
    const { orderNumber } = await context.params;
    const input = await readJson(request, fulfillmentSchema);
    const order = await fulfillMedicationItem(actor, { ...input, orderNumber });
    return NextResponse.json({ order });
  } catch (error) {
    return handleApiError(error);
  }
}
