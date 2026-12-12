import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { getHmoProviderReport } from "@/lib/server/reports";

type Context = { params: Promise<{ providerName: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "reports");
    const { providerName } = await context.params;
    const url = new URL(request.url);
    const to = url.searchParams.get("to") || undefined;
    const from = url.searchParams.get("from") || undefined;
    const range = z.object({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
    }).parse({ from, to });
    return NextResponse.json(await getHmoProviderReport(decodeURIComponent(providerName), range));
  } catch (error) {
    return handleApiError(error);
  }
}
