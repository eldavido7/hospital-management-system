import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { adjustInventoryBatch } from "@/lib/server/pharmacy";
import { assertFeatureRole } from "@/lib/server/permissions";

const adjustmentSchema = z.object({
  productCode: z.string().trim().min(1).max(100),
  batchNumber: z.string().trim().min(1).max(100),
  type: z.enum(["return", "wastage", "adjustment"]),
  quantity: z.number().finite().refine((quantity) => quantity !== 0),
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inventoryAdjustments");
    const input = await readJson(request, adjustmentSchema);
    const batch = await adjustInventoryBatch(actor, input);
    return NextResponse.json({ batch });
  } catch (error) {
    return handleApiError(error);
  }
}
