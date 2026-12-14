import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { deactivateInventoryProduct } from "@/lib/server/pharmacy";
import { assertFeatureRole } from "@/lib/server/permissions";
import { prisma } from "@/lib/server/prisma";

type Context = { params: Promise<{ code: string }> };

export async function DELETE(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    const { code } = await context.params;
    const existing = await prisma.inventoryProduct.findUnique({ where: { code }, select: { type: true } });
    if (!existing) return NextResponse.json({ error: "Inventory product not found.", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
    assertFeatureRole(actor, existing.type === "vaccine" ? "vaccineManagement" : "inventoryManagement");
    const product = await deactivateInventoryProduct(actor, code);
    return NextResponse.json({ product });
  } catch (error) {
    return handleApiError(error);
  }
}
