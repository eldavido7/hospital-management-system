import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getReportsOverview } from "@/lib/server/reports";

const rangeSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "reports");
    const url = new URL(request.url);
    const from = url.searchParams.get("from") || undefined;
    const to = url.searchParams.get("to") || undefined;
    const input = rangeSchema.parse({ from, to });
    return NextResponse.json(await getReportsOverview(input));
  } catch (error) {
    return handleApiError(error);
  }
}
