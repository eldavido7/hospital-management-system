import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { transferInpatient } from "@/lib/server/inpatient";

const transferSchema = z.object({
  toBedId: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(1).max(1000),
});

type Context = { params: Promise<{ admissionNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "inpatientAdministration");
    const { admissionNumber } = await context.params;
    const input = await readJson(request, transferSchema);
    const admission = await transferInpatient(actor, { ...input, admissionNumber });
    return NextResponse.json({ admission });
  } catch (error) {
    return handleApiError(error);
  }
}
