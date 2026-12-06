import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { startMedicationOrder } from "@/lib/server/pharmacy";

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "pharmacyOrders");
    const { orderNumber } = await context.params;
    const order = await startMedicationOrder(actor, orderNumber);
    return NextResponse.json({ order });
  } catch (error) {
    return handleApiError(error);
  }
}
