import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { receiveInventoryBatch } from "@/lib/server/pharmacy";
import { assertFeatureRole } from "@/lib/server/permissions";

const receiptSchema = z.object({
  productCode: z.string().trim().min(1).max(100),
  batchNumber: z.string().trim().min(1).max(100),
  expiresAt: z.iso.date().optional(),
  quantity: z.number().finite().positive(),
  reason: z.string().trim().min(1).max(1000),
  idempotencyKey: z.uuid(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inventoryReceiving");
    const input = await readJson(request, receiptSchema);
    const batch = await receiveInventoryBatch(actor, input);
    return NextResponse.json({ batch }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
