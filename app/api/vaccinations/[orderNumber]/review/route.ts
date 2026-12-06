import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { reviewVaccination } from "@/lib/server/vaccinations";

const reviewSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  reason: z.string().trim().max(1000).optional().default(""),
  eligibilityOverrideReason: z.string().trim().max(1000).optional(),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationReview");
    const { orderNumber } = await context.params;
    const input = await readJson(request, reviewSchema);
    const vaccination = await reviewVaccination(actor, { ...input, orderNumber });
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
