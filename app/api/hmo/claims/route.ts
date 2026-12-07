import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { createAndSubmitHmoClaim, listHmoClaims } from "@/lib/server/hmo";

const createSchema = z.object({
  sourceType: z.enum(["visit", "lab", "pharmacy", "vaccination", "inpatient"]),
  sourceId: z.string().trim().min(1).max(100),
  idempotencyKey: z.uuid(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoClaims");
    const statusValue = new URL(request.url).searchParams.get("status");
    const status = statusValue
      ? z.enum(["draft", "submitted", "approved", "rejected", "cancelled"]).parse(statusValue)
      : undefined;
    return NextResponse.json({ claims: await listHmoClaims(status) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "hmoClaims");
    const input = await readJson(request, createSchema);
    const claim = await createAndSubmitHmoClaim(actor, input);
    return NextResponse.json({ claim }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
