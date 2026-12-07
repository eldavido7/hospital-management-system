import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getReportsOverview } from "@/lib/server/reports";

const rangeSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "reports");
    const url = new URL(request.url);
    const now = new Date();
    const to = url.searchParams.get("to") ?? now.toISOString().slice(0, 10);
    const from = url.searchParams.get("from") ?? new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
    const input = rangeSchema.parse({ from, to });
    return NextResponse.json(await getReportsOverview(input));
  } catch (error) {
    return handleApiError(error);
  }
}
