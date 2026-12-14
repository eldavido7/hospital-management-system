import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { checkInVaccination } from "@/lib/server/vaccinations";

type Context = { params: Promise<{ orderNumber: string }> };

export async function POST(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationAdministration");
    const { orderNumber } = await context.params;
    const vaccination = await checkInVaccination(actor, orderNumber);
    return NextResponse.json({ vaccination });
  } catch (error) {
    return handleApiError(error);
  }
}
