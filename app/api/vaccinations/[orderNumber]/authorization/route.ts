import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { authorizeVaccination } from "@/lib/server/vaccinations";

const authorizationSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(1).max(1000),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoDesk");
    const { orderNumber } = await context.params;
    const input = await readJson(request, authorizationSchema);
    const vaccination = await authorizeVaccination(actor, { ...input, orderNumber });
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
