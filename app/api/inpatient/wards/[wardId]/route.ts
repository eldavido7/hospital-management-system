import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { updateWard } from "@/lib/server/inpatient";

const schema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  location: z.string().trim().max(200).optional(),
  tier: z.string().trim().max(100).optional(),
  depositAmount: z.number().finite().nonnegative().optional(),
  active: z.boolean().optional(),
});

type Context = { params: Promise<{ wardId: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const input = await readJson(request, schema);
    const { wardId } = await context.params;
    return NextResponse.json({ ward: await updateWard(actor, { ...input, wardId }) });
  } catch (error) {
    return handleApiError(error);
  }
}
