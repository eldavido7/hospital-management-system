import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { listVaccinationHistory } from "@/lib/server/vaccinations";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

type Context = { params: Promise<{ patientNumber: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationHistory");
    scheduleStaleAppointmentAndVisitSweep();
    const { patientNumber } = await context.params;
    return NextResponse.json({ vaccinations: await listVaccinationHistory(patientNumber) });
  } catch (error) {
    return handleApiError(error);
  }
}
