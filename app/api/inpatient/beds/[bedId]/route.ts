import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { updateInpatientBed } from "@/lib/server/inpatient";

const schema = z.object({
  bedNumber: z.string().trim().min(1).max(50).optional(),
  type: z.string().trim().max(100).optional(),
  dailyRate: z.number().finite().nonnegative().optional(),
  status: z.enum(["available", "maintenance", "cleaning"]).optional(),
});

type Context = { params: Promise<{ bedId: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const input = await readJson(request, schema);
    const { bedId } = await context.params;
    return NextResponse.json({ bed: await updateInpatientBed(actor, { ...input, bedId }) });
  } catch (error) {
    return handleApiError(error);
  }
}
