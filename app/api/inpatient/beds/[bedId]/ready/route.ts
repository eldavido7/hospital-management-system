import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { updateInpatientBed } from "@/lib/server/inpatient";

type Context = { params: Promise<{ bedId: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientBedOperations");
    const { bedId } = await context.params;
    return NextResponse.json({ bed: await updateInpatientBed(actor, { bedId, status: "available" }) });
  } catch (error) {
    return handleApiError(error);
  }
}
