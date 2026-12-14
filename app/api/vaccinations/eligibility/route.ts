import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { assertFeatureRole } from "@/lib/server/permissions";
import { vaccinationEligibility } from "@/lib/server/vaccinations";
import { scheduleStaleAppointmentAndVisitSweep } from "@/lib/server/session-expiry";

const doseTypeSchema = z.enum(["initial", "review", "subsequent", "one_off"]);

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    assertFeatureRole(actor, "vaccinationScheduling");
    scheduleStaleAppointmentAndVisitSweep();
    const params = new URL(request.url).searchParams;
    const patientNumber = z.string().min(1).parse(params.get("patientNumber"));
    const vaccineCode = z.string().min(1).parse(params.get("vaccineCode"));
    const doseType = doseTypeSchema.parse(params.get("doseType"));
    return NextResponse.json({ eligibility: await vaccinationEligibility(patientNumber, vaccineCode, doseType) });
  } catch (error) {
    return handleApiError(error);
  }
}
