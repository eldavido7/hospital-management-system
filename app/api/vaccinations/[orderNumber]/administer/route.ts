import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, readJson } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { administerVaccination } from "@/lib/server/vaccinations";

const administrationSchema = z.object({
  dose: z.string().trim().min(1).max(200),
  route: z.string().trim().min(1).max(100),
  site: z.string().trim().min(1).max(100),
  notes: z.string().trim().max(1000).optional(),
  idempotencyKey: z.uuid(),
});

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationAdministration");
    const { orderNumber } = await context.params;
    const input = await readJson(request, administrationSchema);
    const vaccination = await administerVaccination(actor, { ...input, orderNumber });
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
