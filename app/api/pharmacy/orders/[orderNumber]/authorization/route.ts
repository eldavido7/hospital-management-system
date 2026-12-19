import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { authorizeMedicationOrder } from "@/lib/server/pharmacy";

const authorizationSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(1).max(1000),
  itemIds: z.array(z.string().trim().min(1)).min(1).max(100),
  coverageMode: z.enum(["full", "percentage", "fixed", "itemized"]).optional(),
  percentage: z.number().finite().min(0).max(100).optional(),
  fixedAmount: z.number().finite().nonnegative().optional(),
  authorizationCode: z.string().trim().max(100).optional(),
  itemCoverage: z.array(z.object({
    itemId: z.string().trim().min(1),
    mode: z.enum(["full", "percentage", "fixed", "excluded"]),
    percentage: z.number().finite().min(0).max(100).optional(),
    fixedAmount: z.number().finite().nonnegative().optional(),
    note: z.string().trim().max(1000).optional(),
  })).optional(),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const { orderNumber } = await context.params;
    const input = await readJson(request, authorizationSchema);
    const order = await authorizeMedicationOrder(actor, { ...input, orderNumber });
    return NextResponse.json({ order });
  } catch (error) {
    return handleApiError(error);
  }
}
