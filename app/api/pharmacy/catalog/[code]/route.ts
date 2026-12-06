import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { deactivateInventoryProduct } from "@/lib/server/pharmacy";
import { assertFeatureRole } from "@/lib/server/permissions";

type Context = { params: Promise<{ code: string }> };

export async function DELETE(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inventoryManagement");
    const { code } = await context.params;
    const product = await deactivateInventoryProduct(actor, code);
    return NextResponse.json({ product });
  } catch (error) {
    return handleApiError(error);
  }
}
