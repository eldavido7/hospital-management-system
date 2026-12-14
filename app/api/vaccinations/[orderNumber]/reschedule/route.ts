import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { rescheduleDeferredVaccination } from "@/lib/server/vaccinations";

type Context = { params: Promise<{ orderNumber: string }> };
const rescheduleSchema = z.object({
  date: z.iso.date(),
  time: z.string().regex(/^\d{1,2}:[0-5]\d\s*(AM|PM)$/i),
});

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationAdministration");
    const { orderNumber } = await context.params;
    const input = await readJson(request, rescheduleSchema);
    const vaccination = await rescheduleDeferredVaccination(actor, { orderNumber, ...input });
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
