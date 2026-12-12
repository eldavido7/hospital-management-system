import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createWard } from "@/lib/server/inpatient";

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().min(1).max(50),
  location: z.string().trim().max(200).optional(),
  tier: z.string().trim().max(100).optional(),
  depositAmount: z.number().finite().nonnegative(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const input = await readJson(request, schema);
    return NextResponse.json({ ward: await createWard(actor, input) }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
